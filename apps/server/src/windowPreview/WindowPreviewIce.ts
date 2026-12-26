import {
  WINDOW_PREVIEW_VIEW_TIMEOUT_MS,
  WindowPreviewError,
  type WindowPreviewPolicy,
} from "@aicodev/contracts";
import { readRelay, issueRelay } from "@aicodev/shared/windowPreviewIce";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ServerConfig } from "../config.ts";

export const makePreviewIce = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;
  const file = path.join(config.secretsDir, "window-preview-ice.json");
  return Effect.fn("WindowPreviewIce.issue")(
    function* (id: string, approvalDeadline: number, policy?: WindowPreviewPolicy) {
      const settings = yield* readRelay(file).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
      );
      const expiry = Math.ceil((approvalDeadline + WINDOW_PREVIEW_VIEW_TIMEOUT_MS) / 1000) + 120;
      const ice = issueRelay(settings, policy, id, expiry);
      if (ice === null) return yield* new WindowPreviewError({ reason: "internal_error" });
      return { ice, desktopPolicy: settings?.enabled ? settings.policy : ("auto" as const) };
    },
    (issue) =>
      issue.pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Cannot load secrets/window-preview-ice.json", {
            errorTag: cause._tag,
          }),
        ),
        Effect.mapError(() => new WindowPreviewError({ reason: "internal_error" })),
      ),
  );
});
