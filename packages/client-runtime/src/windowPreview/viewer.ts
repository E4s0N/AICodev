import { WINDOW_PREVIEW_MAX_WHEEL_DELTA, type WindowPreviewInput } from "@aicodev/contracts";
import type {
  WindowPreviewCapabilities,
  WindowPreviewErrorReason,
  WindowPreviewGeometry,
  WindowPreviewHostSignalRejectReason,
  WindowPreviewReason,
  WindowPreviewSession,
  WindowPreviewSignalEvent,
  WindowPreviewUnavailableReason,
  WindowPreviewViewerSignal,
} from "@aicodev/contracts";

/** Coarse permission state for the read-only window preview viewer. */
export type WindowPreviewPermission = "granted" | "denied" | "unknown";

/** Error codes the packaged viewer WebView reports for one media mount. */
export type WindowPreviewMediaErrorCode =
  | "unsupported"
  | "offer_failed"
  | "media_failed"
  | "connection_failed";

export type WindowPreviewConnectionFailure = "unavailable" | "dropped";

/**
 * User-facing failure categories. `copy` keys are resolved by the surface that owns text, so this
 * module stays free of translated strings and can be tested without an i18n provider.
 */
export type WindowPreviewViewerFailure =
  | { readonly kind: "permission" }
  | { readonly kind: "connection"; readonly reason: WindowPreviewConnectionFailure }
  | { readonly kind: "request"; readonly reason: WindowPreviewErrorReason }
  | { readonly kind: "signal"; readonly reason: WindowPreviewErrorReason }
  | { readonly kind: "host_rejected"; readonly reason: WindowPreviewHostSignalRejectReason }
  | { readonly kind: "media"; readonly code: WindowPreviewMediaErrorCode };

export type WindowPreviewCapabilityState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly failure: WindowPreviewViewerFailure }
  | { readonly kind: "loaded"; readonly capabilities: WindowPreviewCapabilities };

export type WindowPreviewGate =
  | { readonly kind: "checking" }
  | { readonly kind: "permission_required" }
  | { readonly kind: "unavailable"; readonly reason: WindowPreviewUnavailableReason }
  | { readonly kind: "failed"; readonly failure: WindowPreviewViewerFailure }
  | { readonly kind: "ready"; readonly capabilities: WindowPreviewCapabilities };

/**
 * Whether the viewer may ask the server for a window. A definitive permission denial wins over
 * capability state; an unresolved permission does not block a request, because the request command
 * checks the grant itself and a server denial maps back to `permission_required`.
 */
export function evaluateWindowPreviewGate(input: {
  readonly permission: WindowPreviewPermission;
  readonly capability: WindowPreviewCapabilityState;
}): WindowPreviewGate {
  if (input.permission === "denied") return { kind: "permission_required" };
  if (input.capability.kind === "loading") return { kind: "checking" };
  if (input.capability.kind === "failed") {
    return input.capability.failure.kind === "permission"
      ? { kind: "permission_required" }
      : { kind: "failed", failure: input.capability.failure };
  }
  const capabilities = input.capability.capabilities;
  if (!capabilities.available) {
    return { kind: "unavailable", reason: capabilities.reason ?? "host_unavailable" };
  }
  if (!capabilities.modes.includes("view")) {
    return { kind: "unavailable", reason: "protocol_unsupported" };
  }
  return { kind: "ready", capabilities };
}

/** Stable semantic copy keys; `window-preview-copy.ts` owns the English text and translations. */
export type WindowPreviewMessageKey =
  | "permission_required"
  | "host_unavailable"
  | "protocol_unsupported"
  | "protocol_error"
  | "busy"
  | "already_active"
  | "target_unavailable"
  | "request_failed"
  | "session_unavailable"
  | "negotiation_failed"
  | "connection_unavailable"
  | "connection_dropped"
  | "media_unsupported"
  | "media_failed"
  | "internal_error"
  | "host_denied"
  | "host_stopped"
  | "viewer_stopped"
  | "viewer_disconnected"
  | "approval_timeout"
  | "view_timeout"
  | "window_hidden"
  | "window_closed"
  | "target_changed"
  | "session_locked"
  | "recompiling"
  | "paused_by_host"
  | "no_preview_surface"
  | "control_unavailable"
  | "control_denied"
  | "control_timeout"
  | "control_expired"
  | "control_failed";

