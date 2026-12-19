// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- The browser-window probe is an Electron main-process boundary outside an Effect fiber.
// oxlint-disable effecttsgo/node-builtin-import -- Electron's main-process boundary reads the OS process table for managed-task replacement checks.
import * as NodeChildProcess from "node:child_process";

import {
  BrowserWindow,
  desktopCapturer,
  dialog,
  nativeTheme,
  shell,
  session as ElectronSession,
  type DesktopCapturerSource,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type NativeImage,
  type Session,
  type WebContents,
} from "electron";

import type { WindowPreviewInputEvent } from "@t3tools/contracts";

import {
  activateWindowsForeground,
  loadWindowsForegroundApi,
  type WindowsForegroundApi,
} from "../electron/WindowsForeground.ts";
import { windowPreviewTextInputUnits } from "./WindowPreviewTextInput.ts";
import type {
  OpenWindowPreviewOptions,
  WindowPreviewControlGate,
  WindowPreviewControlInputResult,
  WindowPreviewControlPrompt,
  WindowPreviewHostPort,
  WindowPreviewSource,
  WindowPreviewWindowVisibility,
  WindowPreviewWindowPort,
} from "./WindowPreviewHostPort.ts";
import { WINDOW_PREVIEW_PAGE_URL, WINDOW_PREVIEW_SCHEME } from "./WindowPreviewHostScheme.ts";
import {
  collectWindowsProcessAncestorIds,
  parseWindowsProcessParentTable,
  type WindowPreviewProcessIdentity,
} from "./WindowPreviewReplacement.ts";
import { chooseBrowserWindowSource } from "./WindowPreviewTargeting.ts";
import {
  findUnoccludedWheelScreenPoint,
  isWheelPointOccludedByHigherWindow,
  type WindowPreviewZOrderWindow,
} from "./WindowPreviewWheelTargeting.ts";

const APPROVAL_WINDOW_SIZE = { width: 880, height: 700 } as const;
const SHARING_WINDOW_SIZE = { width: 420, height: 340 } as const;
const THUMBNAIL_SIZE = { width: 256, height: 144 } as const;
const MAX_IMAGE_DATA_URL_LENGTH = 512 * 1024;
const WEB_PREVIEW_WINDOW_WAIT_MS = 12_000;
const WEB_PREVIEW_WINDOW_POLL_MS = 250;
const WINDOWS_PROCESS_PARENT_SCRIPT =
  "Get-CimInstance Win32_Process | ForEach-Object { Write-Output ($_.ProcessId.ToString() + ' ' + $_.ParentProcessId.ToString()) }";

const readWindowsProcessParentTable = async (): Promise<ReadonlyMap<number, number>> => {
  const stdout = await new Promise<string>((resolve, reject) => {
    NodeChildProcess.execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_PROCESS_PARENT_SCRIPT],
      { encoding: "utf8", timeout: 5_000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, output) => {
        if (error !== null) reject(error);
        else resolve(output);
      },
    );
  });
  return parseWindowsProcessParentTable(stdout);
};

const delay = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const imageDataUrl = (image: NativeImage | null | undefined): string | undefined => {
  // desktopCapturer can hand back null images when thumbnails or icons were not requested.
  if (image === null || image === undefined || image.isEmpty()) return undefined;
  const url = image.toDataURL();
  return url.startsWith("data:image/") && url.length <= MAX_IMAGE_DATA_URL_LENGTH ? url : undefined;
};

const toPreviewSource = (source: DesktopCapturerSource): WindowPreviewSource => {
  const thumbnailDataUrl = imageDataUrl(source.thumbnail);
  const iconDataUrl = imageDataUrl(source.appIcon);
  return {
    id: source.id,
    name: source.name,
    ...(thumbnailDataUrl === undefined ? {} : { thumbnailDataUrl }),
    ...(iconDataUrl === undefined ? {} : { iconDataUrl }),
  };
};

