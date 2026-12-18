import * as Schema from "effect/Schema";

import {
  AuthSessionId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/**
 * Wire protocol for showing one locally approved desktop window in a remote viewer.
 * The host channel is a separate local protocol: only the desktop can approve a target.
 */
export const WINDOW_PREVIEW_PROTOCOL_VERSION = 1 as const;
export const WINDOW_PREVIEW_APPROVAL_TIMEOUT_MS = 60_000;
export const WINDOW_PREVIEW_VIEW_TIMEOUT_MS = 30 * 60_000;
export const WINDOW_PREVIEW_MAX_SDP_BYTES = 64 * 1024;
export const WINDOW_PREVIEW_MAX_ICE_BYTES = 4 * 1024;
export const WINDOW_PREVIEW_MAX_ICE_CANDIDATES_PER_EPOCH = 128;
export const WINDOW_PREVIEW_MAX_SDP_SIGNALS_PER_EPOCH = 8;
export const WINDOW_PREVIEW_MAX_RETAINED_ENDED_SESSIONS = 32;

export const WindowPreviewSessionId = TrimmedNonEmptyString.pipe(
  Schema.brand("WindowPreviewSessionId"),
);
export type WindowPreviewSessionId = typeof WindowPreviewSessionId.Type;

export const WindowPreviewRequestId = TrimmedNonEmptyString.pipe(
  Schema.brand("WindowPreviewRequestId"),
);
export type WindowPreviewRequestId = typeof WindowPreviewRequestId.Type;

export const WindowPreviewHostInstanceId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(128),
).pipe(Schema.brand("WindowPreviewHostInstanceId"));
export type WindowPreviewHostInstanceId = typeof WindowPreviewHostInstanceId.Type;

export const WindowPreviewMode = Schema.Literals(["view", "control"]);
export type WindowPreviewMode = typeof WindowPreviewMode.Type;

export const WindowPreviewState = Schema.Literals([
  "waiting_for_approval",
  "connecting",
  "viewing",
  "paused",
  "ended",
]);
export type WindowPreviewState = typeof WindowPreviewState.Type;

export const WindowPreviewUnavailableReason = Schema.Literals([
  "host_unavailable",
  "protocol_unsupported",
  "protocol_error",
]);
export type WindowPreviewUnavailableReason = typeof WindowPreviewUnavailableReason.Type;

export const WindowPreviewReason = Schema.Literals([
  "host_unavailable",
  "host_denied",
  "host_stopped",
  "viewer_stopped",
  "viewer_disconnected",
  "approval_timeout",
  "view_timeout",
  "window_hidden",
  "window_closed",
  "target_changed",
  "session_locked",
  "recompiling",
  "paused_by_host",
  "no_preview_surface",
  "protocol_unsupported",
  "protocol_error",
  "internal_error",
]);
export type WindowPreviewReason = typeof WindowPreviewReason.Type;

export const WindowPreviewErrorReason = Schema.Literals([
  "project_not_found",
  "thread_not_found",
  "thread_not_in_project",
  "host_unavailable",
  "protocol_unsupported",
  "protocol_error",
  "unsupported_mode",
  "busy",
  "already_active",
  "request_conflict",
  "session_not_found",
  "invalid_state",
  "stale_epoch",
  "stale_signal",
  "invalid_signal",
  "signal_too_large",
  "signal_limit_exceeded",
  "internal_error",
]);
export type WindowPreviewErrorReason = typeof WindowPreviewErrorReason.Type;

const WINDOW_PREVIEW_ERROR_MESSAGES: Record<WindowPreviewErrorReason, string> = {
  project_not_found: "This project is not available for window preview.",
  thread_not_found: "This thread is not available for window preview.",
  thread_not_in_project: "This thread does not belong to the requested project.",
  host_unavailable: "No desktop app is available to approve a window preview.",
  protocol_unsupported: "The desktop app does not support this window preview protocol version.",
  protocol_error: "The desktop app sent an invalid window preview message.",
  unsupported_mode: "This window preview mode is not supported yet.",
  busy: "Another viewer is already using window preview on this desktop.",
  already_active: "Stop the current window preview before starting another one.",
  request_conflict: "This request id was already used for a different window preview.",
  session_not_found: "This window preview is no longer available.",
  invalid_state: "The window preview is not in a state that accepts this request.",
  stale_epoch: "This window preview negotiation has been superseded.",
  stale_signal: "This signaling message arrived out of order.",
  invalid_signal: "This signaling message is empty or not supported.",
  signal_too_large: "The signaling message exceeds the allowed size.",
  signal_limit_exceeded: "Too many signaling messages were sent for this preview.",
  internal_error: "The window preview could not be completed.",
};

export class WindowPreviewError extends Schema.TaggedError<WindowPreviewError>()(
  "WindowPreviewError",
  {
    reason: WindowPreviewErrorReason,
    sessionId: Schema.optionalKey(WindowPreviewSessionId),
  },
) {
  override get message(): string {
    return WINDOW_PREVIEW_ERROR_MESSAGES[this.reason];
  }
}

