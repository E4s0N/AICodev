// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- The browser-window probe is an Electron main-process boundary outside an Effect fiber.
// oxlint-disable effecttsgo/node-builtin-import -- Electron's main-process boundary reads the OS process table for managed-task replacement checks.
import * as NodeChildProcess from "node:child_process";

import {
  BrowserWindow,
  dialog,
  desktopCapturer,
  WebContentsView,
  nativeTheme,
  powerMonitor,
  shell,
  session as ElectronSession,
  type DesktopCapturerSource,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type NativeImage,
  type Session,
  type WebContents,
} from "electron";

import { msg } from "gt-i18n";
import { m } from "../i18n/messages.ts";

import {
  loadWindowsForegroundApi,
  type WindowsForegroundApi,
} from "../electron/WindowsForeground.ts";
import {
  deliverWindowPreviewControlInput,
  findWebViewInputChild,
  isWailsWindow,
  ownsTargetWindow,
  readWindowPreviewControlGate,
  releaseHeldPointer,
  windowHandleForSource,
  type ControlInputState,
} from "./WindowPreviewControlInput.ts";
import { WINDOW_PREVIEW_STATE_CHANNEL } from "../ipc/channels.ts";
import {
  activateWindowPreviewDesktopSession,
  releaseWindowPreviewDesktopSession,
  updateWindowPreviewDesktopState,
} from "./WindowPreviewDesktopControl.ts";
import type {
  OpenWindowPreviewOptions,
  WindowPreviewCaptureAuthorization,
  WindowPreviewHostPort,
  WindowPreviewSource,
  WindowPreviewWindowVisibility,
  WindowPreviewWindowPort,
} from "./WindowPreviewHostPort.ts";
import { WINDOW_PREVIEW_PAGE_URL, WINDOW_PREVIEW_SCHEME } from "./WindowPreviewHostScheme.ts";
import { WINDOW_PREVIEW_IPC } from "./WindowPreviewIpc.ts";
import {
  collectWindowsProcessAncestorIds,
  parseWindowsProcessParentTable,
  type WindowPreviewProcessIdentity,
} from "./WindowPreviewReplacement.ts";
import {
  chooseBrowserWindowSource,
  isProjectArtifactProcessPath,
} from "./WindowPreviewTargeting.ts";
import {
  isWheelPointOccludedByHigherWindow,
  type WindowPreviewZOrderWindow,
} from "./WindowPreviewWheelTargeting.ts";

const APPROVAL_WINDOW_SIZE = { width: 880, height: 700 } as const;
const SHARING_WINDOW_SIZE = { width: 360, height: 82 } as const;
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

