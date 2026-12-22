import { DesktopWindowPreviewStateSchema } from "@aicodev/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  getWindowPreviewDesktopState,
  requestForgetWindowPreview,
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