export const WindowPreviewCapabilitiesInput = Schema.Struct({
  projectId: ProjectId,
});
export type WindowPreviewCapabilitiesInput = typeof WindowPreviewCapabilitiesInput.Type;

export const WindowPreviewCapabilities = Schema.Struct({
  version: Schema.Literal(WINDOW_PREVIEW_PROTOCOL_VERSION),
  available: Schema.Boolean,
  modes: Schema.Array(WindowPreviewMode),
  reason: Schema.optionalKey(WindowPreviewUnavailableReason),
});
export type WindowPreviewCapabilities = typeof WindowPreviewCapabilities.Type;

export const WindowPreviewSource = Schema.Struct({
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
});
export type WindowPreviewSource = typeof WindowPreviewSource.Type;

export const WindowPreviewGeometry = Schema.Struct({
  version: NonNegativeInt,
  widthPx: PositiveInt,
  heightPx: PositiveInt,
});
export type WindowPreviewGeometry = typeof WindowPreviewGeometry.Type;

export const WindowPreviewSession = Schema.Struct({
  version: Schema.Literal(WINDOW_PREVIEW_PROTOCOL_VERSION),
  sessionId: WindowPreviewSessionId,
  projectId: ProjectId,
  threadId: Schema.optionalKey(ThreadId),
  mode: WindowPreviewMode,
  state: WindowPreviewState,
  epoch: NonNegativeInt,
  revision: NonNegativeInt,
  reason: Schema.optionalKey(WindowPreviewReason),
  expiresAt: Schema.DateTimeUtc,
  source: Schema.optionalKey(WindowPreviewSource),
  geometry: Schema.optionalKey(WindowPreviewGeometry),
  controlAllowed: Schema.Boolean,
});
export type WindowPreviewSession = typeof WindowPreviewSession.Type;

export const WindowPreviewRequestInput = Schema.Struct({
  projectId: ProjectId,
  threadId: Schema.optionalKey(ThreadId),
  requestId: Schema.optionalKey(WindowPreviewRequestId),
  mode: Schema.optionalKey(WindowPreviewMode),
});
export type WindowPreviewRequestInput = typeof WindowPreviewRequestInput.Type;

export const WindowPreviewViewerSignal = Schema.Union([
  Schema.Struct({ type: Schema.Literal("offer"), sdp: Schema.String }),
  Schema.Struct({ type: Schema.Literal("ice"), candidate: Schema.String }),
]);
export type WindowPreviewViewerSignal = typeof WindowPreviewViewerSignal.Type;

export const WindowPreviewHostSignalRejectReason = Schema.Literals([
  "invalid_offer",
  "unsupported_codec",
  "internal_error",
]);
export type WindowPreviewHostSignalRejectReason = typeof WindowPreviewHostSignalRejectReason.Type;

export const WindowPreviewHostSignalPayload = Schema.Union([
  Schema.Struct({ type: Schema.Literal("answer"), sdp: Schema.String }),
  Schema.Struct({ type: Schema.Literal("ice"), candidate: Schema.String }),
  Schema.Struct({ type: Schema.Literal("reject"), reason: WindowPreviewHostSignalRejectReason }),
]);
export type WindowPreviewHostSignalPayload = typeof WindowPreviewHostSignalPayload.Type;

export const WindowPreviewSignalInput = Schema.Struct({
  sessionId: WindowPreviewSessionId,
  epoch: NonNegativeInt,
  seq: NonNegativeInt,
  signal: WindowPreviewViewerSignal,
});
export type WindowPreviewSignalInput = typeof WindowPreviewSignalInput.Type;

export const WindowPreviewSignalResult = Schema.Struct({
  accepted: Schema.Literal(true),
});
export type WindowPreviewSignalResult = typeof WindowPreviewSignalResult.Type;

export const WindowPreviewSubscribeInput = Schema.Struct({
  sessionId: WindowPreviewSessionId,
});
export type WindowPreviewSubscribeInput = typeof WindowPreviewSubscribeInput.Type;

export const WindowPreviewStateEvent = Schema.Struct({
  version: Schema.Literal(WINDOW_PREVIEW_PROTOCOL_VERSION),
  type: Schema.Literal("state"),
  session: WindowPreviewSession,
});
export type WindowPreviewStateEvent = typeof WindowPreviewStateEvent.Type;

export const WindowPreviewSignalEvent = Schema.Struct({
  version: Schema.Literal(WINDOW_PREVIEW_PROTOCOL_VERSION),
  type: Schema.Literal("signal"),
  sessionId: WindowPreviewSessionId,
  epoch: NonNegativeInt,
  seq: NonNegativeInt,
  signal: WindowPreviewHostSignalPayload,
});
export type WindowPreviewSignalEvent = typeof WindowPreviewSignalEvent.Type;

export const WindowPreviewStreamEvent = Schema.Union([
  WindowPreviewStateEvent,
  WindowPreviewSignalEvent,
]);
export type WindowPreviewStreamEvent = typeof WindowPreviewStreamEvent.Type;

