/** Electron boundary for the window preview host; tests drive this port directly. */
export interface WindowPreviewSource {
  readonly id: string;
  readonly name: string;
  readonly thumbnailDataUrl?: string;
  readonly iconDataUrl?: string;
  /** Desktop-only process identity used to associate a window with a project artifact. */
  readonly processId?: number;
  readonly processPath?: string;
  /** OS process creation time in epoch milliseconds; distinguishes reused handles/PIDs. */
  readonly processStartTimeMs?: number;
}

export type WindowPreviewWindowVisibility = "visible" | "hidden" | "gone" | "unknown";

export interface WindowPreviewCaptureAuthorization {
  readonly sourceId: string;
  readonly sourceName: string;
}

export interface WindowPreviewWindowIpc {
  /** Handlers only run for the preview window's trusted main frame. */
  readonly handle: (channel: string, handler: (raw: unknown) => Promise<unknown>) => void;
  /** Listeners only run for the preview window's trusted main frame. */
  readonly on: (channel: string, listener: (raw: unknown) => void) => void;
}

export interface WindowPreviewWindowPort {
  readonly mediaSourceId: string;
  readonly ipc: WindowPreviewWindowIpc;
  readonly send: (channel: string, payload: unknown) => void;
  readonly loadHtml: (html: string) => Promise<void>;
  readonly onClosed: (listener: () => void) => void;
  readonly onRenderGone: (listener: () => void) => void;
  readonly showSharing: (title: string) => void;
  readonly destroy: () => void;
  readonly isDestroyed: () => boolean;
}

export interface OpenWindowPreviewOptions {
  readonly title: string;
  readonly preloadPath: string;
  readonly partition: string;
  /**
   * Called only after Electron confirms a main-frame, user-gesture, video-only display request.
   * Returning the exact selected window lets the adapter pass that source to the capture page.
   */
  readonly authorizeCapture: () => Promise<WindowPreviewCaptureAuthorization | null>;
  /** Set only for a window approved earlier, so the page may capture without a fresh click. */
  readonly allowCaptureWithoutUserGesture?: () => boolean;
}

export interface WindowPreviewHostPort {
  readonly listSources: (options: {
    readonly thumbnails: boolean;
  }) => Promise<ReadonlyArray<WindowPreviewSource> | null>;
  readonly ownMediaSourceIds: () => ReadonlySet<string>;
  /**
   * Native visibility for a captured window. Lets the host tell a minimized or tray-hidden
   * window apart from one that was closed when it drops out of the capture enumerator.
   */
  readonly windowVisibility?: (sourceId: string) => Promise<WindowPreviewWindowVisibility>;
  /** Opens a web preview in the computer's default browser and returns its window source id. */
  readonly openWebPreviewWindow?: (url: string) => Promise<string | null>;
  readonly openWindow: (options: OpenWindowPreviewOptions) => WindowPreviewWindowPort;
}