const windowHandleForSource = (sourceId: string): bigint | null => {
  const match = /^window:(\d+):/.exec(sourceId);
  const digits = match?.[1];
  return digits === undefined ? null : BigInt(digits);
};

const sourceWithProcess = (
  source: DesktopCapturerSource,
  windowsApi: WindowsForegroundApi | null,
): WindowPreviewSource => {
  const preview = toPreviewSource(source);
  if (windowsApi === null) return preview;
  try {
    const handle = windowHandleForSource(source.id);
    if (handle === null) return preview;
    const { processId } = windowsApi.getWindowThreadAndProcessId(handle);
    if (processId <= 0) return preview;
    const processPath = windowsApi.getProcessImagePath(processId);
    const processStartTimeMs = windowsApi.getProcessCreationTimeMs(processId);
    return {
      ...preview,
      processId,
      ...(processPath.length === 0 ? {} : { processPath }),
      ...(processStartTimeMs === undefined ? {} : { processStartTimeMs }),
    };
  } catch {
    return preview;
  }
};

const foregroundSourceId = (windowsApi: WindowsForegroundApi | null): string | null => {
  if (windowsApi === null) return null;
  try {
    const handle = windowsApi.getForegroundWindow();
    return handle === 0n ? null : `window:${handle.toString()}:0`;
  } catch {
    return null;
  }
};

const readWindowVisibility = async (
  sourceId: string,
  platform: NodeJS.Platform,
): Promise<WindowPreviewWindowVisibility> => {
  if (platform !== "win32") return "unknown";
  const handle = windowHandleForSource(sourceId);
  if (handle === null) return "unknown";
  try {
    const windowsApi = await loadWindowsForegroundApi();
    if (!windowsApi.isWindow(handle)) return "gone";
    return windowsApi.isWindowMinimized(handle) || !windowsApi.isWindowVisible(handle)
      ? "hidden"
      : "visible";
  } catch {
    return "unknown";
  }
};

const INPUT_MESSAGE_DELAY_MS = 20;
const WM_MOUSEMOVE = 0x0200;
const WM_LBUTTONDOWN = 0x0201;
const WM_LBUTTONUP = 0x0202;
const WM_LBUTTONDBLCLK = 0x0203;
const WM_RBUTTONDOWN = 0x0204;
const WM_RBUTTONUP = 0x0205;
const WM_MOUSEWHEEL = 0x020a;
const WM_KEYDOWN = 0x0100;
const WM_KEYUP = 0x0101;
const WM_CHAR = 0x0102;
const MK_SHIFT = 0x0004;
const MK_CONTROL = 0x0008;

interface HeldPointer {
  readonly button: "primary" | "secondary";
  readonly x: number;
  readonly y: number;
}

type HeldPointerState = { current: HeldPointer | null };

const pointLParam = (x: number, y: number): bigint =>
  (BigInt(y & 0xffff) << 16n) | BigInt(x & 0xffff);
const modifierKeyState = (event: {
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
}): bigint =>
  (event.shiftKey === true ? BigInt(MK_SHIFT) : 0n) |
  (event.ctrlKey === true ? BigInt(MK_CONTROL) : 0n);

const keyEvents: Record<
  "enter" | "backspace" | "tab",
  { readonly virtualKey: number; readonly scanCode: number }
> = {
  enter: { virtualKey: 0x0d, scanCode: 0x1c },
  backspace: { virtualKey: 0x08, scanCode: 0x0e },
  tab: { virtualKey: 0x09, scanCode: 0x0f },
};

const findWebViewInputChild = (
  targetHandle: bigint,
  windowsApi: WindowsForegroundApi,
): bigint | null => {
  const pending: Array<{ readonly handle: bigint; readonly depth: number }> = [
    { handle: targetHandle, depth: 0 },
  ];
  let renderHost: bigint | null = null;
  while (pending.length > 0) {
    const current = pending.shift()!;
    if (current.depth >= 6) continue;
    let child = 0n;
    for (let index = 0; index < 64; index += 1) {
      child = windowsApi.firstChildWindow(current.handle, child);
      if (child === 0n) break;
      const className = windowsApi.getWindowClassName(child);
      if (className === "Chrome_WidgetWin_1") return child;
      if (className === "Chrome_RenderWidgetHostHWND" && renderHost === null) {
        renderHost = child;
      }
      pending.push({ handle: child, depth: current.depth + 1 });
    }
  }
  return renderHost;
};

