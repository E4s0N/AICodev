import { readRelay, issueRelay } from "@aicodev/shared/windowPreviewIce";
import * as FileSystem from "effect/FileSystem";
import * as Config from "effect/Config";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Clock from "effect/Clock";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import {
  WindowPreviewRelayCommand,
  WindowPreviewRelayResult,
  DesktopWindowPreviewStateSchema,
} from "@aicodev/contracts";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  getWindowPreviewDesktopState,
  requestForgetWindowPreview,
  requestRevokeWindowPreview,
  requestStopWindowPreview,
} from "../../windowPreview/WindowPreviewDesktopControl.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const getWindowPreviewState = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.WINDOW_PREVIEW_GET_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopWindowPreviewStateSchema,
  handler: () => Effect.sync(() => getWindowPreviewDesktopState()),
});

export const stopWindowPreviewSharing = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.WINDOW_PREVIEW_STOP_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: () => Effect.sync(() => requestStopWindowPreview()),
});

export const forgetWindowPreviewWindow = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.WINDOW_PREVIEW_FORGET_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: () => Effect.sync(() => requestForgetWindowPreview()),
});

class InvalidRelaySettings extends Schema.TaggedError<InvalidRelaySettings>()(
  "InvalidRelaySettings",
  {},
) {}
const encodeRelay = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
export const windowPreviewRelay = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.WINDOW_PREVIEW_RELAY_CHANNEL,
  payload: WindowPreviewRelayCommand,
  result: WindowPreviewRelayResult,
  handler: Effect.fn("desktop.ipc.windowPreview.relay")(function* (
    command: WindowPreviewRelayCommand,
  ) {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const fs = yield* FileSystem.FileSystem;
    const dir = environment.path.join(environment.stateDir, "secrets");
    const file = environment.path.join(dir, "window-preview-ice.json");
    const current = yield* readRelay(file);
    const settings =
      command.type === "save"
        ? command.settings
        : {
            urls: current?.urls ?? [],
            enabled: current?.enabled ?? false,
            policy: current?.policy ?? "auto",
          };
    const sharedSecret =
      command.type === "save" && command.secret !== undefined
        ? command.secret || undefined
        : current?.sharedSecret;
    const config = { ...settings, sharedSecret };
    const expiry = Math.floor((yield* Clock.currentTimeMillis) / 1000) + 90;
    const ice = issueRelay(
      config,
      command.type === "test" ? "auto" : undefined,
      "desktop-test",
      expiry,
    );
    if (command.type === "save") {
      if (ice === null || (sharedSecret !== undefined && sharedSecret.length < 32))
        return yield* new InvalidRelaySettings();
      yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const temp = yield* fs.makeTempFileScoped({ directory: dir, prefix: "window-preview-" });
          if (environment.platform === "win32") {
            // chmod does not restrict inherited Windows ACLs. Secure the empty file before writing.
            const system = yield* Config.String("SystemRoot");
            const domain = yield* Config.String("USERDOMAIN");
            const user = yield* Config.String("USERNAME");
            const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
            const code = yield* spawner.exitCode(
              ChildProcess.make(environment.path.join(system, "System32", "icacls.exe"), [
                temp,
                "/inheritance:r",
                "/grant:r",
                domain + "\\" + user + ":(F)",
                "*S-1-5-18:(F)",
              ]),
            );
            if (code !== 0) return yield* new InvalidRelaySettings();
          } else {
            yield* fs.chmod(temp, 0o600);
          }
          yield* fs.writeFileString(temp, yield* encodeRelay(config));
          yield* fs.rename(temp, file);
        }),
      );
    }
    return {
      settings,
      hasSecret: !!sharedSecret,
      ...(command.type === "test" && ice ? { testIce: ice } : {}),
    };
  }),
});

export const revokeWindowPreviewControl = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.WINDOW_PREVIEW_REVOKE_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: () => Effect.sync(() => requestRevokeWindowPreview()),
});