const sourceWithProcess = (
  preview: WindowPreviewSource,
  windowsApi: WindowsForegroundApi | null,
): WindowPreviewSource => {
  if (windowsApi === null) return preview;
  try {
    const handle = windowHandleForSource(preview.id);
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

// Wails v3 registers a message-only window for SingleInstanceOptions. Only that
// process can handle a second launch without starting another development app.
const hasSingleInstanceHandler = (api: WindowsForegroundApi, pid: number) => {
  let item = 0n;
  for (let i = 0; i < 4096; i++) {
    item = api.firstChildWindow(-3n, item); // HWND_MESSAGE
    if (!item) break;
    if (
      /^wails-app-.+-sic$/.test(api.getWindowClassName(item)) &&
      api.getWindowThreadAndProcessId(item).processId === pid
    )
      return true;
  }
  return false;
};

const inactiveWailsSources = (
  api: WindowsForegroundApi,
  known: ReadonlyMap<string, DesktopCapturerSource>,
  hiddenProjectRoots: ReadonlyArray<string>,
) => {
  const result: WindowPreviewSource[] = [];
  let handle = 0n;
  for (let i = 0; i < 128; i++) {
    handle = api.findTopLevelWindow(handle, "WailsWebviewWindow");
    if (!handle) break;
    const id = `window:${handle}:0`;
    if (known.has(id) || !isWailsWindow(api, handle)) continue;
    const hidden = !api.isWindowVisible(handle);
    if (!hidden && !api.isWindowMinimized(handle)) continue;
    const source = sourceWithProcess({ id, name: api.getWindowText(handle) }, api);
    // Wails also owns a hidden message window. Only the project WebView is a capture target.
    if (
      hidden &&
      (source.processId === undefined ||
        !isProjectArtifactProcessPath(source.processPath, hiddenProjectRoots) ||
        findWebViewInputChild(handle, api) === null ||
        !hasSingleInstanceHandler(api, source.processId))
    )
      continue;
    result.push(hidden ? { ...source, hiddenSingleInstance: true } : source);
  }
  return result;
};

// WebView2 suspends rendering in iconic windows. Only move an authorized window
// after minimization, and give it back when the local user selects it.
const monitorPlacement = (
  api: WindowsForegroundApi,
  target: WindowPreviewCaptureAuthorization,
  handle: bigint,
) => {
  let saved: Buffer | undefined;
  let parkedX: number | undefined;
  const owns = () =>
    api.isWindow(handle) &&
    ownsTargetWindow(api, handle, target) &&
    api.getWindowClassName(handle) === "WailsWebviewWindow";
  const restore = () => {
    if (!saved || !owns()) return;
    const foreground = api.getForegroundWindow() === handle;
    if (!api.isWindowVisible(handle)) {
      api.restorePlacement(handle, saved, "hidden");
    } else if (
      api.isWindowMinimized(handle) ||
      api.getWindowRect(handle)?.x === parkedX ||
      parkedX === undefined
    ) {
      api.restorePlacement(handle, saved, foreground ? "normal" : "minimized");
    }
    saved = undefined;
    parkedX = undefined;
  };
  const sync = () => {
    if (saved) {
      if (
        api.getForegroundWindow() === handle ||
        !api.isWindowVisible(handle) ||
        (!api.isWindowMinimized(handle) && api.getWindowRect(handle)?.x !== parkedX)
      ) {
        restore();
        return;
      }
    }
    if (
      !api.isWindowMinimized(handle) ||
      !api.isWindowVisible(handle) ||
      !owns() ||
      !isWailsWindow(api, handle) ||
      findWebViewInputChild(handle, api) === null
    )
      return;
    saved ??= api.getWindowPlacement(handle);
    if (!saved) return;
    parkedX = undefined;
    if (!api.restorePlacement(handle, saved, "normal")) {
      restore();
      return;
    }
    parkedX = api.moveOffscreen(handle);
    if (parkedX === undefined || api.getWindowRect(handle)?.x !== parkedX) {
      parkedX = undefined;
      restore();
    }
  };
  return {
    sync,
    restore,
    owns,
    syncIfMinimized: () => {
      if (api.isWindowMinimized(handle)) sync();
    },
  };
};

const isMainFrameEvent = (
  event: IpcMainEvent | IpcMainInvokeEvent,
  contents: WebContents,
): boolean => event.sender === contents && event.senderFrame === contents.mainFrame;

const openPreviewWindow = (
  main: BrowserWindow,
  options: OpenWindowPreviewOptions,
  rawSources: ReadonlyMap<string, DesktopCapturerSource>,
  pageState: { html: string },
  ensurePreviewProtocol: (session: Session) => void,
  placementState: { refresh?: () => void },
  startPlacement: (
    target: WindowPreviewCaptureAuthorization,
  ) => Promise<ReturnType<typeof monitorPlacement> | undefined>,
): WindowPreviewWindowPort => {
  const captureSession = ElectronSession.fromPartition(options.partition);
  ensurePreviewProtocol(captureSession);
  const view = new WebContentsView({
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
  const contents = view.webContents;
  view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#111418" : "#f6f7f9");
  view.setBorderRadius(12);
  view.setVisible(false);
  main.contentView.addChildView(view);
  let sharing = false;
  let sharingTitle = "";
  const sessionId = Symbol("windowPreview");
  let route = "…",
    expires = 0,
    controlled = false;
  const publishState = (base: {
    readonly active: boolean;
    readonly controlActive: boolean;
    readonly title: string;
  }) => {
    controlled = base.controlActive;
    const next = {
      ...base,
      viewer: options.viewer ?? "",
      device: options.device ?? "",
      route,
      expires,
    };
    if (!updateWindowPreviewDesktopState(sessionId, next)) return;
    if (!main.isDestroyed()) main.webContents.send(WINDOW_PREVIEW_STATE_CHANNEL, next);
  };
  const publishInactive = () => {
    if (!releaseWindowPreviewDesktopSession(sessionId)) return;
    if (!main.isDestroyed()) {
      main.webContents.send(WINDOW_PREVIEW_STATE_CHANNEL, {
        active: false,
        controlActive: false,
        title: "",
      });
    }
  };
  const layout = () => {
    if (main.isDestroyed() || contents.isDestroyed()) return;
    const bounds = main.getContentBounds();
    const size = sharing ? SHARING_WINDOW_SIZE : APPROVAL_WINDOW_SIZE;
    const width = Math.max(1, Math.min(size.width, bounds.width - 24));
    const height = Math.max(1, Math.min(size.height, bounds.height - 64));
    view.setBounds({
      x: sharing ? bounds.width - width - 12 : Math.floor((bounds.width - width) / 2),
      y: sharing ? 48 : Math.max(48, Math.floor((bounds.height - height) / 2)),
      width,
      height,
    });
  };
  let placement: ReturnType<typeof monitorPlacement> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const refresh = () => {
    if (!locked && !suspended) placement?.syncIfMinimized();
  };
  const stopPlacement = () => {
    if (placementState.refresh === refresh) delete placementState.refresh;
    clearInterval(timer);
    placement?.restore();
    placement = undefined;
  };
  const destroy = () => {
    publishInactive();
    stopPlacement();
    if (!main.isDestroyed()) main.contentView.removeChildView(view);
    if (!contents.isDestroyed()) contents.close();
  };
  main.on("resize", layout);
  main.once("closed", destroy);
  layout();
  let locked = powerMonitor.getSystemIdleState(1) === "locked";
  let suspended = false;
  const lock = () => {
    locked = true;
    placement?.restore();
    options.onDesktopPause(true);
  };
  const unlock = () => {
    locked = false;
    options.onDesktopPause(suspended);
  };
  const suspend = () => {
    suspended = true;
    placement?.restore();
    options.onDesktopPause(true);
  };
  const resume = () => {
    suspended = false;
    locked ||= powerMonitor.getSystemIdleState(1) === "locked";
    options.onDesktopPause(locked);
  };
  powerMonitor.on("lock-screen", lock);
  powerMonitor.on("unlock-screen", unlock);
  powerMonitor.on("suspend", suspend);
  powerMonitor.on("resume", resume);
  contents.once("destroyed", () => {
    publishInactive();
    stopPlacement();
    main.off("resize", layout);
    main.off("closed", destroy);
    powerMonitor.off("lock-screen", lock);
    powerMonitor.off("unlock-screen", unlock);
    powerMonitor.off("suspend", suspend);
    powerMonitor.off("resume", resume);
  });
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.ipc.on(WINDOW_PREVIEW_IPC.approvalReady, (event) => {
    if (!isMainFrameEvent(event, contents) || sharing || main.isDestroyed()) return;
    if (options.allowCaptureWithoutUserGesture?.()) return;
    view.setVisible(true);
    if (!main.isVisible() || main.isMinimized()) main.showInactive();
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
        stopPlacement();
        if (authorization.keepRendering) {
          const next = await startPlacement(authorization);
          if (contents.isDestroyed() || main.isDestroyed() || locked || suspended) {
            reply(null);
            return;
          }
          if (next) {
            placement = next;
            placementState.refresh = refresh;
            placement.sync();
            timer = setInterval(() => {
              if (!locked && !suspended) placement?.sync();
            }, 200);
            if (!rawSources.has(authorization.sourceId)) {
              const sources = await desktopCapturer.getSources({
                types: ["window"],
                thumbnailSize: { width: 0, height: 0 },
              });
              const match = sources.find(
                (source) =>
                  source.id === authorization.sourceId && source.name === authorization.sourceName,
              );
              if (match && placement === next && next.owns() && !locked && !suspended) {
                reply(match);
                return;
              }
              stopPlacement();
              reply(null);
              return;
            }
          }
        }
        // The controller re-enumerated and matched this exact window just before returning it.
        const source = rawSources.get(authorization.sourceId);
        if (source && source.name === authorization.sourceName && source.id.startsWith("window:")) {
          reply(source);
          return;
        }
        stopPlacement();
        reply(null);
      } catch {
        stopPlacement();
        reply(null);
      }
    })();
  });

  return {
    get mediaSourceId() {
      try {
        return main.getMediaSourceId();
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
      if (sharing && channel === WINDOW_PREVIEW_IPC.controlActive && typeof payload === "boolean") {
        publishState({ active: true, controlActive: payload, title: sharingTitle });
      }
      if (!contents.isDestroyed()) contents.send(channel, payload);
    },
    loadHtml: (html) => {
      if (locked || suspended) return Promise.reject(new Error("Desktop is unavailable."));
      pageState.html = html;
      return contents.loadURL(WINDOW_PREVIEW_PAGE_URL);
    },
    onClosed: (listener) => {
      contents.on("destroyed", listener);
    },
    onRenderGone: (listener) => {
      contents.on("render-process-gone", listener);
    },
    status: (path, until) => {
      route = path;
      expires = until;
      publishState({ active: true, controlActive: controlled, title: sharingTitle });
    },
    approveRenewal: async (viewer) =>
      !main.isDestroyed() &&
      (
        await dialog.showMessageBox(main, {
          message: m(msg("Allow another 30 minutes of viewing?")),
          detail: viewer + " · " + sharingTitle,
          buttons: [m(msg("Deny")), m(msg("Allow"))],
          cancelId: 0,
          defaultId: 0,
        })
      ).response === 1,
    showSharing: (title) => {
      if (contents.isDestroyed() || main.isDestroyed()) return;
      sharingTitle = title;
      activateWindowPreviewDesktopSession(sessionId, {
        revoke: () => options.onRevoke?.(),
        stop: () => {
          if (!contents.isDestroyed()) contents.send(WINDOW_PREVIEW_IPC.stopRequested);
        },
        forget: () => {
          if (!contents.isDestroyed()) contents.send(WINDOW_PREVIEW_IPC.forgetRequested);
        },
      });
      sharing = true;
      layout();
      view.setVisible(false);
      publishState({ active: true, controlActive: false, title });
    },
    destroy,
    isDestroyed: () => contents.isDestroyed(),
  };
};

export const makeElectronWindowPreviewHostPort = (
  platform: NodeJS.Platform,
  getMain: () => BrowserWindow | undefined,
): WindowPreviewHostPort => {
  const placementState: { refresh?: () => void } = {};
  const rawSources = new Map<string, DesktopCapturerSource>();
  const pageState = { html: "" };
  let protocolSession: Session | null = null;
  const heldPointer: ControlInputState = { current: null };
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
      // Only always-on-top own windows can cover the foreground target. The main aicodev window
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

  const listSources = async (
    thumbnails: boolean,
    includeMinimized = false,
    hiddenProjectRoots: ReadonlyArray<string> = [],
  ): Promise<WindowPreviewSource[] | null> => {
    try {
      placementState.refresh?.();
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
      const previews = sources.map((source) =>
        sourceWithProcess(toPreviewSource(source), windowsApi),
      );
      if (includeMinimized && windowsApi)
        previews.push(...inactiveWailsSources(windowsApi, rawSources, hiddenProjectRoots));
      return previews;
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
    listSources: async ({ thumbnails, includeMinimized, hiddenProjectRoots }) =>
      listSources(thumbnails, includeMinimized, hiddenProjectRoots),
    ownMediaSourceIds,
    windowVisibility: (sourceId) => readWindowVisibility(sourceId, platform),
    processAncestry,
    hasLiveLauncher: async (ancestors) => {
      const launchers = ancestors.filter(
        (item) =>
          /[\\/]wails3?\.exe$/i.test(item.processPath ?? "") &&
          item.processStartTimeMs !== undefined,
      );
      if (launchers.length === 0) return true;
      const api = await getControlWindowsApi();
      return (
        !api ||
        launchers.some(
          (item) => api.getProcessCreationTimeMs(item.processId) === item.processStartTimeMs,
        )
      );
    },
    openWebPreviewWindow,
    controlGate: async (target, geometry, geometryScale) => {
      const api = await getControlWindowsApi();
      placementState.refresh?.();
      return readWindowPreviewControlGate(
        target,
        api,
        geometry === undefined ? { capabilityOnly: true } : { geometry, geometryScale },
      );
    },
    injectControlInput: async (
      target,
      event,
      expiresAtMs,
      isCancelled,
      geometry,
      geometryScale,
    ) => {
      const windowsApi = await getControlWindowsApi();
      if (windowsApi === null) return { accepted: false, reason: "unsupported_target" };
      placementState.refresh?.();
      const ownRects = ownVisibleWindowRects(windowsApi, target.sourceId);
      const targetHandle = windowHandleForSource(target.sourceId);
      let zOrderWindows: ReadonlyArray<WindowPreviewZOrderWindow> | null = null;
      return deliverWindowPreviewControlInput(
        windowsApi,
        target,
        event,
        heldPointer,
        expiresAtMs,
        isCancelled,
        (x, y) => {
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
        },
        geometry,
        geometryScale,
      );
    },
    cancelControlInput: async (target) => {
      const windowsApi = await getControlWindowsApi();
      if (windowsApi === null || heldPointer.current === null) {
        heldPointer.current = null;
        return;
      }
      const handle = windowHandleForSource(target.sourceId);
      if (
        handle !== null &&
        windowsApi.isWindow(handle) &&
        ownsTargetWindow(windowsApi, handle, target)
      ) {
        const child = findWebViewInputChild(handle, windowsApi);
        if (child !== null) releaseHeldPointer(windowsApi, child, heldPointer);
      }
      heldPointer.current = null;
    },
    confirmLaunch: async (detail) => {
      const main = getMain();
      return (
        !!main &&
        !main.isDestroyed() &&
        (
          await dialog.showMessageBox(main, {
            message: m(msg("Allow this device to run development scripts in this project once?")),
            detail,
            buttons: [m(msg("Deny")), m(msg("Allow"))],
            defaultId: 0,
            cancelId: 0,
          })
        ).response === 1
      );
    },
    openWindow: (options) => {
      const main = getMain();
      if (!main || main.isDestroyed()) throw new Error("Main window unavailable");
      return openPreviewWindow(
        main,
        options,
        rawSources,
        pageState,
        ensurePreviewProtocol,
        placementState,
        async (target) => {
          const api = await getControlWindowsApi();
          const handle = windowHandleForSource(target.sourceId);
          if (
            !api ||
            !handle ||
            !isWailsWindow(api, handle) ||
            !ownsTargetWindow(api, handle, target) ||
            findWebViewInputChild(handle, api) === null
          )
            return undefined;
          if (!api.isWindowVisible(handle)) {
            if (
              !target.wakeSingleInstance ||
              !target.processPath ||
              !target.processId ||
              !hasSingleInstanceHandler(api, target.processId) ||
              api.getProcessImagePath(target.processId) !== target.processPath
            )
              return undefined;
            // ShowWindow alone leaves the Wails WebView2 controller hidden.
            const wake = NodeChildProcess.spawn(target.processPath, [], {
              windowsHide: true,
              stdio: "ignore",
            });
            let failed = false;
            wake.on("error", () => {
              failed = true;
            });
            for (let i = 0; i < 40 && !failed; i++) {
              await delay(100);
              if (!ownsTargetWindow(api, handle, target)) return undefined;
              if (api.isWindowVisible(handle)) return monitorPlacement(api, target, handle);
            }
            return undefined;
          }
          return monitorPlacement(api, target, handle);
        },
      );
    },
  };
};
