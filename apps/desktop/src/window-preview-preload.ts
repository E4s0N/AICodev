import { contextBridge, ipcRenderer } from "electron";

import {
  WINDOW_PREVIEW_IPC,
  type WindowPreviewAnswerInput,
  type WindowPreviewCaptureReady,
  type WindowPreviewCaptureSize,
  type WindowPreviewHostBridge,
  type WindowPreviewHostStateInput,
  type WindowPreviewInit,
  type WindowPreviewOffer,
  type WindowPreviewRejectInput,
  type WindowPreviewViewerIce,
  type WindowPreviewWindowCandidate,
} from "./windowPreview/WindowPreviewIpc.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const parseOffer = (value: unknown): WindowPreviewOffer | null => {
  if (!isRecord(value)) return null;
  const { epoch, seq, sdp } = value;
  if (!isNonNegativeInteger(epoch) || !isNonNegativeInteger(seq) || !isNonEmptyString(sdp)) {
    return null;
  }
  return { epoch, seq, sdp };
};

const parseViewerIce = (value: unknown): WindowPreviewViewerIce | null => {
  if (!isRecord(value)) return null;
  const { epoch, seq, candidate } = value;
  if (!isNonNegativeInteger(epoch) || !isNonNegativeInteger(seq) || !isNonEmptyString(candidate)) {
    return null;
  }
  return { epoch, seq, candidate };
};

const invoke = <T>(channel: string, ...args: ReadonlyArray<unknown>): Promise<T> =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>;

const send = (channel: string, ...args: ReadonlyArray<unknown>): void => {
  ipcRenderer.send(channel, ...args);
};

const subscribe = <T>(
  channel: string,
  parse: (value: unknown) => T | null,
  listener: (payload: T) => void,
): (() => void) => {
  const wrapped = (_event: Electron.IpcRendererEvent, value: unknown) => {
    const payload = parse(value);
    if (payload !== null) listener(payload);
  };
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
};

const hostBridge: WindowPreviewHostBridge = {
  ready: () => invoke<WindowPreviewInit>(WINDOW_PREVIEW_IPC.ready),
  approvalReady: () => send(WINDOW_PREVIEW_IPC.approvalReady),
  listWindows: () =>
    invoke<ReadonlyArray<WindowPreviewWindowCandidate>>(WINDOW_PREVIEW_IPC.listWindows),
  select: (token: string) => {
    send(WINDOW_PREVIEW_IPC.select, token);
  },
  deny: () => {
    send(WINDOW_PREVIEW_IPC.deny);
  },
  captureReady: (size: WindowPreviewCaptureSize) =>
    invoke<WindowPreviewCaptureReady>(WINDOW_PREVIEW_IPC.captureReady, size),
  answer: (input: WindowPreviewAnswerInput) => {
    send(WINDOW_PREVIEW_IPC.answer, input);
  },
  ice: (input: { readonly epoch: number; readonly candidate: string }) => {
    send(WINDOW_PREVIEW_IPC.ice, input);
  },
  reject: (input: WindowPreviewRejectInput) => {
    send(WINDOW_PREVIEW_IPC.reject, input);
  },
  state: (input: WindowPreviewHostStateInput) => {
    send(WINDOW_PREVIEW_IPC.state, input);
  },
  stop: () => {
    send(WINDOW_PREVIEW_IPC.stop);
  },
  forget: () => {
    send(WINDOW_PREVIEW_IPC.forget);
  },
  captureEnded: () => {
    send(WINDOW_PREVIEW_IPC.captureEnded);
  },
  onControlActive: (listener) =>
    subscribe(
      WINDOW_PREVIEW_IPC.controlActive,
      (value) => (typeof value === "boolean" ? value : null),
      listener,
    ),
  onCapturePaused: (listener) =>
    subscribe(
      WINDOW_PREVIEW_IPC.capturePaused,
      (value) => (typeof value === "boolean" ? value : null),
      listener,
    ),
  onStopRequested: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(WINDOW_PREVIEW_IPC.stopRequested, handler);
    return () => ipcRenderer.removeListener(WINDOW_PREVIEW_IPC.stopRequested, handler);
  },
  onForgetRequested: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(WINDOW_PREVIEW_IPC.forgetRequested, handler);
    return () => ipcRenderer.removeListener(WINDOW_PREVIEW_IPC.forgetRequested, handler);
  },
  onResetMedia: (listener) =>
    subscribe(
      WINDOW_PREVIEW_IPC.resetMedia,
      (value) =>
        isRecord(value) && isNonNegativeInteger(value.epoch)
          ? {
              epoch: value.epoch,
              ...(isRecord(value.ice)
                ? { ice: value.ice as import("@aicodev/contracts").WindowPreviewIce }
                : {}),
            }
          : null,
      listener,
    ),
  onOffer: (listener) => subscribe(WINDOW_PREVIEW_IPC.offer, parseOffer, listener),
  onIce: (listener) => subscribe(WINDOW_PREVIEW_IPC.viewerIce, parseViewerIce, listener),
};

contextBridge.exposeInMainWorld("windowPreviewHost", hostBridge);
