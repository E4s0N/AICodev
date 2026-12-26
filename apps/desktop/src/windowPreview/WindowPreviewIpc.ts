import type {
  WindowPreviewHostSignalRejectReason,
  WindowPreviewMode,
  WindowPreviewIce,
  WindowPreviewSessionId,
} from "@aicodev/contracts";

/** Narrow IPC surface for the desktop-owned approval and capture window. */
export const WINDOW_PREVIEW_IPC = {
  ready: "window-preview:ready",
  approvalReady: "window-preview:approval-ready",
  listWindows: "window-preview:list-windows",
  select: "window-preview:select",
  deny: "window-preview:deny",
  captureReady: "window-preview:capture-ready",
  answer: "window-preview:answer",
  ice: "window-preview:ice",
  reject: "window-preview:reject",
  state: "window-preview:state",
  stop: "window-preview:stop",
  forget: "window-preview:forget",
  captureEnded: "window-preview:capture-ended",
  controlActive: "window-preview:control-active",
  capturePaused: "window-preview:capture-paused",
  stopRequested: "window-preview:stop-requested",
  forgetRequested: "window-preview:forget-requested",
  resetMedia: "window-preview:reset-media",
  offer: "window-preview:offer",
  viewerIce: "window-preview:viewer-ice",
} as const;

export interface WindowPreviewApprovalRequest {
  readonly sessionId: WindowPreviewSessionId;
  readonly projectTitle: string;
  readonly threadTitle?: string;
  readonly viewerLabel: string;
  readonly mode: WindowPreviewMode;
}

export interface WindowPreviewWindowCandidate {
  readonly token: string;
  readonly title: string;
  readonly thumbnailDataUrl?: string;
  readonly iconDataUrl?: string;
}

export interface WindowPreviewPageStrings {
  readonly brand: string;
  readonly requestEyebrow: string;
  readonly requestHeading: string;
  readonly requestDescription: string;
  readonly projectLabel: string;
  readonly threadLabel: string;
  readonly requesterLabel: string;
  readonly windowsHeading: string;
  readonly refresh: string;
  readonly loadingWindows: string;
  readonly noWindows: string;
  readonly allow: string;
  readonly deny: string;
  readonly startingCapture: string;
  readonly captureFailed: string;
  readonly controlBadge: string;
  readonly readOnlyBadge: string;
  readonly sharingHeading: string;
  readonly sharingDescription: string;
  readonly waitingViewer: string;
  readonly connected: string;
  readonly paused: string;
  readonly connectionFailed: string;
  readonly windowEnded: string;
  readonly stopSharing: string;
  readonly forgetWindow: string;
  readonly thumbnailImageAlt: string;
  readonly viewerFallback: string;
  readonly unknownProject: string;
}

export interface WindowPreviewInit {
  readonly resumable?: boolean;
  readonly ice?: WindowPreviewIce;
  readonly request: WindowPreviewApprovalRequest;
  readonly candidates: ReadonlyArray<WindowPreviewWindowCandidate>;
  readonly selectedToken?: string;
  readonly autoApprove?: boolean;
  readonly projectControl?: boolean;
  readonly strings: WindowPreviewPageStrings;
}

export interface WindowPreviewCaptureSize {
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface WindowPreviewCaptureReady {
  readonly epoch: number;
  readonly label: string;
}

export interface WindowPreviewOffer {
  readonly epoch: number;
  readonly seq: number;
  readonly sdp: string;
}

export interface WindowPreviewViewerIce {
  readonly epoch: number;
  readonly seq: number;
  readonly candidate: string;
}

export interface WindowPreviewAnswerInput {
  readonly epoch: number;
  readonly sdp: string;
}

export interface WindowPreviewRejectInput {
  readonly epoch: number;
  readonly reason: WindowPreviewHostSignalRejectReason;
}

export interface WindowPreviewHostStateInput {
  readonly epoch: number;
  readonly state: "viewing" | "paused";
  readonly reason?: "window_hidden" | "paused_by_host" | "window_closed";
  readonly geometry?: WindowPreviewCaptureSize;
}

export interface WindowPreviewHostBridge {
  readonly ready: () => Promise<WindowPreviewInit>;
  readonly approvalReady: () => void;
  readonly listWindows: () => Promise<ReadonlyArray<WindowPreviewWindowCandidate>>;
  readonly select: (token: string) => void;
  readonly deny: () => void;
  readonly captureReady: (size: WindowPreviewCaptureSize) => Promise<WindowPreviewCaptureReady>;
  readonly answer: (input: WindowPreviewAnswerInput) => void;
  readonly ice: (input: { readonly epoch: number; readonly candidate: string }) => void;
  readonly reject: (input: WindowPreviewRejectInput) => void;
  readonly state: (input: WindowPreviewHostStateInput) => void;
  readonly stop: () => void;
  readonly forget: () => void;
  readonly captureEnded: () => void;
  readonly onControlActive: (listener: (active: boolean) => void) => () => void;
  readonly onCapturePaused: (listener: (paused: boolean) => void) => () => void;
  readonly onStopRequested?: (listener: () => void) => () => void;
  readonly onForgetRequested?: (listener: () => void) => () => void;
  readonly onResetMedia: (
    listener: (value: { epoch: number; ice?: WindowPreviewIce }) => void,
  ) => () => void;
  readonly onOffer: (listener: (offer: WindowPreviewOffer) => void) => () => void;
  readonly onIce: (listener: (ice: WindowPreviewViewerIce) => void) => () => void;
}