export const WindowPreviewStopInput = Schema.Struct({
  sessionId: WindowPreviewSessionId,
});
export type WindowPreviewStopInput = typeof WindowPreviewStopInput.Type;

export const WindowPreviewStopResult = Schema.Struct({
  closed: Schema.Boolean,
});
export type WindowPreviewStopResult = typeof WindowPreviewStopResult.Type;

const WindowPreviewTarget = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
});

export const WindowPreviewHostHello = Schema.Struct({
  type: Schema.Literal("hello"),
  version: Schema.Int,
  hostInstanceId: WindowPreviewHostInstanceId,
  platform: TrimmedNonEmptyString.check(Schema.isMaxLength(32)),
  modes: Schema.Array(WindowPreviewMode).check(Schema.isMaxLength(8)),
});
export type WindowPreviewHostHello = typeof WindowPreviewHostHello.Type;

export const WindowPreviewHostDecision = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("decision"),
    sessionId: WindowPreviewSessionId,
    approved: Schema.Literal(true),
    target: WindowPreviewTarget,
    geometry: Schema.Struct({ widthPx: PositiveInt, heightPx: PositiveInt }),
  }),
  Schema.Struct({
    type: Schema.Literal("decision"),
    sessionId: WindowPreviewSessionId,
    approved: Schema.Literal(false),
  }),
]);
export type WindowPreviewHostDecision = typeof WindowPreviewHostDecision.Type;

export const WindowPreviewHostStateUpdate = Schema.Struct({
  type: Schema.Literal("state"),
  sessionId: WindowPreviewSessionId,
  epoch: NonNegativeInt,
  state: Schema.Literals(["viewing", "paused"]),
  reason: Schema.optionalKey(WindowPreviewReason),
  geometry: Schema.optionalKey(Schema.Struct({ widthPx: PositiveInt, heightPx: PositiveInt })),
});
export type WindowPreviewHostStateUpdate = typeof WindowPreviewHostStateUpdate.Type;

export const WindowPreviewHostSignal = Schema.Struct({
  type: Schema.Literal("signal"),
  sessionId: WindowPreviewSessionId,
  epoch: NonNegativeInt,
  seq: NonNegativeInt,
  signal: WindowPreviewHostSignalPayload,
});
export type WindowPreviewHostSignal = typeof WindowPreviewHostSignal.Type;

export const WindowPreviewHostEnded = Schema.Struct({
  type: Schema.Literal("ended"),
  sessionId: WindowPreviewSessionId,
  reason: WindowPreviewReason,
});
export type WindowPreviewHostEnded = typeof WindowPreviewHostEnded.Type;

export const WindowPreviewHostBye = Schema.Struct({
  type: Schema.Literal("bye"),
});
export type WindowPreviewHostBye = typeof WindowPreviewHostBye.Type;

export const WindowPreviewHostEvent = Schema.Union([
  WindowPreviewHostHello,
  WindowPreviewHostDecision,
  WindowPreviewHostStateUpdate,
  WindowPreviewHostSignal,
  WindowPreviewHostEnded,
  WindowPreviewHostBye,
]);
export type WindowPreviewHostEvent = typeof WindowPreviewHostEvent.Type;

export const WindowPreviewHostRequestCommand = Schema.Struct({
  type: Schema.Literal("request"),
  sessionId: WindowPreviewSessionId,
  project: Schema.Struct({
    id: ProjectId,
    title: Schema.String.check(Schema.isMaxLength(200)),
    /** Optional desktop-only hints for auto-selecting the project's preview window. */
    workspaceRoot: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
    previewUrls: Schema.optionalKey(
      Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(2048))).check(
        Schema.isMaxLength(8),
      ),
    ),
  }),
  thread: Schema.optionalKey(
    Schema.Struct({
      id: ThreadId,
      title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
      worktreePath: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
    }),
  ),
  viewer: Schema.Struct({
    sessionId: AuthSessionId,
    label: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  }),
});
export type WindowPreviewHostRequestCommand = typeof WindowPreviewHostRequestCommand.Type;

export const WindowPreviewHostCommand = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("welcome"),
    version: Schema.Literal(WINDOW_PREVIEW_PROTOCOL_VERSION),
  }),
  Schema.Struct({
    type: Schema.Literal("unsupported"),
    supportedVersion: Schema.Literal(WINDOW_PREVIEW_PROTOCOL_VERSION),
    reason: Schema.Literals(["version", "capabilities"]),
  }),
  WindowPreviewHostRequestCommand,
  Schema.Struct({
    type: Schema.Literal("cancelRequest"),
    sessionId: WindowPreviewSessionId,
    reason: WindowPreviewReason,
  }),
  Schema.Struct({
    type: Schema.Literal("signal"),
    sessionId: WindowPreviewSessionId,
    epoch: NonNegativeInt,
    seq: NonNegativeInt,
    signal: WindowPreviewViewerSignal,
  }),
  Schema.Struct({
    type: Schema.Literal("stop"),
    sessionId: WindowPreviewSessionId,
    reason: WindowPreviewReason,
  }),
]);
export type WindowPreviewHostCommand = typeof WindowPreviewHostCommand.Type;
