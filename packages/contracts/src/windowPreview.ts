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
export const WINDOW_PREVIEW_CONTROL_REQUEST_TIMEOUT_MS = 60_000;
export const WINDOW_PREVIEW_CONTROL_LEASE_MS = 5 * 60_000;
export const WINDOW_PREVIEW_MAX_SDP_BYTES = 64 * 1024;
export const WINDOW_PREVIEW_MAX_ICE_BYTES = 4 * 1024;
export const WINDOW_PREVIEW_MAX_ICE_CANDIDATES_PER_EPOCH = 128;
export const WINDOW_PREVIEW_MAX_SDP_SIGNALS_PER_EPOCH = 8;
export const WINDOW_PREVIEW_MAX_RETAINED_ENDED_SESSIONS = 32;
export const WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH = 64;
export const WINDOW_PREVIEW_MAX_WHEEL_DELTA = 1_200;

export const WindowPreviewSessionId = TrimmedNonEmptyString.pipe(
  Schema.brand("WindowPreviewSessionId"),
);
export type WindowPreviewSessionId = typeof WindowPreviewSessionId.Type;

export const WindowPreviewRequestId = TrimmedNonEmptyString.pipe(
  Schema.brand("WindowPreviewRequestId"),
);
export type WindowPreviewRequestId = typeof WindowPreviewRequestId.Type;

export const WindowPreviewControlLeaseId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(128),
).pipe(Schema.brand("WindowPreviewControlLeaseId"));
export type WindowPreviewControlLeaseId = typeof WindowPreviewControlLeaseId.Type;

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
  "control_not_allowed",
  "control_denied",
  "control_timeout",
  "control_lease_expired",
  "stale_control_lease",
  "stale_geometry",
  "stale_input",
  "input_rejected",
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
  control_not_allowed: "Remote control is not available for this window preview.",
  control_denied: "The control request was denied on the computer.",
  control_timeout: "The control request timed out on the computer.",
  control_lease_expired: "The control lease has expired. Request control again to continue.",
  stale_control_lease: "This control lease is no longer active.",
  stale_geometry: "The window geometry changed. Wait for the updated view before continuing.",
  stale_input: "This input event was already handled or arrived out of order.",
  input_rejected: "The computer could not deliver this input event.",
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

export const WindowPreviewControlLease = Schema.Struct({
  controlLeaseId: WindowPreviewControlLeaseId,
  expiresAt: Schema.DateTimeUtc,
  geometryVersion: NonNegativeInt,
});
export type WindowPreviewControlLease = typeof WindowPreviewControlLease.Type;

export const WindowPreviewPolicy = Schema.Literals(["auto", "direct", "relay"]);
export type WindowPreviewPolicy = typeof WindowPreviewPolicy.Type;

export const WindowPreviewRelaySettings = Schema.Struct({
  enabled: Schema.Boolean,
  urls: Schema.Array(Schema.String.check(Schema.isMaxLength(512))).check(Schema.isMaxLength(8)),
  policy: WindowPreviewPolicy,
});
export type WindowPreviewRelaySettings = typeof WindowPreviewRelaySettings.Type;

export const WindowPreviewRelayCommand = Schema.Union([
  Schema.Struct({ type: Schema.Literal("read") }),
  Schema.Struct({ type: Schema.Literal("test") }),
  Schema.Struct({
    type: Schema.Literal("save"),
    settings: WindowPreviewRelaySettings,
    secret: Schema.optionalKey(Schema.String),
  }),
]);
export type WindowPreviewRelayCommand = typeof WindowPreviewRelayCommand.Type;

export const WindowPreviewIce = Schema.Struct({
  iceTransportPolicy: Schema.Literals(["all", "relay"]),
  iceServers: Schema.Array(
    Schema.Struct({
      urls: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
      username: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
      credential: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
    }),
  ).check(Schema.isMaxLength(8)),
});
export type WindowPreviewIce = typeof WindowPreviewIce.Type;

export const WindowPreviewRelayResult = Schema.Struct({
  settings: WindowPreviewRelaySettings,
  hasSecret: Schema.Boolean,
  testIce: Schema.optionalKey(WindowPreviewIce),
});
export type WindowPreviewRelayResult = typeof WindowPreviewRelayResult.Type;

export const WindowPreviewSession = Schema.Struct({
  resumable: Schema.optionalKey(Schema.Boolean),
  launched: Schema.optionalKey(Schema.Boolean),
  renewal: Schema.optionalKey(Schema.Literals(["pending", "denied", "approved"])),
  disconnected: Schema.optionalKey(Schema.Boolean),
  recoveryDeadline: Schema.optionalKey(Schema.Number),
  desktopPolicy: Schema.optionalKey(WindowPreviewPolicy),
  serverTime: Schema.optionalKey(Schema.Number),

  ice: Schema.optionalKey(WindowPreviewIce),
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
  control: Schema.optionalKey(WindowPreviewControlLease),
});
export type WindowPreviewSession = typeof WindowPreviewSession.Type;

