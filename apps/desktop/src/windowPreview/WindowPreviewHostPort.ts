import type { WindowPreviewInputEvent } from "@aicodev/contracts";

import type { WindowPreviewProcessIdentity } from "./WindowPreviewReplacement.ts";

/** Electron boundary for the window preview host; tests drive this port directly. */
export interface WindowPreviewSource {
  readonly id: string;
  readonly hiddenSingleInstance?: boolean;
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

export interface WindowPreviewCaptureAuthorization extends Pick<
  WindowPreviewSource,
  "processId" | "processStartTimeMs" | "processPath"
> {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly keepRendering?: boolean;
  readonly wakeSingleInstance?: boolean;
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
  readonly onDesktopPause: (paused: boolean) => void;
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

export type WindowPreviewControlGateFailure =
  | "unsupported_target"
  | "not_foreground"
  | "target_hidden"
  | "target_closed";

export interface WindowPreviewControlGate {
  readonly supported: boolean;
  readonly canRenderOffscreen?: boolean;
  readonly ready: boolean;
  readonly reason?: WindowPreviewControlGateFailure;
}

export type WindowPreviewControlInputRejection =
  | WindowPreviewControlGateFailure
  | "control_expired"
  | "invalid_event"
  | "injection_failed";

export type WindowPreviewControlInputResult =
  | { readonly accepted: true }
  | { readonly accepted: false; readonly reason: WindowPreviewControlInputRejection };

export interface WindowPreviewHostPort {
  readonly listSources: (options: {
    readonly thumbnails: boolean;
    readonly includeMinimized?: boolean;
    readonly hiddenProjectRoots?: ReadonlyArray<string>;
  }) => Promise<ReadonlyArray<WindowPreviewSource> | null>;
  readonly ownMediaSourceIds: () => ReadonlySet<string>;
  /**
   * Native visibility for a captured window. Lets the host tell a minimized or tray-hidden
   * window apart from one that was closed when it drops out of the capture enumerator.
   */
  readonly windowVisibility?: (sourceId: string) => Promise<WindowPreviewWindowVisibility>;
  /**
   * Nearest-first process ancestry for a window's process, used only to verify a replacement
   * launched by the same dev task. Absent means the platform cannot prove process relationships.
   */
  readonly processAncestry?: (
    processId: number,
  ) => Promise<ReadonlyArray<WindowPreviewProcessIdentity> | null>;
  readonly hasLiveLauncher?: (
    ancestors: ReadonlyArray<WindowPreviewProcessIdentity>,
  ) => Promise<boolean>;
  /** Opens a web preview in the computer's default browser and returns its window source id. */
  readonly openWebPreviewWindow?: (url: string) => Promise<string | null>;
  /** Resolves the Wails/WebView2 child window and checks identity and visibility. */
  readonly controlGate?: (
    target: WindowPreviewCaptureAuthorization,
  ) => Promise<WindowPreviewControlGate>;
  /** Delivers one ordered event to the approved target without system-level input. */
  readonly injectControlInput?: (
    target: WindowPreviewCaptureAuthorization,
    event: WindowPreviewInputEvent,
    expiresAtMs: number,
    isCancelled: () => boolean,
  ) => Promise<WindowPreviewControlInputResult>;
  /** Releases any pointer button held by the last delivered input. */
  readonly cancelControlInput?: (target: WindowPreviewCaptureAuthorization) => Promise<void>;
  readonly openWindow: (options: OpenWindowPreviewOptions) => WindowPreviewWindowPort;
}
