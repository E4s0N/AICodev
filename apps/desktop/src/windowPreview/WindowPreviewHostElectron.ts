// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- The browser-window probe is an Electron main-process boundary outside an Effect fiber.
import {
  BrowserWindow,
  desktopCapturer,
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

import {
  loadWindowsForegroundApi,
  type WindowsForegroundApi,
} from "../electron/WindowsForeground.ts";
import type {
  OpenWindowPreviewOptions,
  WindowPreviewHostPort,
  WindowPreviewSource,
  WindowPreviewWindowVisibility,
  WindowPreviewWindowPort,
} from "./WindowPreviewHostPort.ts";
import { WINDOW_PREVIEW_PAGE_URL, WINDOW_PREVIEW_SCHEME } from "./WindowPreviewHostScheme.ts";
import { chooseBrowserWindowSource } from "./WindowPreviewTargeting.ts";

const APPROVAL_WINDOW_SIZE = { width: 880, height: 700 } as const;
const SHARING_WINDOW_SIZE = { width: 420, height: 340 } as const;
const THUMBNAIL_SIZE = { width: 256, height: 144 } as const;
const MAX_IMAGE_DATA_URL_LENGTH = 512 * 1024;
const WEB_PREVIEW_WINDOW_WAIT_MS = 12_000;
const WEB_PREVIEW_WINDOW_POLL_MS = 250;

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

  return {
    listSources: async ({ thumbnails }) => listSources(thumbnails),
    ownMediaSourceIds,
    windowVisibility: (sourceId) => readWindowVisibility(sourceId, platform),
    openWebPreviewWindow,
    openWindow: (options) =>
      openPreviewWindow(options, rawSources, pageState, ensurePreviewProtocol),
  };
};
