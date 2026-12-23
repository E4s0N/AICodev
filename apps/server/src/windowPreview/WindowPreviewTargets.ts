import {
  type AICodevProjectFileScript,
  type ProjectScript,
  ProjectId,
  type ThreadId,
} from "@aicodev/contracts";
import { isLoopbackHost } from "@aicodev/shared/preview";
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
      readonly scripts?: ReadonlyArray<AICodevProjectFileScript | ProjectScript>;
      readonly previewUrls?: ReadonlyArray<string>;
    }
  | { readonly _tag: "project_not_found" }
  | { readonly _tag: "thread_not_found" }
  | { readonly _tag: "thread_not_in_project" };

export class WindowPreviewTargets extends Context.Service<
  WindowPreviewTargets,
  {
    readonly resolve: (input: {
      readonly projectId: ProjectId;
      readonly identityOnly?: boolean;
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
  const portDiscovery = yield* PortScanner.PortDiscovery;
  const projectFileLoader = yield* Effect.serviceOption(
    AICodevProjectFileLoader.AICodevProjectFileLoader,
  );

  const resolve: WindowPreviewTargets["Service"]["resolve"] = Effect.fn(
    "WindowPreviewTargets.resolve",
  )(function* (input) {
    const project = yield* projects.getShell(input.projectId);
    if (Option.isNone(project)) return { _tag: "project_not_found" } as const;
    const thread =
      input.threadId === undefined ? null : yield* threads.getThreadShell(input.threadId);
    if (input.threadId !== undefined && (thread === null || thread.deletedAt !== null)) {
      return { _tag: "thread_not_found" } as const;
    }
    if (thread !== null && thread.projectId !== input.projectId) {
      return { _tag: "thread_not_in_project" } as const;
    }
    if (input.identityOnly)
      return {
        _tag: "found",
        projectTitle: titleForHost(project.value.title),
        workspaceRoot: project.value.workspaceRoot,
      } as const;
    const root = thread?.worktreePath ?? project.value.workspaceRoot;
    const file = Option.isSome(projectFileLoader)
      ? yield* projectFileLoader.value.load(root)
      : Option.none();
    const scripts = [...project.value.scripts, ...(Option.getOrNull(file)?.scripts ?? [])];
    const configured = [
      ...new Set(
        scripts.flatMap((script) => {
          const url = script.previewUrl && httpPreviewUrl(script.previewUrl);
          return url ? [url] : [];
        }),
      ),
    ];
    const servers = yield* portDiscovery.scan(configured);
    const live = [];
    for (const server of servers) {
      const owner = server.terminal?.threadId ?? server.agent?.threadId;
      if (owner !== undefined) {
        if (input.threadId !== undefined && owner !== input.threadId) continue;
        if (input.threadId === undefined) {
          const source = yield* threads.getThreadShell(owner);
          if (
            source?.projectId !== input.projectId ||
            source.deletedAt !== null ||
            source.worktreePath !== null
          )
            continue;
        }
      }
      if (httpPreviewUrl(server.url)) live.push(server.url);
    }
    const previewUrls = [
      ...new Set([...live, ...configured.filter((url) => !isLoopbackHost(new URL(url).hostname))]),
    ];
    return {
      _tag: "found",
      projectTitle: titleForHost(project.value.title),
      workspaceRoot: project.value.workspaceRoot,
      ...(scripts.length === 0 ? {} : { scripts }),
      ...(!thread?.title ? {} : { threadTitle: titleForHost(thread.title) }),
      ...(!thread?.worktreePath ? {} : { worktreePath: thread.worktreePath }),
      ...(previewUrls.length === 0 ? {} : { previewUrls: previewUrls.slice(0, MAX_PREVIEW_URLS) }),
    } as const;
  });

  return WindowPreviewTargets.of({ resolve });
});

export const layer = Layer.effect(WindowPreviewTargets, make);