const findWebViewTapChild = (
  targetHandle: bigint,
  windowsApi: WindowsForegroundApi,
): bigint | null => {
  const pending: Array<{ readonly handle: bigint; readonly depth: number }> = [
    { handle: targetHandle, depth: 0 },
  ];
  let widget: bigint | null = null;
  while (pending.length > 0) {
    const current = pending.shift()!;
    if (current.depth >= 6) continue;
    let child = 0n;
    for (let index = 0; index < 64; index += 1) {
      child = windowsApi.firstChildWindow(current.handle, child);
      if (child === 0n) break;
      const className = windowsApi.getWindowClassName(child);
      if (className === "Chrome_RenderWidgetHostHWND") return child;
      if (className === "Chrome_WidgetWin_1" && widget === null) widget = child;
      pending.push({ handle: child, depth: current.depth + 1 });
    }
  }
  return widget;
};

const readControlGate = (
  sourceId: string,
  windowsApi: WindowsForegroundApi | null,
): WindowPreviewControlGate => {
  if (windowsApi === null) {
    return { supported: false, ready: false, reason: "unsupported_target" };
  }
  const handle = windowHandleForSource(sourceId);
  if (handle === null) return { supported: false, ready: false, reason: "unsupported_target" };
  if (!windowsApi.isWindow(handle))
    return { supported: false, ready: false, reason: "target_closed" };
  const child = findWebViewInputChild(handle, windowsApi);
  if (child === null) return { supported: false, ready: false, reason: "unsupported_target" };
  if (windowsApi.isWindowMinimized(handle) || !windowsApi.isWindowVisible(handle)) {
    return { supported: true, ready: false, reason: "target_hidden" };
  }
  if (windowsApi.getForegroundWindow() !== handle) {
    return { supported: true, ready: false, reason: "not_foreground" };
  }
  const size = windowsApi.getClientSize(child);
  if (size === undefined || size.width <= 0 || size.height <= 0) {
    return { supported: false, ready: false, reason: "unsupported_target" };
  }
  return { supported: true, ready: true };
};

const releaseHeldPointer = (
  windowsApi: WindowsForegroundApi,
  child: bigint,
  held: HeldPointerState,
): void => {
  const pointer = held.current;
  if (pointer === null) return;
  held.current = null;
  const lParam = pointLParam(pointer.x, pointer.y);
  windowsApi.postMessage(child, WM_MOUSEMOVE, BigInt(pointer.button === "primary" ? 1 : 2), lParam);
  windowsApi.postMessage(
    child,
    pointer.button === "primary" ? WM_LBUTTONUP : WM_RBUTTONUP,
    0n,
    lParam,
  );
};