const UNAVAILABLE_REASON_KEYS: Record<WindowPreviewUnavailableReason, WindowPreviewMessageKey> = {
  host_unavailable: "host_unavailable",
  protocol_unsupported: "protocol_unsupported",
  protocol_error: "protocol_error",
};

const WINDOW_PREVIEW_REASON_KEYS: Record<WindowPreviewReason, WindowPreviewMessageKey> = {
  host_unavailable: "host_unavailable",
  host_denied: "host_denied",
  host_stopped: "host_stopped",
  viewer_stopped: "viewer_stopped",
  viewer_disconnected: "viewer_disconnected",
  approval_timeout: "approval_timeout",
  view_timeout: "view_timeout",
  window_hidden: "window_hidden",
  window_closed: "window_closed",
  target_changed: "target_changed",
  session_locked: "session_locked",
  recompiling: "recompiling",
  paused_by_host: "paused_by_host",
  no_preview_surface: "no_preview_surface",
  protocol_unsupported: "protocol_unsupported",
  protocol_error: "protocol_error",
  internal_error: "internal_error",
};

const WINDOW_PREVIEW_ERROR_REASON_KEYS: Record<WindowPreviewErrorReason, WindowPreviewMessageKey> =
  {
    project_not_found: "target_unavailable",
    thread_not_found: "target_unavailable",
    thread_not_in_project: "target_unavailable",
    host_unavailable: "host_unavailable",
    protocol_unsupported: "protocol_unsupported",
    protocol_error: "protocol_error",
    unsupported_mode: "protocol_unsupported",
    busy: "busy",
    already_active: "already_active",
    request_conflict: "request_failed",
    session_not_found: "session_unavailable",
    invalid_state: "request_failed",
    stale_epoch: "negotiation_failed",
    stale_signal: "negotiation_failed",
    invalid_signal: "negotiation_failed",
    signal_too_large: "negotiation_failed",
    signal_limit_exceeded: "negotiation_failed",
    control_not_allowed: "control_unavailable",
    control_denied: "control_denied",
    control_timeout: "control_timeout",
    control_lease_expired: "control_expired",
    stale_control_lease: "control_expired",
    stale_geometry: "control_expired",
    stale_input: "control_failed",
    input_rejected: "control_failed",
    internal_error: "internal_error",
  };

const WINDOW_PREVIEW_SIGNAL_ERROR_KEYS: Record<WindowPreviewErrorReason, WindowPreviewMessageKey> =
  {
    ...WINDOW_PREVIEW_ERROR_REASON_KEYS,
    invalid_state: "session_unavailable",
    session_not_found: "session_unavailable",
  };

export function windowPreviewReasonCopyKey(reason: WindowPreviewReason): WindowPreviewMessageKey {
  return WINDOW_PREVIEW_REASON_KEYS[reason];
}

export function windowPreviewErrorCopyKey(
  reason: WindowPreviewErrorReason,
): WindowPreviewMessageKey {
  return WINDOW_PREVIEW_ERROR_REASON_KEYS[reason];
}

export function windowPreviewHostRejectCopyKey(
  reason: WindowPreviewHostSignalRejectReason,
): WindowPreviewMessageKey {
  return reason === "internal_error" ? "internal_error" : "negotiation_failed";
}

export function windowPreviewMediaErrorCopyKey(
  code: WindowPreviewMediaErrorCode,
): WindowPreviewMessageKey {
  return code === "unsupported" ? "media_unsupported" : "media_failed";
}