export const WindowPreviewRequestInput = Schema.Struct({
  resumable: Schema.optionalKey(Schema.Boolean),
  policy: Schema.optionalKey(WindowPreviewPolicy),
  projectId: ProjectId,
  threadId: Schema.optionalKey(ThreadId),
  requestId: Schema.optionalKey(WindowPreviewRequestId),
  mode: Schema.optionalKey(WindowPreviewMode),
});
export type WindowPreviewRequestInput = typeof WindowPreviewRequestInput.Type;

const WindowPreviewTransportSignal = Schema.Union([
  Schema.Struct({ type: Schema.Literal("offer"), sdp: Schema.String }),
  Schema.Struct({ type: Schema.Literal("ice"), candidate: Schema.String }),
]);
export const WindowPreviewViewerSignal = Schema.Union([
  WindowPreviewTransportSignal,
  Schema.Struct({
    type: Schema.Literal("restart"),
    policy: Schema.optionalKey(WindowPreviewPolicy),
  }),
  Schema.Struct({
    type: Schema.Literal("frame"),
    route: Schema.optionalKey(
      Schema.Literals(["P2P", "TURN", "TURN UDP", "TURN TCP", "TURN TLS", "…"]),
    ),
    geometryVersion: PositiveInt,
  }),
  Schema.Struct({ type: Schema.Literal("recovering") }),
  Schema.Struct({ type: Schema.Literal("suspend") }),
  Schema.Struct({ type: Schema.Literal("renewView") }),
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

export const WindowPreviewRequestControlInput = Schema.Struct({
  sessionId: WindowPreviewSessionId,
  epoch: NonNegativeInt,
});
export type WindowPreviewRequestControlInput = typeof WindowPreviewRequestControlInput.Type;

const WindowPreviewUnitCoordinate = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: 1 }),
);

const modifierFields = {
  shiftKey: Schema.optionalKey(Schema.Boolean),
  ctrlKey: Schema.optionalKey(Schema.Boolean),
};

export const WindowPreviewKey = Schema.Literals([
  "enter",
  "backspace",
  "tab",
  "escape",
  "delete",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
  "home",
  "end",
  "pageup",
  "pagedown",
]);
export type WindowPreviewKey = typeof WindowPreviewKey.Type;

export const WindowPreviewInputEvent = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("pointer.tap"),
    x: WindowPreviewUnitCoordinate,
    y: WindowPreviewUnitCoordinate,
    button: Schema.Literals(["primary", "secondary"]),
    clickCount: Schema.optionalKey(Schema.Literals([1, 2])),
    ...modifierFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("pointer.down"),
    x: WindowPreviewUnitCoordinate,
    y: WindowPreviewUnitCoordinate,
    ...modifierFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("pointer.move"),
    x: WindowPreviewUnitCoordinate,
    y: WindowPreviewUnitCoordinate,
    ...modifierFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("pointer.up"),
    x: WindowPreviewUnitCoordinate,
    y: WindowPreviewUnitCoordinate,
    ...modifierFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("wheel"),
    x: WindowPreviewUnitCoordinate,
    y: WindowPreviewUnitCoordinate,
    deltaY: Schema.Int.check(
      Schema.isBetween({
        minimum: -WINDOW_PREVIEW_MAX_WHEEL_DELTA,
        maximum: WINDOW_PREVIEW_MAX_WHEEL_DELTA,
      }),
    ),
    ...modifierFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("text"),
    text: Schema.String.check(Schema.isMaxLength(WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH)),
  }),
  Schema.Struct({
    kind: Schema.Literal("key"),
    key: WindowPreviewKey,
  }),
]);
export type WindowPreviewInputEvent = typeof WindowPreviewInputEvent.Type;

export const WindowPreviewInput = Schema.Struct({
  sessionId: WindowPreviewSessionId,
  epoch: NonNegativeInt,
  controlLeaseId: WindowPreviewControlLeaseId,
  geometryVersion: NonNegativeInt,
  seq: NonNegativeInt,
  event: WindowPreviewInputEvent,
});
export type WindowPreviewInput = typeof WindowPreviewInput.Type;

export const WindowPreviewInputResult = Schema.Struct({
  accepted: Schema.Literal(true),
});
export type WindowPreviewInputResult = typeof WindowPreviewInputResult.Type;

export const WindowPreviewReleaseControlInput = Schema.Struct({
  sessionId: WindowPreviewSessionId,
  controlLeaseId: WindowPreviewControlLeaseId,
});
export type WindowPreviewReleaseControlInput = typeof WindowPreviewReleaseControlInput.Type;

export const WindowPreviewReleaseControlResult = Schema.Struct({
  released: Schema.Literal(true),
});
export type WindowPreviewReleaseControlResult = typeof WindowPreviewReleaseControlResult.Type;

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
  keepDevelopment: Schema.optionalKey(Schema.Boolean),
  sessionId: WindowPreviewSessionId,
});
export type WindowPreviewStopInput = typeof WindowPreviewStopInput.Type;