const deliverControlInput = async (
  windowsApi: WindowsForegroundApi,
  sourceId: string,
  event: WindowPreviewInputEvent,
  held: HeldPointerState,
  isScreenPointOccluded?: (x: number, y: number) => boolean,
): Promise<WindowPreviewControlInputResult> => {
  const gate = readControlGate(sourceId, windowsApi);
  if (!gate.supported || !gate.ready) {
    return {
      accepted: false,
      reason: gate.reason ?? "unsupported_target",
    };
  }
  const handle = windowHandleForSource(sourceId);
  if (handle === null) return { accepted: false, reason: "unsupported_target" };
  const child = findWebViewInputChild(handle, windowsApi);
  if (child === null) return { accepted: false, reason: "unsupported_target" };
  const size = windowsApi.getClientSize(child);
  if (size === undefined || size.width <= 0 || size.height <= 0) {
    return { accepted: false, reason: "unsupported_target" };
  }
  const post = (message: number, wParam: bigint, lParam: bigint): boolean =>
    windowsApi.postMessage(child, message, wParam, lParam);
  const point = (x: number, y: number): { x: number; y: number } | null => {
    return pointInSize(size, x, y);
  };
  const pointInSize = (
    targetSize: { readonly width: number; readonly height: number },
    x: number,
    y: number,
  ): { x: number; y: number } | null => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
      return null;
    }
    return {
      x: Math.min(targetSize.width - 1, Math.max(0, Math.floor(x * targetSize.width))),
      y: Math.min(targetSize.height - 1, Math.max(0, Math.floor(y * targetSize.height))),
    };
  };

  switch (event.kind) {
    case "pointer.tap": {
      // Primary taps target Chrome_RenderWidgetHostHWND: its double-click message
      // reaches Chromium's click-count tracker, while the outer widget only yields detail=1.
      const tapChild =
        event.button === "primary" ? (findWebViewTapChild(handle, windowsApi) ?? child) : child;
      const tapSize = tapChild === child ? size : (windowsApi.getClientSize(tapChild) ?? size);
      const position = pointInSize(tapSize, event.x, event.y);
      if (position === null) return { accepted: false, reason: "invalid_event" };
      const lParam = pointLParam(position.x, position.y);
      const modifierKeys = modifierKeyState(event);
      const postTap = (message: number, wParam: bigint, lParamValue: bigint): boolean =>
        windowsApi.postMessage(tapChild, message, wParam, lParamValue);
      postTap(WM_MOUSEMOVE, modifierKeys, lParam);
      await delay(INPUT_MESSAGE_DELAY_MS);
      // Posted taps need the native double-click message for Chromium to emit dblclick.
      const doubleClick = event.button === "primary" && event.clickCount === 2;
      postTap(
        doubleClick
          ? WM_LBUTTONDBLCLK
          : event.button === "primary"
            ? WM_LBUTTONDOWN
            : WM_RBUTTONDOWN,
        BigInt(event.button === "primary" ? 1 : 2) | modifierKeys,
        lParam,
      );
      await delay(40);
      postTap(event.button === "primary" ? WM_LBUTTONUP : WM_RBUTTONUP, modifierKeys, lParam);
      return { accepted: true };
    }
    case "pointer.down": {
      const position = point(event.x, event.y);
      if (position === null) return { accepted: false, reason: "invalid_event" };
      releaseHeldPointer(windowsApi, child, held);
      const lParam = pointLParam(position.x, position.y);
      const modifierKeys = modifierKeyState(event);
      post(WM_MOUSEMOVE, modifierKeys, lParam);
      await delay(INPUT_MESSAGE_DELAY_MS);
      post(WM_LBUTTONDOWN, 1n | modifierKeys, lParam);
      held.current = { button: "primary", x: position.x, y: position.y };
      return { accepted: true };
    }
    case "pointer.move": {
      const position = point(event.x, event.y);
      if (position === null) return { accepted: false, reason: "invalid_event" };
      const pointer = held.current;
      const lParam = pointLParam(position.x, position.y);
      post(
        WM_MOUSEMOVE,
        (pointer === null ? 0n : pointer.button === "primary" ? 1n : 2n) | modifierKeyState(event),
        lParam,
      );
      if (pointer !== null) held.current = { ...pointer, x: position.x, y: position.y };
      return { accepted: true };
    }
    case "pointer.up": {
      const position = point(event.x, event.y);
      if (position === null) return { accepted: false, reason: "invalid_event" };
      const pointer = held.current ?? { button: "primary" as const, x: position.x, y: position.y };
      const lParam = pointLParam(position.x, position.y);
      const modifierKeys = modifierKeyState(event);
      post(WM_MOUSEMOVE, (pointer.button === "primary" ? 1n : 2n) | modifierKeys, lParam);
      await delay(INPUT_MESSAGE_DELAY_MS);
      post(pointer.button === "primary" ? WM_LBUTTONUP : WM_RBUTTONUP, modifierKeys, lParam);
      held.current = null;
      return { accepted: true };
    }
    case "wheel": {
      if (event.deltaY === 0) return { accepted: false, reason: "invalid_event" };
      const position = point(event.x, event.y);
      if (position === null) return { accepted: false, reason: "invalid_event" };
      const screen = windowsApi.clientToScreen(child, position.x, position.y);
      if (screen === undefined) return { accepted: false, reason: "injection_failed" };
      let wheelScreen = screen;
      if (isScreenPointOccluded !== undefined) {
        const origin = windowsApi.clientToScreen(child, 0, 0);
        if (origin !== undefined) {
          wheelScreen = findUnoccludedWheelScreenPoint({
            anchor: screen,
            bounds: {
              left: origin.x,
              top: origin.y,
              right: origin.x + size.width - 1,
              bottom: origin.y + size.height - 1,
            },
            isOccluded: isScreenPointOccluded,
          });
        }
      }
      const wParam = (BigInt(event.deltaY & 0xffff) << 16n) | modifierKeyState(event);
      post(WM_MOUSEWHEEL, wParam, pointLParam(wheelScreen.x, wheelScreen.y));
      return { accepted: true };
    }
    case "text": {
      const units = windowPreviewTextInputUnits(event.text);
      if (units === null) return { accepted: false, reason: "invalid_event" };
      for (const code of units) {
        post(WM_CHAR, BigInt(code), 1n);
        await delay(INPUT_MESSAGE_DELAY_MS);
      }
      return { accepted: true };
    }
    case "key": {
      const key = keyEvents[event.key];
      const down = BigInt(1 + (key.scanCode << 16));
      const up = BigInt((0xc0000001 | (key.scanCode << 16)) >>> 0);
      post(WM_KEYDOWN, BigInt(key.virtualKey), down);
      await delay(INPUT_MESSAGE_DELAY_MS);
      post(WM_CHAR, BigInt(key.virtualKey), down);
      await delay(INPUT_MESSAGE_DELAY_MS);
      post(WM_KEYUP, BigInt(key.virtualKey), up);
      return { accepted: true };
    }
  }
};

