import { ProjectId, type ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";

export type WindowPreviewTargetResolution =
  | {
      readonly _tag: "found";
      readonly projectTitle: string;
      readonly threadTitle?: string;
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
>()("t3/windowPreview/WindowPreviewTargets") {}

const titleForHost = (value: string) => value.slice(0, 200);

export const make = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const threads = yield* ProjectionStore.ProjectionStoreV2;

  const resolve: WindowPreviewTargets["Service"]["resolve"] = Effect.fn(
    "WindowPreviewTargets.resolve",
  )(function* (input) {
    const project = yield* projects.getShell(input.projectId);
    if (Option.isNone(project)) return { _tag: "project_not_found" } as const;
    if (input.threadId === undefined) {
      return {
        _tag: "found",
        projectTitle: titleForHost(project.value.title),
      } as const;
    }
    const thread = yield* threads.getThreadShell(input.threadId);
    if (thread === null || thread.deletedAt !== null) {
      return { _tag: "thread_not_found" } as const;
    }
    if (thread.projectId !== input.projectId) {
      return { _tag: "thread_not_in_project" } as const;
    }
    return {
      _tag: "found",
      projectTitle: titleForHost(project.value.title),
      ...(thread.title.length === 0 ? {} : { threadTitle: titleForHost(thread.title) }),
    } as const;
  });

  return WindowPreviewTargets.of({ resolve });
});

export const layer = Layer.effect(WindowPreviewTargets, make);
