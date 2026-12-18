/** Electron boundary for the window preview host; tests drive this port directly. */
export interface WindowPreviewSource {
  readonly id: string;
  readonly name: string;
  readonly thumbnailDataUrl?: string;
  readonly iconDataUrl?: string;
}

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
}

export interface WindowPreviewHostPort {
  readonly listSources: (options: {
    readonly thumbnails: boolean;
  }) => Promise<ReadonlyArray<WindowPreviewSource> | null>;
  readonly ownMediaSourceIds: () => ReadonlySet<string>;
  readonly openWindow: (options: OpenWindowPreviewOptions) => WindowPreviewWindowPort;
}