const isMainFrameEvent = (
  event: IpcMainEvent | IpcMainInvokeEvent,
  contents: WebContents,
): boolean => event.sender === contents && event.senderFrame === contents.mainFrame;

const openPreviewWindow = (
  options: OpenWindowPreviewOptions,
  rawSources: ReadonlyMap<string, DesktopCapturerSource>,
  pageState: { html: string },
  ensurePreviewProtocol: (session: Session) => void,
): WindowPreviewWindowPort => {
  const captureSession = ElectronSession.fromPartition(options.partition);
  ensurePreviewProtocol(captureSession);
  const window = new BrowserWindow({
    width: APPROVAL_WINDOW_SIZE.width,
    height: APPROVAL_WINDOW_SIZE.height,
    minWidth: 640,
    minHeight: 520,
    center: true,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#111418" : "#f6f7f9",
    title: options.title,
    webPreferences: {
      session: captureSession,
      preload: options.preloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  window.removeMenu();
  // The host owns the approval/sharing window title; the page must not overwrite it with its brand.
  window.on("page-title-updated", (event) => event.preventDefault());
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
  window.once("ready-to-show", () => {
    if (!window.isDestroyed() && !window.isVisible()) window.show();
  });
  captureSession.setPermissionRequestHandler((sender, permission, respond, details) => {
    respond(
      sender === contents &&
        details.isMainFrame &&
        permission === "media" &&
        "mediaTypes" in details &&
        details.mediaTypes.length === 0,
    );
  });
  captureSession.setPermissionCheckHandler(() => false);
  captureSession.setDisplayMediaRequestHandler((request, respond) => {
    let replied = false;
    const reply = (source: DesktopCapturerSource | null) => {
      if (replied) return;
      replied = true;
      respond(source === null ? null : { video: source });
    };
    void (async () => {
      try {
        if (
          request.frame !== contents.mainFrame ||
          (!request.userGesture && options.allowCaptureWithoutUserGesture?.() !== true) ||
          !request.videoRequested ||
          request.audioRequested
        ) {
          reply(null);
          return;
        }
        const authorization = await options.authorizeCapture();
        if (authorization === null) {
          reply(null);
          return;
        }
        // The controller re-enumerated and matched this exact window just before returning it.
        const source = rawSources.get(authorization.sourceId);
        reply(
          source !== undefined &&
            source.name === authorization.sourceName &&
            source.id.startsWith("window:")
            ? source
            : null,
        );
      } catch {
        reply(null);
      }
    })();
  });

  return {
    get mediaSourceId() {
      try {
        return window.getMediaSourceId();
      } catch {
        return "";
      }
    },
    ipc: {
      handle: (channel, handler) => {
        contents.ipc.handle(channel, (event, raw) => {
          if (!isMainFrameEvent(event, contents)) {
            return Promise.reject(new Error("Untrusted window preview IPC sender."));
          }
          return handler(raw);
        });
      },
      on: (channel, listener) => {
        contents.ipc.on(channel, (event, raw) => {
          if (!isMainFrameEvent(event, contents)) return;
          listener(raw);
        });
      },
    },
    send: (channel, payload) => {
      if (!window.isDestroyed()) contents.send(channel, payload);
    },
    loadHtml: (html) => {
      pageState.html = html;
      return window.loadURL(WINDOW_PREVIEW_PAGE_URL);
    },
    onClosed: (listener) => {
      window.on("closed", listener);
    },
    onRenderGone: (listener) => {
      contents.on("render-process-gone", listener);
    },
    showSharing: (title) => {
      if (window.isDestroyed()) return;
      // The approval window enforces a larger minimum; relax it before shrinking into the bar.
      window.setMinimumSize(SHARING_WINDOW_SIZE.width, SHARING_WINDOW_SIZE.height);
      // Resize while still resizable; Windows ignores programmatic shrinks on locked windows.
      window.setSize(SHARING_WINDOW_SIZE.width, SHARING_WINDOW_SIZE.height);
      window.center();
      window.setResizable(false);
      window.setMaximizable(false);
      window.setFullScreenable(false);
      window.setAlwaysOnTop(true);
      window.setTitle(title);
      if (!window.isVisible()) window.show();
    },
    confirmControl: async (prompt: WindowPreviewControlPrompt) => {
      if (window.isDestroyed()) return false;
      try {
        const result = await dialog.showMessageBox(window, {
          type: "question",
          title: prompt.title,
          message: prompt.message,
          detail: prompt.detail,
          buttons: [prompt.allowLabel, prompt.denyLabel],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        });
        return result.response === 0;
      } catch {
        return false;
      }
    },
    destroy: () => {
      if (!window.isDestroyed()) window.destroy();
    },
    isDestroyed: () => window.isDestroyed(),
  };
};

export const makeElectronWindowPreviewHostPort = (
  platform: NodeJS.Platform,
): WindowPreviewHostPort => {
  const rawSources = new Map<string, DesktopCapturerSource>();
  const pageState = { html: "" };
  let protocolSession: Session | null = null;
  const heldPointer: HeldPointerState = { current: null };
  let controlWindowsApiPromise: Promise<WindowsForegroundApi | null> | undefined;
  const getControlWindowsApi = (): Promise<WindowsForegroundApi | null> => {
    if (platform !== "win32") return Promise.resolve(null);
    controlWindowsApiPromise ??= loadWindowsForegroundApi().catch(() => null);
    return controlWindowsApiPromise;
  };
  const ensurePreviewProtocol = (session: Session) => {
    if (protocolSession === session) return;
    // The capture window runs in its own partition, so the handler belongs to that session.
    session.protocol.handle(WINDOW_PREVIEW_SCHEME, (request) => {
      const url = new URL(request.url);
      if (request.method !== "GET" || url.host !== "preview" || url.pathname !== "/") {
        return new Response(null, { status: 404 });
      }
      return new Response(pageState.html, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    });
    protocolSession = session;
  };
  const ownMediaSourceIds = (): ReadonlySet<string> => {
    const ids = new Set<string>();
    for (const window of BrowserWindow.getAllWindows()) {
      try {
        const id = window.getMediaSourceId();
        if (id) ids.add(id);
      } catch {
        // A window that is going away has no media source.
      }
    }
    return ids;
  };

  const ownVisibleWindowRects = (
    windowsApi: WindowsForegroundApi,
    excludeMediaSourceId: string,
  ): ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }> => {
    const rects: Array<{
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    }> = [];
    for (const window of BrowserWindow.getAllWindows()) {
      // Only always-on-top own windows can cover the foreground target. The main T3 Code window
      // is normally behind the shared Wails window and must not be treated as an occluder.
      if (window.isDestroyed() || !window.isVisible() || !window.isAlwaysOnTop()) continue;
      try {
        if (window.getMediaSourceId() === excludeMediaSourceId) continue;
      } catch {
        // A window that is going away has no media source; still treat its native rect as opaque.
      }
      try {
        const buffer = window.getNativeWindowHandle();
        const handle =
          buffer.length === 8
            ? buffer.readBigUInt64LE()
            : buffer.length === 4
              ? BigInt(buffer.readUInt32LE())
              : null;
        if (handle === null) continue;
        const rect = windowsApi.getWindowRect(handle);
        if (rect !== undefined) rects.push(rect);
      } catch {
        // The window vanished while inspecting it.
      }
    }
    return rects;
  };

  const topLevelWindowsThroughTarget = (
    windowsApi: WindowsForegroundApi,
    targetHandle: bigint,
  ): ReadonlyArray<WindowPreviewZOrderWindow> => {
    const windows: WindowPreviewZOrderWindow[] = [];
    let handle = windowsApi.getTopWindow(0n);
    for (let inspected = 0; handle !== 0n && inspected < 512; inspected += 1) {
      const rect = windowsApi.getWindowRect(handle);
      windows.push({
        handle,
        visible: windowsApi.isWindowVisible(handle),
        minimized: windowsApi.isWindowMinimized(handle),
        cloaked: windowsApi.isWindowCloaked(handle),
        ...(rect === undefined ? {} : { rect }),
      });
      if (handle === targetHandle) break;
      const next = windowsApi.getNextWindow(handle);
      if (next === handle) break;
      handle = next;
    }
    return windows;
  };

  const listSources = async (thumbnails: boolean): Promise<WindowPreviewSource[] | null> => {
    try {
      const sources = await desktopCapturer.getSources(
        thumbnails
          ? { types: ["window"], thumbnailSize: THUMBNAIL_SIZE, fetchWindowIcons: true }
          : { types: ["window"], thumbnailSize: { width: 0, height: 0 } },
      );
      rawSources.clear();
      for (const source of sources) rawSources.set(source.id, source);
      let windowsApi: WindowsForegroundApi | null = null;
      if (platform === "win32") {
        try {
          windowsApi = await loadWindowsForegroundApi();
        } catch {
          windowsApi = null;
        }
      }
      return sources.map((source) => sourceWithProcess(source, windowsApi));
    } catch {
      return null;
    }
  };

  const readForegroundSourceId = async (): Promise<string | null> => {
    if (platform !== "win32") return null;
    try {
      return foregroundSourceId(await loadWindowsForegroundApi());
    } catch {
      return null;
    }
  };

  const openWebPreviewWindow = async (url: string): Promise<string | null> => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    } catch {
      return null;
    }
    const before = (await listSources(false)) ?? [];
    const previousForegroundSourceId = await readForegroundSourceId();
    try {
      await shell.openExternal(url);
    } catch {
      return null;
    }
    const deadline = Date.now() + WEB_PREVIEW_WINDOW_WAIT_MS;
    while (Date.now() < deadline) {
      await delay(WEB_PREVIEW_WINDOW_POLL_MS);
      const after = await listSources(false);
      if (after === null) continue;
      const chosen = chooseBrowserWindowSource({
        before,
        after,
        foregroundSourceId: await readForegroundSourceId(),
        previousForegroundSourceId,
        ownSourceIds: ownMediaSourceIds(),
      });
      if (chosen !== undefined) return chosen.id;
    }
    return null;
  };

  const processAncestry = async (
    processId: number,
  ): Promise<ReadonlyArray<WindowPreviewProcessIdentity> | null> => {
    if (platform !== "win32" || !Number.isSafeInteger(processId) || processId <= 0) return null;
    const windowsApi = await getControlWindowsApi();
    if (windowsApi === null) return null;
    try {
      const parents = await readWindowsProcessParentTable();
      const ancestors: Array<WindowPreviewProcessIdentity> = [];
      for (const ancestorId of collectWindowsProcessAncestorIds(parents, processId)) {
        const processStartTimeMs = windowsApi.getProcessCreationTimeMs(ancestorId);
        if (processStartTimeMs === undefined) continue;
        const processPath = windowsApi.getProcessImagePath(ancestorId);
        ancestors.push({
          processId: ancestorId,
          processStartTimeMs,
          ...(processPath.length === 0 ? {} : { processPath }),
        });
      }
      return ancestors;
    } catch {
      return null;
    }
  };

  return {
    listSources: async ({ thumbnails }) => listSources(thumbnails),
    ownMediaSourceIds,
    windowVisibility: (sourceId) => readWindowVisibility(sourceId, platform),
    processAncestry,
    openWebPreviewWindow,
    controlGate: async (sourceId) => readControlGate(sourceId, await getControlWindowsApi()),
    injectControlInput: async (sourceId, event) => {
      const windowsApi = await getControlWindowsApi();
      if (windowsApi === null) return { accepted: false, reason: "unsupported_target" };
      const ownRects = ownVisibleWindowRects(windowsApi, sourceId);
      const targetHandle = windowHandleForSource(sourceId);
      let zOrderWindows: ReadonlyArray<WindowPreviewZOrderWindow> | null = null;
      return deliverControlInput(windowsApi, sourceId, event, heldPointer, (x, y) => {
        if (targetHandle !== null) {
          zOrderWindows ??= topLevelWindowsThroughTarget(windowsApi, targetHandle);
          const higherWindowOccluded = isWheelPointOccludedByHigherWindow({
            targetHandle,
            point: { x, y },
            windows: zOrderWindows,
          });
          if (higherWindowOccluded !== null) return higherWindowOccluded;
        }
        return ownRects.some(
          (rect) =>
            x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height,
        );
      });
    },
    cancelControlInput: async (sourceId) => {
      const windowsApi = await getControlWindowsApi();
      if (windowsApi === null || heldPointer.current === null) {
        heldPointer.current = null;
        return;
      }
      const handle = windowHandleForSource(sourceId);
      if (handle !== null && windowsApi.isWindow(handle)) {
        const child = findWebViewInputChild(handle, windowsApi);
        if (child !== null) releaseHeldPointer(windowsApi, child, heldPointer);
      }
      heldPointer.current = null;
    },
    activateControlTarget: async (sourceId) => {
      const handle = windowHandleForSource(sourceId);
      const windowsApi = await getControlWindowsApi();
      if (handle === null || windowsApi === null || !windowsApi.isWindow(handle)) return false;
      const handleBuffer = Buffer.alloc(8);
      handleBuffer.writeBigUInt64LE(handle);
      try {
        await activateWindowsForeground(handleBuffer);
      } catch {
        return false;
      }
      return windowsApi.getForegroundWindow() === handle;
    },
    openWindow: (options) =>
      openPreviewWindow(options, rawSources, pageState, ensurePreviewProtocol),
  };
};