export function windowPreviewFailureCopyKey(
  failure: WindowPreviewViewerFailure,
): WindowPreviewMessageKey {
  switch (failure.kind) {
    case "permission":
      return "permission_required";
    case "connection":
      return failure.reason === "unavailable" ? "connection_unavailable" : "connection_dropped";
    case "request":
      return WINDOW_PREVIEW_ERROR_REASON_KEYS[failure.reason];
    case "signal":
      return WINDOW_PREVIEW_SIGNAL_ERROR_KEYS[failure.reason];
    case "host_rejected":
      return windowPreviewHostRejectCopyKey(failure.reason);
    case "media":
      return windowPreviewMediaErrorCopyKey(failure.code);
  }
}

/**
 * A live viewing state that loses its control lease without the viewer releasing it needs an
 * explicit ending notice so the next step (requesting control again) is obvious. Intentional
 * releases, pauses, endings and session swaps do not produce this notice.
 */
export function windowPreviewControlEndedFailure(input: {
  readonly previous: WindowPreviewViewerState;
  readonly next: WindowPreviewViewerState;
  readonly releasing: boolean;
}): WindowPreviewViewerFailure | null {
  const previousSession = input.previous.session;
  const nextSession = input.next.session;
  if (input.releasing || previousSession?.control === undefined) return null;
  if (
    nextSession === null ||
    nextSession.control !== undefined ||
    nextSession.sessionId !== previousSession.sessionId ||
    nextSession.epoch !== previousSession.epoch
  ) {
    return null;
  }
  if (
    input.next.phase !== "viewing" ||
    nextSession.state !== "viewing" ||
    input.next.stopRequested
  ) {
    return null;
  }
  return { kind: "request", reason: "control_lease_expired" };
}

export function windowPreviewGateCopyKey(gate: WindowPreviewGate): WindowPreviewMessageKey | null {
  switch (gate.kind) {
    case "checking":
    case "ready":
      return null;
    case "permission_required":
      return "permission_required";
    case "unavailable":
      return UNAVAILABLE_REASON_KEYS[gate.reason];
    case "failed":
      return windowPreviewFailureCopyKey(gate.failure);
  }
}

