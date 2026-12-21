import { ProjectId, type ThreadId } from "@aicodev/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as PortScanner from "../preview/PortScanner.ts";
import * as AICodevProjectFileLoader from "../project/AICodevProjectFileLoader.ts";

export type WindowPreviewTargetResolution =
  | {
      readonly _tag: "found";
      readonly projectTitle: string;
      readonly threadTitle?: string;
      readonly workspaceRoot: string;
      readonly worktreePath?: string;
      readonly previewUrls?: ReadonlyArray<string>;
    }
  | { readonly _tag: "project_not_found" }
  | { readonly _tag: "thread_not_found" }
  | { readonly _tag: "thread_not_in_project" };

/**
 * Reads only the project/thread identity needed to validate a preview request and tell the
 * local desktop what it is approving. Window discovery stays on the desktop.
 */
export class WindowPreviewTargets extends Context.Service<
  WindowPreviewTargets,
  {
    readonly resolve: (input: {
      readonly projectId: ProjectId;
      readonly threadId?: ThreadId;
    }) => Effect.Effect<
      WindowPreviewTargetResolution,
      ProjectStore.ProjectStoreV2Error | ProjectionStore.ProjectionStoreV2Error
    >;
  }
>()("@aicodev/cli/windowPreview/WindowPreviewTargets") {}

const titleForHost = (value: string) => value.slice(0, 200);

const MAX_PREVIEW_URLS = 8;

const httpPreviewUrl = (value: string): string | undefined => {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return undefined;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? trimmed : undefined;
  } catch {
    return undefined;
  }
};

const make = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const threads = yield* ProjectionStore.ProjectionStoreV2;
  const portDiscovery = yield* Effect.serviceOption(PortScanner.PortDiscovery);
  const projectFileLoader = yield* Effect.serviceOption(
    AICodevProjectFileLoader.AICodevProjectFileLoader,
  );

  const resolve: WindowPreviewTargets["Service"]["resolve"] = Effect.fn(
    "WindowPreviewTargets.resolve",
  )(function* (input) {
    const project = yield* projects.getShell(input.projectId);
    if (Option.isNone(project)) return { _tag: "project_not_found" } as const;
    const storedPreviewUrls = project.value.scripts.flatMap((script) => {
      if (script.previewUrl === undefined) return [];
      const url = httpPreviewUrl(script.previewUrl);
      return url === undefined ? [] : [url];
    });
    let filePreviewUrls: Array<string> = [];
    if (Option.isSome(projectFileLoader)) {
      const projectFile = yield* projectFileLoader.value.load(project.value.workspaceRoot);
      if (Option.isSome(projectFile)) {
        filePreviewUrls = (projectFile.value.scripts ?? []).flatMap((script) => {
          if (script.previewUrl === undefined) return [];
          const url = httpPreviewUrl(script.previewUrl);
          return url === undefined ? [] : [url];
        });
      }
    }
    const configuredUrls = [...new Set([...filePreviewUrls, ...storedPreviewUrls])];
    if (input.threadId === undefined) {
      return {
        _tag: "found",
        projectTitle: titleForHost(project.value.title),
        workspaceRoot: project.value.workspaceRoot,
        ...(configuredUrls.length === 0
          ? {}
          : { previewUrls: configuredUrls.slice(0, MAX_PREVIEW_URLS) }),
      } as const;
    }
    const thread = yield* threads.getThreadShell(input.threadId);
    if (thread === null || thread.deletedAt !== null) {
      return { _tag: "thread_not_found" } as const;
    }
    if (thread.projectId !== input.projectId) {
      return { _tag: "thread_not_in_project" } as const;
    }
    // Live servers that belong to this thread are the most accurate web preview hint. A project
    // script's previewUrl is used even when the script is not running: opening it in the default
    // browser is still preferable to claiming the project has no preview surface.
    let discoveredUrls: Array<string> = [];
    if (Option.isSome(portDiscovery)) {
      const servers = yield* portDiscovery.value.scan(configuredUrls);
      discoveredUrls = servers.flatMap((server) => {
        const ownerThreadId = server.terminal?.threadId ?? server.agent?.threadId;
        return ownerThreadId === input.threadId
          ? httpPreviewUrl(server.url) === undefined
            ? []
            : [server.url]
          : [];
      });
    }
    const previewUrls = [...new Set([...discoveredUrls, ...configuredUrls])].slice(
      0,
      MAX_PREVIEW_URLS,
    );
    return {
      _tag: "found",
      projectTitle: titleForHost(project.value.title),
      workspaceRoot: project.value.workspaceRoot,
      ...(thread.title.length === 0 ? {} : { threadTitle: titleForHost(thread.title) }),
      ...(thread.worktreePath === null ? {} : { worktreePath: thread.worktreePath }),
      ...(previewUrls.length === 0 ? {} : { previewUrls }),
    } as const;
  });

  return WindowPreviewTargets.of({ resolve });
});

export const layer = Layer.effect(WindowPreviewTargets, make);