export const WindowPreviewStopResult = Schema.Struct({
  closed: Schema.Boolean,
});
export type WindowPreviewStopResult = typeof WindowPreviewStopResult.Type;

export const WindowPreviewControlEndReason = Schema.Literals([
  "control_denied",
  "control_timeout",
  "control_unavailable",
  "control_expired",
  "viewer_released",
  "host_released",
  "focus_lost",
  "target_hidden",
  "target_closed",
  "target_changed",
  "geometry_changed",
  "host_stopped",
  "session_ended",
  "permission_revoked",
]);
export type WindowPreviewControlEndReason = typeof WindowPreviewControlEndReason.Type;

const WindowPreviewTarget = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
});

export const WindowPreviewHostHello = Schema.Struct({
  resumable: Schema.optionalKey(Schema.Boolean),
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
    controlAllowed: Schema.optionalKey(Schema.Boolean),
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
  missingProjectWindow: Schema.optionalKey(Schema.Boolean),
});
export type WindowPreviewHostEnded = typeof WindowPreviewHostEnded.Type;

export const WindowPreviewHostControl = Schema.Struct({
  type: Schema.Literal("control"),
  sessionId: WindowPreviewSessionId,
  epoch: NonNegativeInt,
  controlLeaseId: WindowPreviewControlLeaseId,
  // The host channel is NDJSON; keep this codec reversible through plain JSON.
  expiresAt: Schema.DateTimeUtcFromString,
  geometryVersion: NonNegativeInt,
});
export type WindowPreviewHostControl = typeof WindowPreviewHostControl.Type;

export const WindowPreviewHostControlEnded = Schema.Struct({
  type: Schema.Literal("controlEnded"),
  sessionId: WindowPreviewSessionId,
  epoch: NonNegativeInt,
  controlLeaseId: Schema.optionalKey(WindowPreviewControlLeaseId),
  reason: WindowPreviewControlEndReason,
});
export type WindowPreviewHostControlEnded = typeof WindowPreviewHostControlEnded.Type;

export const WindowPreviewHostBye = Schema.Struct({
  type: Schema.Literal("bye"),
});
export type WindowPreviewHostBye = typeof WindowPreviewHostBye.Type;

export const WindowPreviewHostEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("renewal"),
    sessionId: WindowPreviewSessionId,
    epoch: NonNegativeInt,
    approved: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("revokeControl"),
    sessionId: WindowPreviewSessionId,
    epoch: NonNegativeInt,
  }),

  WindowPreviewHostHello,
  WindowPreviewHostDecision,
  WindowPreviewHostStateUpdate,
  WindowPreviewHostSignal,
  WindowPreviewHostControl,
  WindowPreviewHostControlEnded,
  WindowPreviewHostEnded,
  WindowPreviewHostBye,
]);
export type WindowPreviewHostEvent = typeof WindowPreviewHostEvent.Type;

export const WindowPreviewHostRequestCommand = Schema.Struct({
  resumable: Schema.optionalKey(Schema.Boolean),
  ice: Schema.optionalKey(WindowPreviewIce),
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
    canControl: Schema.optionalKey(Schema.Boolean),
    canLaunch: Schema.optionalKey(Schema.Boolean),
    confirmLaunch: Schema.optionalKey(Schema.Boolean),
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
    type: Schema.Literal("viewerStatus"),
    sessionId: WindowPreviewSessionId,
    epoch: NonNegativeInt,
    route: Schema.String,
    expires: NonNegativeInt,
  }),
  Schema.Struct({
    type: Schema.Literal("resetMedia"),
    sessionId: WindowPreviewSessionId,
    epoch: NonNegativeInt,
    ice: Schema.optionalKey(WindowPreviewIce),
  }),
  Schema.Struct({
    type: Schema.Literal("renewView"),
    sessionId: WindowPreviewSessionId,
    epoch: NonNegativeInt,
  }),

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
    signal: WindowPreviewTransportSignal,
  }),
  Schema.Struct({
    type: Schema.Literal("stop"),
    sessionId: WindowPreviewSessionId,
    reason: WindowPreviewReason,
  }),
  Schema.Struct({
    type: Schema.Literal("requestControl"),
    sessionId: WindowPreviewSessionId,
    epoch: NonNegativeInt,
    geometryVersion: NonNegativeInt,
  }),
  Schema.Struct({
    type: Schema.Literal("releaseControl"),
    suspendMedia: Schema.optionalKey(Schema.Boolean),
    sessionId: WindowPreviewSessionId,
    epoch: NonNegativeInt,
    controlLeaseId: Schema.optionalKey(WindowPreviewControlLeaseId),
    reason: WindowPreviewControlEndReason,
  }),
  Schema.Struct({
    type: Schema.Literal("input"),
    input: WindowPreviewInput,
  }),
]);
export type WindowPreviewHostCommand = typeof WindowPreviewHostCommand.Type;