const WINDOW_PREVIEW_ERROR_REASONS: ReadonlySet<string> = new Set<WindowPreviewErrorReason>([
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

const tagOf = (value: unknown): string | undefined => {
  if (typeof value !== "object" || value === null || !("_tag" in value)) return undefined;
  return typeof value._tag === "string" ? value._tag : undefined;
};

/** Maps a server RPC failure to its viewer category without losing the server's reason. */
export function classifyWindowPreviewError(error: unknown): WindowPreviewViewerFailure {
  const tag = tagOf(error);
  if (tag === "EnvironmentAuthorizationError" || tag === "EnvironmentScopeRequiredError") {
    return { kind: "permission" };
  }
  if (tag === "EnvironmentRpcUnavailableError") {
    return { kind: "connection", reason: "unavailable" };
  }
  if (tag === "RpcClientError") {
    return { kind: "connection", reason: "dropped" };
  }
  if (tag === "WindowPreviewError" && typeof error === "object" && error !== null) {
    const reason = "reason" in error ? error.reason : undefined;
    if (typeof reason === "string" && WINDOW_PREVIEW_ERROR_REASONS.has(reason)) {
      return { kind: "request", reason: reason as WindowPreviewErrorReason };
    }
  }
  return { kind: "request", reason: "internal_error" };
}

export function classifyWindowPreviewSignalError(error: unknown): WindowPreviewViewerFailure {
  const failure = classifyWindowPreviewError(error);
  return failure.kind === "request" ? { kind: "signal", reason: failure.reason } : failure;
}

export const WINDOW_PREVIEW_RECOMPILING_RECOVERY_WINDOW_MS = 120_000;

/** Connection loss and unknown request outcomes can be retried within a bounded recompile recovery. */
export function isWindowPreviewTransientRecoveryFailure(
  failure: WindowPreviewViewerFailure | null,
): boolean {
  if (failure === null) return false;
  if (failure.kind === "connection") return true;
  return failure.kind === "request" && failure.reason === "internal_error";
}

export type WindowPreviewViewerPhase =
  | "idle"
  | "requesting"
  | "waiting_for_approval"
  | "connecting"
  | "viewing"
  | "paused"
  | "ended"
  | "failed";

export interface WindowPreviewSignalingState {
  readonly epoch: number;
  readonly nextViewerSeq: number;
  readonly lastHostSeq: number;
  readonly answerReceived: boolean;
}

export interface WindowPreviewEndedState {
  readonly reason: WindowPreviewReason;
  readonly atMs: number;
  readonly locallyRequested: boolean;
}

export interface WindowPreviewViewerState {
  readonly phase: WindowPreviewViewerPhase;
  /** Increments for every request attempt; the WebView is keyed by it along with the epoch. */
  readonly attempt: number;
  readonly requestId: string | null;
  readonly session: WindowPreviewSession | null;
  readonly failure: WindowPreviewViewerFailure | null;
  readonly ended: WindowPreviewEndedState | null;
  readonly signaling: WindowPreviewSignalingState;
  readonly firstFrameAtMs: number | null;
  readonly lastFrameAtMs: number | null;
  /** A stop of the current session has been requested and may need to reach the server. */
  readonly stopRequested: boolean;
}

const EMPTY_SIGNALING: WindowPreviewSignalingState = {
  epoch: 0,
  nextViewerSeq: 0,
  lastHostSeq: -1,
  answerReceived: false,
};

export function initialWindowPreviewViewerState(): WindowPreviewViewerState {
  return {
    phase: "idle",
    attempt: 0,
    requestId: null,
    session: null,
    failure: null,
    ended: null,
    signaling: EMPTY_SIGNALING,
    firstFrameAtMs: null,
    lastFrameAtMs: null,
    stopRequested: false,
  };
}

function signalingForEpoch(
  previous: WindowPreviewSignalingState,
  epoch: number,
): WindowPreviewSignalingState {
  return previous.epoch === epoch
    ? previous
    : { epoch, nextViewerSeq: 0, lastHostSeq: -1, answerReceived: false };
}

function activePhase(phase: WindowPreviewViewerPhase): boolean {
  return phase === "connecting" || phase === "viewing" || phase === "paused";
}

function activeSession(session: WindowPreviewSession | null): session is WindowPreviewSession {
  return (
    session !== null &&
    (session.state === "connecting" || session.state === "viewing" || session.state === "paused")
  );
}

function failState(
  state: WindowPreviewViewerState,
  failure: WindowPreviewViewerFailure,
  nowMs: number,
): WindowPreviewViewerState {
  if (state.phase === "ended" || state.phase === "failed") return state;
  const lastFrameAtMs =
    state.phase === "viewing" && state.firstFrameAtMs !== null ? nowMs : state.lastFrameAtMs;
  return {
    ...state,
    phase: "failed",
    failure,
    ended: null,
    lastFrameAtMs,
    stopRequested:
      state.stopRequested || (state.session !== null && state.session.state !== "ended"),
  };
}

function applySessionSnapshot(
  state: WindowPreviewViewerState,
  session: WindowPreviewSession,
  nowMs: number,
): WindowPreviewViewerState {
  const epochChanged = state.session === null || state.session.epoch !== session.epoch;
  const signaling = signalingForEpoch(state.signaling, session.epoch);
  const firstFrameAtMs = epochChanged ? null : state.firstFrameAtMs;
  let lastFrameAtMs = epochChanged ? null : state.lastFrameAtMs;
  const wasViewing = state.phase === "viewing";

  switch (session.state) {
    case "waiting_for_approval":
      return {
        ...state,
        phase: "waiting_for_approval",
        session,
        failure: null,
        ended: null,
        signaling,
        firstFrameAtMs,
        lastFrameAtMs,
      };
    case "connecting":
      return {
        ...state,
        phase: "connecting",
        session,
        failure: null,
        ended: null,
        signaling,
        firstFrameAtMs,
        lastFrameAtMs,
      };
    case "viewing":
      if (state.phase === "paused" && firstFrameAtMs !== null) lastFrameAtMs = nowMs;
      return {
        ...state,
        phase: "viewing",
        session,
        failure: null,
        ended: null,
        signaling,
        firstFrameAtMs,
        lastFrameAtMs,
      };
    case "paused":
      if (wasViewing && firstFrameAtMs !== null) lastFrameAtMs = nowMs;
      return {
        ...state,
        phase: "paused",
        session,
        failure: null,
        ended: null,
        signaling,
        firstFrameAtMs,
        lastFrameAtMs,
      };
    case "ended": {
      const locallyRequested = state.ended?.locallyRequested === true;
      if (wasViewing && firstFrameAtMs !== null && !locallyRequested) lastFrameAtMs = nowMs;
      return {
        ...state,
        phase: "ended",
        session,
        failure: null,
        ended: locallyRequested
          ? state.ended
          : { reason: session.reason ?? "internal_error", atMs: nowMs, locallyRequested: false },
        signaling,
        firstFrameAtMs,
        lastFrameAtMs,
      };
    }
  }
}

/** Applies a state update from the session stream, dropping stale or terminal revisions. */
function applySessionStateEvent(
  state: WindowPreviewViewerState,
  session: WindowPreviewSession,
  nowMs: number,
): WindowPreviewViewerState {
  if (state.session === null || state.session.sessionId !== session.sessionId) return state;
  if (state.phase === "ended" || state.phase === "failed") return state;
  if (session.revision <= state.session.revision) return state;
  return applySessionSnapshot(state, session, nowMs);
}

export interface HostSignalOutcome {
  readonly accepted: boolean;
  readonly state: WindowPreviewViewerState;
}

/**
 * Accepts a host answer/ICE/reject only for the current session epoch and a strictly increasing
 * sequence number. Anything older is ignored so a lagging epoch can never write into a new one.
 */
export function acceptHostSignal(
  state: WindowPreviewViewerState,
  event: WindowPreviewSignalEvent,
  nowMs: number,
): HostSignalOutcome {
  const session = state.session;
  if (session === null || event.sessionId !== session.sessionId) {
    return { accepted: false, state };
  }
  if (!activePhase(state.phase) || session.epoch === 0 || event.epoch !== session.epoch) {
    return { accepted: false, state };
  }
  const signaling =
    state.signaling.epoch === event.epoch
      ? state.signaling
      : signalingForEpoch(state.signaling, event.epoch);
  if (event.seq <= signaling.lastHostSeq) return { accepted: false, state };

  const nextSignaling: WindowPreviewSignalingState = {
    ...signaling,
    lastHostSeq: event.seq,
    answerReceived: signaling.answerReceived || event.signal.type === "answer",
  };
  if (event.signal.type !== "reject") {
    return { accepted: true, state: { ...state, signaling: nextSignaling } };
  }
  const lastFrameAtMs =
    state.phase === "viewing" && state.firstFrameAtMs !== null ? nowMs : state.lastFrameAtMs;
  return {
    accepted: true,
    state: {
      ...state,
      phase: "failed",
      failure: { kind: "host_rejected", reason: event.signal.reason },
      ended: null,
      signaling: nextSignaling,
      lastFrameAtMs,
      stopRequested: state.stopRequested || session.state !== "ended",
    },
  };
}

export interface PreparedViewerSignal {
  readonly state: WindowPreviewViewerState;
  readonly input: {
    readonly sessionId: WindowPreviewSession["sessionId"];
    readonly epoch: number;
    readonly seq: number;
    readonly signal: WindowPreviewViewerSignal;
  };
}

export interface WindowPreviewMediaSource {
  readonly epoch: number;
  readonly attempt: number;
}

/**
 * Assigns the next viewer sequence number for the current approved epoch. The first offer in each
 * epoch is seq 0; a new epoch or retry starts over. Returns null before approval or after the
 * session stops accepting signals, or when a stale WebView mount reports a signal.
 */
export function prepareViewerSignal(
  state: WindowPreviewViewerState,
  signal: WindowPreviewViewerSignal,
  source: WindowPreviewMediaSource,
): PreparedViewerSignal | null {
  const session = state.session;
  if (session === null || !activeSession(session) || !activePhase(state.phase)) return null;
  if (session.epoch === 0) return null;
  if (session.epoch !== source.epoch || state.attempt !== source.attempt) return null;
  if (signal.type === "offer" && signal.sdp.trim().length === 0) return null;
  if (signal.type === "ice" && signal.candidate.trim().length === 0) return null;

  const signaling =
    state.signaling.epoch === session.epoch
      ? state.signaling
      : signalingForEpoch(state.signaling, session.epoch);
  const seq = signaling.nextViewerSeq;
  return {
    state: {
      ...state,
      signaling: { ...signaling, nextViewerSeq: seq + 1 },
    },
    input: { sessionId: session.sessionId, epoch: session.epoch, seq, signal },
  };
}

export interface WindowPreviewMediaPlan {
  readonly key: string;
  readonly sessionId: WindowPreviewSession["sessionId"];
  readonly epoch: number;
  readonly attempt: number;
  readonly paused: boolean;
}

/**
 * The WebView mounts only once approval produced an epoch, and stays mounted while paused so the
 * peer connection can resume without renegotiating. Terminal states unmount it.
 */
export function windowPreviewMediaPlan(
  state: WindowPreviewViewerState,
): WindowPreviewMediaPlan | null {
  const session = state.session;
  if (session === null || session.epoch === 0 || !activeSession(session)) return null;
  if (!activePhase(state.phase)) return null;
  return {
    key: `${session.sessionId}:${session.epoch}:${state.attempt}`,
    sessionId: session.sessionId,
    epoch: session.epoch,
    attempt: state.attempt,
    paused: state.phase === "paused",
  };
}

/** Whether the video is painted from live frames rather than a connecting or stale surface. */
export function windowPreviewIsLive(state: WindowPreviewViewerState): boolean {
  return (
    state.firstFrameAtMs !== null && (state.phase === "viewing" || state.phase === "connecting")
  );
}

export function windowPreviewShouldStopSession(state: WindowPreviewViewerState): boolean {
  return state.stopRequested && state.session !== null && state.session.state !== "ended";
}

/** Whether leaving the screen or losing the gate should end the current attempt. */
export function windowPreviewHasActiveWork(state: WindowPreviewViewerState): boolean {
  return (
    state.phase === "requesting" ||
    state.phase === "waiting_for_approval" ||
    state.phase === "connecting" ||
    state.phase === "viewing" ||
    state.phase === "paused" ||
    windowPreviewShouldStopSession(state)
  );
}

export function windowPreviewSourceLabel(state: WindowPreviewViewerState): string | null {
  return state.session?.source?.label ?? null;
}

export function windowPreviewGeometry(
  state: WindowPreviewViewerState,
): WindowPreviewGeometry | null {
  return state.session?.geometry ?? null;
}

export type WindowPreviewViewerAction =
  | { readonly type: "request/start"; readonly requestId: string }
  | { readonly type: "request/success"; readonly session: WindowPreviewSession }
  | { readonly type: "session/state"; readonly session: WindowPreviewSession }
  | { readonly type: "host/signal"; readonly event: WindowPreviewSignalEvent }
  | {
      readonly type: "media/first-frame";
      readonly source: WindowPreviewMediaSource;
    }
  | {
      readonly type: "media/error";
      readonly source: WindowPreviewMediaSource;
      readonly code: WindowPreviewMediaErrorCode;
    }
  | { readonly type: "failure"; readonly failure: WindowPreviewViewerFailure }
  | { readonly type: "stop" };

export function reduceWindowPreviewViewer(
  state: WindowPreviewViewerState,
  action: WindowPreviewViewerAction,
  nowMs: number,
): WindowPreviewViewerState {
  switch (action.type) {
    case "request/start":
      // A managed rebuild ends as "recompiling" and the mobile viewer retries automatically. Keep
      // the old frame metadata so the "App restarting" card stays stable while that retry is in
      // flight instead of flashing the generic starting card. Every other retry clears it.
      if (
        state.phase === "ended" &&
        state.ended?.reason === "recompiling" &&
        !state.ended.locallyRequested
      ) {
        return {
          ...initialWindowPreviewViewerState(),
          phase: "requesting",
          attempt: state.attempt + 1,
          requestId: action.requestId,
          session: state.session,
          ended: state.ended,
          firstFrameAtMs: state.firstFrameAtMs,
          lastFrameAtMs: state.lastFrameAtMs,
        };
      }
      return {
        ...initialWindowPreviewViewerState(),
        phase: "requesting",
        attempt: state.attempt + 1,
        requestId: action.requestId,
      };
    case "request/success": {
      if (state.stopRequested || state.requestId === null) return state;
      const applied = applySessionSnapshot(state, action.session, nowMs);
      // A fresh WebView cannot negotiate inside an epoch another viewer already approved; offer a
      // clean re-apply (which stops this session first) instead of displaying a frozen frame.
      if (action.session.state === "viewing" || action.session.state === "paused") {
        return {
          ...applied,
          phase: "failed",
          failure: { kind: "request", reason: "already_active" },
          ended: null,
          stopRequested: false,
        };
      }
      return applied;
    }
    case "session/state":
      return applySessionStateEvent(state, action.session, nowMs);
    case "host/signal":
      return acceptHostSignal(state, action.event, nowMs).state;
    case "media/first-frame": {
      const session = state.session;
      if (session === null || session.epoch === 0) return state;
      if (session.epoch !== action.source.epoch || state.attempt !== action.source.attempt) {
        return state;
      }
      if (state.phase !== "connecting" && state.phase !== "viewing") return state;
      return {
        ...state,
        firstFrameAtMs: state.firstFrameAtMs ?? nowMs,
        lastFrameAtMs: nowMs,
      };
    }
    case "media/error": {
      const session = state.session;
      if (session === null || session.epoch === 0 || !activePhase(state.phase)) return state;
      if (session.epoch !== action.source.epoch || state.attempt !== action.source.attempt) {
        return state;
      }
      return failState(state, { kind: "media", code: action.code }, nowMs);
    }
    case "failure":
      return failState(state, action.failure, nowMs);
    case "stop": {
      if (state.phase === "ended" || state.phase === "failed") {
        return { ...state, stopRequested: true };
      }
      const lastFrameAtMs =
        state.phase === "viewing" && state.firstFrameAtMs !== null ? nowMs : state.lastFrameAtMs;
      return {
        ...state,
        phase: "ended",
        failure: null,
        ended: { reason: "viewer_stopped", atMs: nowMs, locallyRequested: true },
        lastFrameAtMs,
        stopRequested: true,
      };
    }
  }
}

/** Maps a session ended snapshot to the copy key the ended state should show. */
export function windowPreviewEndedCopyKey(
  state: WindowPreviewViewerState,
): WindowPreviewMessageKey {
  const reason = state.ended?.reason ?? state.session?.reason ?? "internal_error";
  return WINDOW_PREVIEW_REASON_KEYS[reason];
}

export function queuePreviewInput(queue: WindowPreviewInput[], input: WindowPreviewInput) {
  const last = queue.length > 1 ? queue.at(-1) : undefined;
  if (
    last &&
    last.controlLeaseId === input.controlLeaseId &&
    last.sessionId === input.sessionId &&
    last.geometryVersion === input.geometryVersion &&
    last.epoch === input.epoch
  ) {
    const a = last.event,
      b = input.event;
    if (
      (a.kind === "wheel" || a.kind === "pointer.move") &&
      (b.kind === "wheel" || b.kind === "pointer.move") &&
      a.shiftKey === b.shiftKey &&
      a.ctrlKey === b.ctrlKey
    ) {
      if (a.kind === "pointer.move" && b.kind === "pointer.move") {
        queue[queue.length - 1] = input;
        return true;
      }
      if (
        a.kind === "wheel" &&
        b.kind === "wheel" &&
        a.x === b.x &&
        a.y === b.y &&
        a.deltaY * b.deltaY > 0 &&
        Math.abs(a.deltaY + b.deltaY) <= WINDOW_PREVIEW_MAX_WHEEL_DELTA
      ) {
        queue[queue.length - 1] = { ...input, event: { ...b, deltaY: a.deltaY + b.deltaY } };
        return true;
      }
    }
  }
  if (queue.length >= 64) return false;
  queue.push(input);
  return true;
}
