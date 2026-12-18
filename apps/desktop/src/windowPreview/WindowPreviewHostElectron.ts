import {
  BrowserWindow,
  desktopCapturer,
  nativeTheme,
  session as ElectronSession,
  type DesktopCapturerSource,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type NativeImage,
  type Session,
  type WebContents,
} from "electron";

import type {
  OpenWindowPreviewOptions,
  WindowPreviewHostPort,
  WindowPreviewSource,
  WindowPreviewWindowPort,
} from "./WindowPreviewHostPort.ts";
import { WINDOW_PREVIEW_PAGE_URL, WINDOW_PREVIEW_SCHEME } from "./WindowPreviewHostScheme.ts";

const APPROVAL_WINDOW_SIZE = { width: 880, height: 700 } as const;
const SHARING_WINDOW_SIZE = { width: 420, height: 340 } as const;
const THUMBNAIL_SIZE = { width: 256, height: 144 } as const;
const MAX_IMAGE_DATA_URL_LENGTH = 512 * 1024;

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
          !request.userGesture ||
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

export const makeElectronWindowPreviewHostPort = (): WindowPreviewHostPort => {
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
  return {
    listSources: async ({ thumbnails }) => {
      try {
        const sources = await desktopCapturer.getSources(
          thumbnails
            ? { types: ["window"], thumbnailSize: THUMBNAIL_SIZE, fetchWindowIcons: true }
            : { types: ["window"], thumbnailSize: { width: 0, height: 0 } },
        );
        rawSources.clear();
        for (const source of sources) rawSources.set(source.id, source);
        return sources.map(toPreviewSource);
      } catch {
        return null;
      }
    },
    ownMediaSourceIds: () => {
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
    },
    openWindow: (options) =>
      openPreviewWindow(options, rawSources, pageState, ensurePreviewProtocol),
  };
};
