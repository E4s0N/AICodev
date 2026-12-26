import {
  AuthSessionId,
  ProjectId,
  ThreadId,
  WINDOW_PREVIEW_APPROVAL_TIMEOUT_MS,
  WINDOW_PREVIEW_CONTROL_LEASE_MS,
  WINDOW_PREVIEW_CONTROL_REQUEST_TIMEOUT_MS,
  WINDOW_PREVIEW_MAX_ICE_BYTES,
  WINDOW_PREVIEW_MAX_ICE_CANDIDATES_PER_EPOCH,
  WINDOW_PREVIEW_MAX_RETAINED_ENDED_SESSIONS,
  WINDOW_PREVIEW_MAX_SDP_BYTES,
  WINDOW_PREVIEW_MAX_SDP_SIGNALS_PER_EPOCH,
  WINDOW_PREVIEW_PROTOCOL_VERSION,
  WINDOW_PREVIEW_VIEW_TIMEOUT_MS,
  type WindowPreviewCapabilities,
  type WindowPreviewCapabilitiesInput,
  type WindowPreviewControlEndReason,
  type WindowPreviewControlLease,
  WindowPreviewControlLeaseId,
  WindowPreviewError,
  type WindowPreviewErrorReason,
  type WindowPreviewHostCommand,
  type WindowPreviewHostEvent,
  type WindowPreviewInput,
  type WindowPreviewInputResult,
  type WindowPreviewMode,
  type WindowPreviewReason,
  type WindowPreviewRequestId,
  type WindowPreviewRequestControlInput,
  type WindowPreviewRequestInput,
  type WindowPreviewReleaseControlInput,
  type WindowPreviewReleaseControlResult,
  type WindowPreviewSession,
  WindowPreviewSessionId,
  type WindowPreviewSignalInput,
  type WindowPreviewSignalResult,
  type WindowPreviewState,
  type WindowPreviewStopResult,
  type WindowPreviewStreamEvent,
  type WindowPreviewSubscribeInput,
  type WindowPreviewUnavailableReason,
  type WindowPreviewViewerSignal,
} from "@aicodev/contracts";
import { makePreviewIce } from "./WindowPreviewIce.ts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as WindowPreviewDevelopment from "./WindowPreviewDevelopment.ts";
import * as WindowPreviewHostChannel from "./WindowPreviewHostChannel.ts";
import * as WindowPreviewTargets from "./WindowPreviewTargets.ts";

/** At most one viewable window per environment; ended sessions are kept briefly for late reads. */
const MAX_ENDED_SESSIONS = WINDOW_PREVIEW_MAX_RETAINED_ENDED_SESSIONS;
const MAX_VIEWER_LABEL_LENGTH = 120;
const PAUSE_REASONS = new Set<WindowPreviewReason>([
  "window_hidden",
  "window_closed",
  "target_changed",
  "session_locked",
  "recompiling",
  "paused_by_host",
]);

interface HostAttachment {
  readonly resumable: boolean;
  readonly instanceId: string;
  readonly platform: string;
  readonly modes: ReadonlyArray<WindowPreviewMode>;
}

interface SessionRecord {
  desktopPolicy: WindowPreviewSession["desktopPolicy"];
  ice: WindowPreviewSession["ice"];
  readonly resumable: boolean;
  serverTime: number;
  route?: string;
  frameAt?: number;
  disconnected?: boolean;
  recoveryStartedAtMillis?: number;
  renewal?: WindowPreviewSession["renewal"];
  recoveringUntil?: number;
  recoveryRestarts?: number;
  lastRestart?: { epoch: number; seq: number; policy: string | undefined };

  development?: {
    readonly retry: Queue.Queue<void>;
    readonly run: Effect.Effect<void>;
    fiber?: Fiber.Fiber<void>;
  };
  readonly sessionId: WindowPreviewSessionId;
  readonly viewerSessionId: AuthSessionId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | undefined;
  readonly mode: WindowPreviewMode;
  readonly requestId: WindowPreviewRequestId | undefined;
  readonly hostInstanceId: string;
  readonly subscribers: Set<Queue.Queue<WindowPreviewStreamEvent>>;
  state: WindowPreviewState;
  epoch: number;
  revision: number;
  reason: WindowPreviewReason | undefined;
  expiresAt: DateTime.Utc;
  expiresAtMillis: number;
  source: { readonly label: string } | undefined;
  geometry:
    | { readonly version: number; readonly widthPx: number; readonly heightPx: number }
    | undefined;
  targetId: string | undefined;
  controlAllowed: boolean;
  control: ControlLeaseRecord | undefined;
  controlPending: PendingControlRequest | undefined;
  lastControlSeq: number;
  lastViewerSeq: number;
  lastHostSeq: number;
  viewerSdpSignals: number;
  viewerIceCandidates: number;
  hostSdpSignals: number;
  hostIceCandidates: number;
  endedAtMillis: number | undefined;
}

interface ControlLeaseRecord {
  readonly controlLeaseId: WindowPreviewControlLeaseId;
  readonly expiresAt: DateTime.Utc;
  readonly expiresAtMillis: number;
  readonly geometryVersion: number;
}

interface PendingControlRequest {
  readonly epoch: number;
  readonly deferred: Deferred.Deferred<WindowPreviewControlLease, WindowPreviewError>;
}

interface ServiceState {
  readonly host: HostAttachment | null;
  readonly hostUnavailableReason: WindowPreviewUnavailableReason;
  readonly sessions: Map<WindowPreviewSessionId, SessionRecord>;
  readonly activeSessionId: WindowPreviewSessionId | null;
}

export interface WindowPreviewRequestOptions {
  readonly confirmLaunch?: boolean;
  readonly canLaunch?: boolean;
  readonly canControl?: boolean;
  readonly viewerLabel?: string;
}

export class WindowPreviewService extends Context.Service<
  WindowPreviewService,
  {
    readonly capabilities: (
      input: WindowPreviewCapabilitiesInput,
    ) => Effect.Effect<WindowPreviewCapabilities, WindowPreviewError>;
    readonly request: (
      viewerSessionId: AuthSessionId,
      input: WindowPreviewRequestInput,
      options?: WindowPreviewRequestOptions,
    ) => Effect.Effect<WindowPreviewSession, WindowPreviewError>;
    readonly subscribe: (
      viewerSessionId: AuthSessionId,
      input: WindowPreviewSubscribeInput,
    ) => Effect.Effect<Stream.Stream<WindowPreviewStreamEvent>, WindowPreviewError>;
    readonly signal: (
      viewerSessionId: AuthSessionId,
      input: WindowPreviewSignalInput,
    ) => Effect.Effect<WindowPreviewSignalResult, WindowPreviewError>;
    readonly requestControl: (
      viewerSessionId: AuthSessionId,
      input: WindowPreviewRequestControlInput,
    ) => Effect.Effect<WindowPreviewControlLease, WindowPreviewError>;
    readonly input: (
      viewerSessionId: AuthSessionId,
      input: WindowPreviewInput,
    ) => Effect.Effect<WindowPreviewInputResult, WindowPreviewError>;
    readonly releaseControl: (
      viewerSessionId: AuthSessionId,
      input: WindowPreviewReleaseControlInput,
    ) => Effect.Effect<WindowPreviewReleaseControlResult, WindowPreviewError>;
    readonly stop: (
      viewerSessionId: AuthSessionId,
      input: { readonly sessionId: WindowPreviewSessionId; readonly keepDevelopment?: boolean },
    ) => Effect.Effect<WindowPreviewStopResult, WindowPreviewError>;
    /** Best-effort cleanup when a viewer socket closes or its session is revoked. */
    readonly disconnectViewer: (viewerSessionId: AuthSessionId) => Effect.Effect<void>;
    /** Ends every active preview owned by a revoked session without a recovery grace period. */
    readonly revokeViewer: (viewerSessionId: AuthSessionId) => Effect.Effect<void>;
  }
>()("@aicodev/cli/windowPreview/WindowPreviewService") {}

const fail = (reason: WindowPreviewErrorReason, sessionId?: WindowPreviewSessionId) =>
  Effect.fail(
    new WindowPreviewError({
      reason,
      ...(sessionId === undefined ? {} : { sessionId }),
    }),
  );

const byteLength = (value: string) => new TextEncoder().encode(value).byteLength;

const normalizeViewerLabel = (label: string | undefined): string | undefined => {
  const trimmed = label?.trim();
  if (trimmed === undefined || trimmed.length === 0) return undefined;
  return trimmed.slice(0, MAX_VIEWER_LABEL_LENGTH).trimEnd();
};

const snapshotOf = (session: SessionRecord): WindowPreviewSession => ({
  version: WINDOW_PREVIEW_PROTOCOL_VERSION,
  sessionId: session.sessionId,
  projectId: session.projectId,
  ...(session.threadId === undefined ? {} : { threadId: session.threadId }),
  ...(session.ice && session.state !== "waiting_for_approval" && session.state !== "ended"
    ? { ice: session.ice }
    : {}),
  ...(session.resumable
    ? {
        resumable: true,
        ...(session.desktopPolicy ? { desktopPolicy: session.desktopPolicy } : {}),
        serverTime: session.serverTime,
        ...(session.development?.fiber ? { launched: true } : {}),
        ...(session.renewal ? { renewal: session.renewal } : {}),
        ...(session.disconnected ? { disconnected: true } : {}),
        ...(!session.disconnected || session.recoveringUntil === undefined
          ? {}
          : { recoveryDeadline: session.recoveringUntil }),
      }
    : {}),
  mode: session.mode,
  state: session.state,
  epoch: session.epoch,
  revision: session.revision,
  ...(session.reason === undefined ? {} : { reason: session.reason }),
  expiresAt: session.expiresAt,
  ...(session.source === undefined ? {} : { source: session.source }),
  ...(session.geometry === undefined ? {} : { geometry: session.geometry }),
  controlAllowed: session.controlAllowed,
  ...(session.control === undefined
    ? {}
    : {
        control: {
          controlLeaseId: session.control.controlLeaseId,
          expiresAt: session.control.expiresAt,
          geometryVersion: session.control.geometryVersion,
        },
      }),
});

const stateEvent = (session: SessionRecord): WindowPreviewStreamEvent => ({
  version: WINDOW_PREVIEW_PROTOCOL_VERSION,
  type: "state",
  session: snapshotOf(session),
});

const isSessionEndedEvent = (event: WindowPreviewStreamEvent): boolean =>
  event.type === "state" && event.session.state === "ended";

const targetError = (
  resolution: Exclude<WindowPreviewTargets.WindowPreviewTargetResolution, { _tag: "found" }>,
) => fail(resolution._tag);

const pendingControlErrorReason = (
  reason: WindowPreviewControlEndReason,
): WindowPreviewErrorReason => {
  switch (reason) {
    case "control_denied":
      return "control_denied";
    case "control_timeout":
      return "control_timeout";
    case "control_expired":
      return "control_lease_expired";
    default:
      return "control_not_allowed";
  }
};

const rejectPendingControlLocked = (
  session: SessionRecord,
  reason: WindowPreviewErrorReason,
): Effect.Effect<void> => {
  const pending = session.controlPending;
  if (pending === undefined) return Effect.void;
  session.controlPending = undefined;
  return Deferred.fail(
    pending.deferred,
    new WindowPreviewError({ reason, sessionId: session.sessionId }),
  ).pipe(Effect.asVoid);
};

const make = Effect.gen(function* () {
  const issueIce = yield* makePreviewIce;
  const channel = yield* WindowPreviewHostChannel.WindowPreviewHostChannel;
  const development = yield* WindowPreviewDevelopment.WindowPreviewDevelopment;
  const targets = yield* WindowPreviewTargets.WindowPreviewTargets;
  const random = yield* SecureRandom.SecureRandom;
  const mutex = yield* Semaphore.make(1);
  const scope = yield* Effect.scope;
  const stateRef = yield* Ref.make<ServiceState>({
    host: null,
    hostUnavailableReason: "host_unavailable",
    sessions: new Map(),
    activeSessionId: null,
  });

  const resolveTargets = (projectId: ProjectId, threadId?: ThreadId, identityOnly = false) =>
    targets
      .resolve({ projectId, identityOnly, ...(threadId === undefined ? {} : { threadId }) })
      .pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Window preview target lookup failed", { errorTag: cause._tag }),
        ),
        Effect.mapError(() => new WindowPreviewError({ reason: "internal_error" })),
      );

  const publishLocked = Effect.fn("WindowPreviewService.publish")(function* (
    session: SessionRecord,
    event: WindowPreviewStreamEvent,
  ) {
    if (event.type === "state" && session.resumable) {
      session.serverTime = DateTime.toEpochMillis(yield* DateTime.now);
      event = stateEvent(session);
    }
    yield* Effect.forEach(
      [...session.subscribers],
      (queue) => Queue.offer(queue, event).pipe(Effect.asVoid),
      { discard: true },
    );
  });

  const pruneEndedLocked = Effect.fn("WindowPreviewService.pruneEnded")(function* (
    preserveSessionId: WindowPreviewSessionId,
  ) {
    const state = yield* Ref.get(stateRef);
    const ended = [...state.sessions.values()].filter((session) => session.state === "ended");
    let excess = ended.length - MAX_ENDED_SESSIONS;
    if (excess <= 0) return;
    const removable = ended
      .filter((session) => session.sessionId !== preserveSessionId)
      .sort((left, right) => (left.endedAtMillis ?? 0) - (right.endedAtMillis ?? 0));
    for (const session of removable) {
      if (excess <= 0) break;
      state.sessions.delete(session.sessionId);
      excess -= 1;
    }
  });

  const endSessionLocked = Effect.fn("WindowPreviewService.endSession")(function* (
    session: SessionRecord,
    reason: WindowPreviewReason,
    notifyHost: boolean,
  ) {
    if (session.state === "ended") return undefined;
    yield* rejectPendingControlLocked(session, "invalid_state");
    session.control = undefined;
    session.controlAllowed = false;
    const previousState = session.state;
    const now = yield* DateTime.now;
    session.state = "ended";
    if (session.development?.fiber) {
      yield* Fiber.interrupt(session.development.fiber).pipe(Effect.forkIn(scope));
    }
    delete session.development;
    session.reason = reason;
    session.revision += 1;
    session.endedAtMillis = DateTime.toEpochMillis(now);
    const state = yield* Ref.get(stateRef);
    if (state.activeSessionId === session.sessionId) {
      yield* Ref.update(stateRef, (current) => ({ ...current, activeSessionId: null }));
    }
    yield* publishLocked(session, stateEvent(session));
    yield* pruneEndedLocked(session.sessionId);
    if (!notifyHost) return undefined;
    return previousState === "waiting_for_approval"
      ? ({ type: "cancelRequest", sessionId: session.sessionId, reason } as const)
      : ({ type: "stop", sessionId: session.sessionId, reason } as const);
  });

  const hostLostLocked = Effect.fn("WindowPreviewService.hostLost")(function* (
    reason: WindowPreviewUnavailableReason,
  ) {
    const state = yield* Ref.get(stateRef);
    const active = [...state.sessions.values()].filter((session) => session.state !== "ended");
    for (const session of active) {
      yield* endSessionLocked(session, reason, false);
    }
    yield* Ref.update(stateRef, (current) => ({
      ...current,
      host: null,
      hostUnavailableReason: reason,
      activeSessionId: null,
    }));
  });

  const hostLost = (reason: WindowPreviewUnavailableReason): Effect.Effect<void> =>
    mutex.withPermits(1)(hostLostLocked(reason));

  const trySend = (command: WindowPreviewHostCommand): Effect.Effect<boolean> =>
    channel.send(command).pipe(
      Effect.as(true),
      Effect.catch(() => hostLost("host_unavailable").pipe(Effect.as(false))),
    );

  const expireSession = Effect.fn("WindowPreviewService.expireSession")(function* (
    sessionId: WindowPreviewSessionId,
    expectedExpiresAtMillis: number,
    kind: "approval" | "view",
  ) {
    const command = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        const session = state.sessions.get(sessionId);
        if (session === undefined || session.expiresAtMillis !== expectedExpiresAtMillis) {
          return undefined;
        }
        if (kind === "approval") {
          if (session.state !== "waiting_for_approval") return undefined;
          return yield* endSessionLocked(session, "approval_timeout", true);
        }
        if (session.state === "ended") return undefined;
        return yield* endSessionLocked(session, "view_timeout", true);
      }),
    );
    if (command !== undefined) yield* trySend(command).pipe(Effect.ignore);
  });

  const scheduleExpiry = Effect.fn("WindowPreviewService.scheduleExpiry")(function* (
    sessionId: WindowPreviewSessionId,
    expectedExpiresAtMillis: number,
    kind: "approval" | "view",
  ) {
    const nowMillis = DateTime.toEpochMillis(yield* DateTime.now);
    const remaining = Math.max(0, expectedExpiresAtMillis - nowMillis);
    yield* Effect.sleep(Duration.millis(remaining)).pipe(
      Effect.andThen(expireSession(sessionId, expectedExpiresAtMillis, kind)),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  });

  const expireControl = Effect.fn("WindowPreviewService.expireControl")(function* (
    sessionId: WindowPreviewSessionId,
    controlLeaseId: WindowPreviewControlLeaseId,
    expectedExpiresAtMillis: number,
  ) {
    const command = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        const session = state.sessions.get(sessionId);
        if (
          session === undefined ||
          session.state === "ended" ||
          session.control?.controlLeaseId !== controlLeaseId ||
          session.control.expiresAtMillis !== expectedExpiresAtMillis
        ) {
          return undefined;
        }
        session.control = undefined;
        session.revision += 1;
        yield* publishLocked(session, stateEvent(session));
        return {
          type: "releaseControl",
          sessionId,
          epoch: session.epoch,
          controlLeaseId,
          reason: "control_expired",
        } satisfies WindowPreviewHostCommand;
      }),
    );
    if (command !== undefined) yield* trySend(command).pipe(Effect.ignore);
  });

  const scheduleControlExpiry = Effect.fn("WindowPreviewService.scheduleControlExpiry")(function* (
    sessionId: WindowPreviewSessionId,
    controlLeaseId: WindowPreviewControlLeaseId,
    expectedExpiresAtMillis: number,
  ) {
    const nowMillis = DateTime.toEpochMillis(yield* DateTime.now);
    const remaining = Math.max(0, expectedExpiresAtMillis - nowMillis);
    yield* Effect.sleep(Duration.millis(remaining)).pipe(
      Effect.andThen(expireControl(sessionId, controlLeaseId, expectedExpiresAtMillis)),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  });

  const failHostState = (state: ServiceState): Effect.Effect<never, WindowPreviewError> =>
    fail(
      state.hostUnavailableReason === "protocol_unsupported"
        ? "protocol_unsupported"
        : state.hostUnavailableReason === "protocol_error"
          ? "protocol_error"
          : "host_unavailable",
    );

  const beginRecoveryLocked = Effect.fn("WindowPreviewService.beginRecovery")(function* (
    session: SessionRecord,
  ) {
    const hadControl = session.control !== undefined || session.controlPending !== undefined;
    yield* rejectPendingControlLocked(session, "invalid_state");
    session.control = undefined;
    delete session.frameAt;
    session.disconnected = true;
    session.recoveryStartedAtMillis = DateTime.toEpochMillis(yield* DateTime.now);
    session.recoveringUntil ??= DateTime.toEpochMillis(yield* DateTime.now) + 20000;
    session.revision++;
    yield* publishLocked(session, stateEvent(session));
    if (!hadControl) return undefined;
    return {
      type: "releaseControl",
      sessionId: session.sessionId,
      epoch: session.epoch,
      reason: "viewer_released",
    } satisfies WindowPreviewHostCommand;
  });

  const retainDevelopmentLocked = Effect.fn("WindowPreviewService.retainDevelopment")(function* (
    session: SessionRecord,
  ) {
    const owned = session.development?.fiber;
    if (owned === undefined) return false;
    yield* Effect.sleep("30 minutes").pipe(
      Effect.andThen(Fiber.interrupt(owned)),
      Effect.forkIn(scope),
    );
    delete session.development;
    return true;
  });

  const monitorSession = Effect.fn("WindowPreviewService.monitor")(function* (
    session: SessionRecord,
  ) {
    while (session.state !== "ended") {
      yield* Effect.sleep("1 second");
      const command = yield* mutex.withPermits(1)(
        Effect.gen(function* () {
          if (session.state === "ended") return;
          const now = DateTime.toEpochMillis(yield* DateTime.now);
          if (session.recoveringUntil !== undefined && now >= session.recoveringUntil) {
            if (session.resumable && session.epoch > 0 && (session.recoveryRestarts ?? 0) > 0)
              yield* retainDevelopmentLocked(session);
            return yield* endSessionLocked(session, "viewer_disconnected", true);
          }
          if (session.control && (session.frameAt === undefined || now - session.frameAt > 5000)) {
            return yield* beginRecoveryLocked(session);
          }
        }),
      );
      if (command) yield* trySend(command);
    }
  });

  const handleHostEvent = Effect.fn("WindowPreviewService.handleHostEvent")(function* (
    event: WindowPreviewHostEvent,
  ) {
    let command: WindowPreviewHostCommand | undefined;
    command = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        switch (event.type) {
          case "hello": {
            if (
              event.version !== WINDOW_PREVIEW_PROTOCOL_VERSION ||
              !event.modes.includes("view")
            ) {
              for (const session of state.sessions.values()) {
                if (session.state !== "ended") {
                  yield* endSessionLocked(session, "protocol_unsupported", false);
                }
              }
              yield* Ref.update(stateRef, (current) => ({
                ...current,
                host: null,
                hostUnavailableReason: "protocol_unsupported" as const,
                activeSessionId: null,
              }));
              return {
                type: "unsupported",
                supportedVersion: WINDOW_PREVIEW_PROTOCOL_VERSION,
                reason:
                  event.version === WINDOW_PREVIEW_PROTOCOL_VERSION ? "capabilities" : "version",
              } as const;
            }
            if (state.host?.instanceId === event.hostInstanceId) {
              return { type: "welcome", version: WINDOW_PREVIEW_PROTOCOL_VERSION } as const;
            }
            for (const session of state.sessions.values()) {
              if (session.state !== "ended") {
                yield* endSessionLocked(session, "host_unavailable", false);
              }
            }
            yield* Ref.update(stateRef, (current) => ({
              ...current,
              host: {
                resumable: event.resumable === true,
                instanceId: event.hostInstanceId,
                platform: event.platform,
                modes: event.modes,
              },
              activeSessionId: null,
            }));
            return { type: "welcome", version: WINDOW_PREVIEW_PROTOCOL_VERSION } as const;
          }
          case "decision": {
            const session = state.sessions.get(event.sessionId);
            if (
              session === undefined ||
              state.host === null ||
              session.hostInstanceId !== state.host.instanceId ||
              session.state !== "waiting_for_approval"
            ) {
              return undefined;
            }
            if (!event.approved) {
              yield* endSessionLocked(session, "host_denied", false);
              return undefined;
            }
            const now = yield* DateTime.now;
            const expiresAt = DateTime.add(now, { milliseconds: WINDOW_PREVIEW_VIEW_TIMEOUT_MS });
            const expiresAtMillis = DateTime.toEpochMillis(expiresAt);
            session.state = "connecting";
            session.epoch += 1;
            session.revision += 1;
            session.reason = undefined;
            session.targetId = event.target.id;
            session.source = { label: event.target.label };
            session.controlAllowed =
              event.controlAllowed === true && state.host.modes.includes("control");
            session.control = undefined;
            session.controlPending = undefined;
            session.lastControlSeq = -1;
            session.geometry = {
              version: 1,
              widthPx: event.geometry.widthPx,
              heightPx: event.geometry.heightPx,
            };
            session.expiresAt = expiresAt;
            session.expiresAtMillis = expiresAtMillis;
            yield* publishLocked(session, stateEvent(session));
            yield* scheduleExpiry(session.sessionId, expiresAtMillis, "view");
            if (session.resumable) yield* monitorSession(session).pipe(Effect.forkIn(scope));
            return undefined;
          }
          case "renewal":
          case "revokeControl": {
            const session = state.sessions.get(event.sessionId);
            if (
              !session ||
              session.state === "ended" ||
              session.epoch !== event.epoch ||
              session.hostInstanceId !== state.host?.instanceId
            )
              return;
            if (event.type === "revokeControl") {
              session.controlAllowed = false;
              session.control = undefined;
              yield* rejectPendingControlLocked(session, "control_not_allowed");
            } else {
              if (session.renewal !== "pending") return;
              const now = yield* DateTime.now;
              if (DateTime.toEpochMillis(now) >= session.expiresAtMillis) return;
              session.renewal = event.approved ? "approved" : "denied";
              if (event.approved) {
                delete session.route;
                session.expiresAt = DateTime.add(now, {
                  milliseconds: WINDOW_PREVIEW_VIEW_TIMEOUT_MS,
                });
                session.expiresAtMillis = DateTime.toEpochMillis(session.expiresAt);
                yield* scheduleExpiry(session.sessionId, session.expiresAtMillis, "view");
              }
            }
            session.revision++;
            yield* publishLocked(session, stateEvent(session));
            return;
          }
          case "state": {
            const session = state.sessions.get(event.sessionId);
            if (
              session === undefined ||
              state.host === null ||
              session.hostInstanceId !== state.host.instanceId ||
              session.epoch !== event.epoch ||
              !["connecting", "viewing", "paused"].includes(session.state)
            ) {
              return undefined;
            }
            let geometryChanged = false;
            if (event.geometry !== undefined) {
              const current = session.geometry;
              if (
                current === undefined ||
                current.widthPx !== event.geometry.widthPx ||
                current.heightPx !== event.geometry.heightPx
              ) {
                geometryChanged = true;
                session.geometry = {
                  version: current === undefined ? 1 : current.version + 1,
                  widthPx: event.geometry.widthPx,
                  heightPx: event.geometry.heightPx,
                };
              }
            }
            if (geometryChanged || event.state === "paused") delete session.frameAt;
            if (event.state === "viewing") {
              session.state = "viewing";
              session.reason = undefined;
            } else {
              session.state = "paused";
              session.reason =
                event.reason !== undefined && PAUSE_REASONS.has(event.reason)
                  ? event.reason
                  : "paused_by_host";
            }
            let releaseCommand: WindowPreviewHostCommand | undefined;
            if (session.controlPending !== undefined) {
              yield* rejectPendingControlLocked(
                session,
                geometryChanged ? "stale_geometry" : "invalid_state",
              );
              releaseCommand = {
                type: "releaseControl",
                sessionId: session.sessionId,
                epoch: event.epoch,
                reason: geometryChanged ? "geometry_changed" : "target_hidden",
              };
            }
            if (session.control !== undefined) {
              releaseCommand = {
                type: "releaseControl",
                sessionId: session.sessionId,
                epoch: event.epoch,
                controlLeaseId: session.control.controlLeaseId,
                reason: geometryChanged ? "geometry_changed" : "target_hidden",
              };
              session.control = undefined;
            }
            session.revision += 1;
            yield* publishLocked(session, stateEvent(session));
            return releaseCommand;
          }
          case "signal": {
            const session = state.sessions.get(event.sessionId);
            if (
              session === undefined ||
              state.host === null ||
              session.hostInstanceId !== state.host.instanceId ||
              session.epoch !== event.epoch ||
              !["connecting", "viewing", "paused"].includes(session.state) ||
              event.seq <= session.lastHostSeq
            ) {
              return undefined;
            }
            const payload = event.signal;
            if (payload.type === "answer") {
              if (
                payload.sdp.trim().length === 0 ||
                byteLength(payload.sdp) > WINDOW_PREVIEW_MAX_SDP_BYTES ||
                session.hostSdpSignals >= WINDOW_PREVIEW_MAX_SDP_SIGNALS_PER_EPOCH
              ) {
                return yield* endSessionLocked(session, "protocol_error", true);
              }
              session.hostSdpSignals += 1;
            } else if (payload.type === "ice") {
              if (
                payload.candidate.trim().length === 0 ||
                byteLength(payload.candidate) > WINDOW_PREVIEW_MAX_ICE_BYTES ||
                session.hostIceCandidates >= WINDOW_PREVIEW_MAX_ICE_CANDIDATES_PER_EPOCH
              ) {
                return yield* endSessionLocked(session, "protocol_error", true);
              }
              session.hostIceCandidates += 1;
            }
            session.lastHostSeq = event.seq;
            yield* publishLocked(session, {
              version: WINDOW_PREVIEW_PROTOCOL_VERSION,
              type: "signal",
              sessionId: session.sessionId,
              epoch: event.epoch,
              seq: event.seq,
              signal: payload,
            });
            return undefined;
          }
          case "control": {
            const session = state.sessions.get(event.sessionId);
            if (
              session === undefined ||
              state.host === null ||
              session.hostInstanceId !== state.host.instanceId ||
              session.epoch !== event.epoch ||
              !["connecting", "viewing", "paused"].includes(session.state)
            ) {
              return undefined;
            }
            if (session.control?.controlLeaseId === event.controlLeaseId) return undefined;
            const pending = session.controlPending;
            const now = yield* DateTime.now;
            const nowMillis = DateTime.toEpochMillis(now);
            const expiresAtMillis = DateTime.toEpochMillis(event.expiresAt);
            const geometry = session.geometry;
            if (
              pending === undefined ||
              pending.epoch !== event.epoch ||
              session.state !== "viewing" ||
              geometry === undefined ||
              geometry.version !== event.geometryVersion ||
              expiresAtMillis <= nowMillis ||
              expiresAtMillis > nowMillis + WINDOW_PREVIEW_CONTROL_LEASE_MS
            ) {
              return {
                type: "releaseControl",
                sessionId: session.sessionId,
                epoch: event.epoch,
                controlLeaseId: event.controlLeaseId,
                reason: "host_released",
              } satisfies WindowPreviewHostCommand;
            }
            const lease: ControlLeaseRecord = {
              controlLeaseId: event.controlLeaseId,
              expiresAt: event.expiresAt,
              expiresAtMillis,
              geometryVersion: event.geometryVersion,
            };
            session.control = lease;
            session.controlPending = undefined;
            session.lastControlSeq = -1;
            session.revision += 1;
            yield* publishLocked(session, stateEvent(session));
            yield* Deferred.succeed(pending.deferred, {
              controlLeaseId: lease.controlLeaseId,
              expiresAt: lease.expiresAt,
              geometryVersion: lease.geometryVersion,
            }).pipe(Effect.asVoid);
            yield* scheduleControlExpiry(
              session.sessionId,
              lease.controlLeaseId,
              lease.expiresAtMillis,
            );
            return undefined;
          }
          case "controlEnded": {
            const session = state.sessions.get(event.sessionId);
            if (
              session === undefined ||
              state.host === null ||
              session.hostInstanceId !== state.host.instanceId ||
              session.epoch !== event.epoch
            ) {
              return undefined;
            }
            const pending = session.controlPending;
            if (pending !== undefined && pending.epoch === event.epoch) {
              session.controlPending = undefined;
              yield* Deferred.fail(
                pending.deferred,
                new WindowPreviewError({
                  reason: pendingControlErrorReason(event.reason),
                  sessionId: session.sessionId,
                }),
              ).pipe(Effect.asVoid);
            }
            if (
              session.control !== undefined &&
              (event.controlLeaseId === undefined ||
                session.control.controlLeaseId === event.controlLeaseId)
            ) {
              session.control = undefined;
              session.revision += 1;
              yield* publishLocked(session, stateEvent(session));
            }
            return undefined;
          }
          case "ended": {
            const session = state.sessions.get(event.sessionId);
            if (
              session === undefined ||
              state.host === null ||
              session.hostInstanceId !== state.host.instanceId ||
              session.state === "ended"
            ) {
              return undefined;
            }
            if (
              event.reason === "no_preview_surface" &&
              event.missingProjectWindow &&
              session.state === "waiting_for_approval" &&
              session.development
            ) {
              const task = session.development;
              if (task.fiber === undefined) {
                task.fiber = yield* task.run.pipe(Effect.forkIn(scope));
              } else {
                yield* Queue.offer(task.retry, undefined);
              }
              return undefined;
            }
            yield* endSessionLocked(session, event.reason, false);
            return undefined;
          }
          case "bye": {
            yield* hostLostLocked("host_unavailable");
            return undefined;
          }
        }
      }),
    );
    if (command !== undefined) yield* trySend(command).pipe(Effect.ignore);
  });

  yield* channel.events.pipe(
    Stream.runForEach(handleHostEvent),
    Effect.exit,
    Effect.flatMap((exit) => {
      if (Exit.isSuccess(exit)) return hostLost("host_unavailable");
      const failure = Exit.findErrorOption(exit);
      return hostLost(
        Option.isSome(failure) && failure.value.reason === "protocol_error"
          ? "protocol_error"
          : "host_unavailable",
      );
    }),
    Effect.forkScoped,
  );

  const capabilities: WindowPreviewService["Service"]["capabilities"] = Effect.fn(
    "WindowPreviewService.capabilities",
  )(function* (input) {
    const resolution = yield* resolveTargets(input.projectId, undefined, true);
    if (resolution._tag !== "found") return yield* targetError(resolution);
    const hostState = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        return {
          attached: state.host !== null,
          reason: state.hostUnavailableReason,
          modes: state.host?.modes ?? [],
        };
      }),
    );
    const modes: ReadonlyArray<WindowPreviewMode> = hostState.modes.includes("control")
      ? ["view", "control"]
      : ["view"];
    if (hostState.attached) {
      return {
        version: WINDOW_PREVIEW_PROTOCOL_VERSION,
        available: true,
        modes,
      } satisfies WindowPreviewCapabilities;
    }
    return {
      version: WINDOW_PREVIEW_PROTOCOL_VERSION,
      available: false,
      modes,
      reason: hostState.reason,
    } satisfies WindowPreviewCapabilities;
  });

  const scheduleControlRequestTimeout = Effect.fn(
    "WindowPreviewService.scheduleControlRequestTimeout",
  )(function* (
    sessionId: WindowPreviewSessionId,
    epoch: number,
    deferred: Deferred.Deferred<WindowPreviewControlLease, WindowPreviewError>,
  ) {
    yield* Effect.sleep(Duration.millis(WINDOW_PREVIEW_CONTROL_REQUEST_TIMEOUT_MS)).pipe(
      Effect.andThen(
        mutex
          .withPermits(1)(
            Effect.gen(function* () {
              const state = yield* Ref.get(stateRef);
              const session = state.sessions.get(sessionId);
              if (session === undefined || session.controlPending?.deferred !== deferred) {
                return undefined;
              }
              session.controlPending = undefined;
              yield* Deferred.fail(
                deferred,
                new WindowPreviewError({ reason: "control_timeout", sessionId }),
              ).pipe(Effect.asVoid);
              return {
                type: "releaseControl",
                sessionId,
                epoch,
                reason: "control_timeout",
              } satisfies WindowPreviewHostCommand;
            }),
          )
          .pipe(
            Effect.flatMap((command) =>
              command === undefined ? Effect.void : trySend(command).pipe(Effect.ignore),
            ),
          ),
      ),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  });

  const requestControl: WindowPreviewService["Service"]["requestControl"] = Effect.fn(
    "WindowPreviewService.requestControl",
  )(function* (viewerSessionId, input) {
    const opened = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        const session = state.sessions.get(input.sessionId);
        if (session === undefined || session.viewerSessionId !== viewerSessionId) {
          return yield* fail("session_not_found", input.sessionId);
        }
        if (session.epoch !== input.epoch) return yield* fail("stale_epoch", session.sessionId);
        if (session.state !== "viewing") return yield* fail("invalid_state", session.sessionId);
        if (
          (session.resumable &&
            (session.frameAt === undefined ||
              DateTime.toEpochMillis(yield* DateTime.now) - session.frameAt > 5000)) ||
          !session.controlAllowed ||
          state.host === null ||
          !state.host.modes.includes("control")
        ) {
          return yield* fail("control_not_allowed", session.sessionId);
        }
        if (session.control !== undefined) {
          const nowMillis = DateTime.toEpochMillis(yield* DateTime.now);
          if (session.control.expiresAtMillis > nowMillis) {
            return {
              kind: "lease" as const,
              deferred: undefined,
              lease: {
                controlLeaseId: session.control.controlLeaseId,
                expiresAt: session.control.expiresAt,
                geometryVersion: session.control.geometryVersion,
              },
            };
          }
          session.control = undefined;
          session.revision += 1;
          yield* publishLocked(session, stateEvent(session));
        }
        if (session.controlPending !== undefined) {
          return {
            kind: "wait" as const,
            deferred: session.controlPending.deferred,
            lease: undefined,
          };
        }
        const geometry = session.geometry;
        if (geometry === undefined) return yield* fail("invalid_state", session.sessionId);
        const deferred = yield* Deferred.make<WindowPreviewControlLease, WindowPreviewError>();
        session.controlPending = { epoch: input.epoch, deferred };
        yield* scheduleControlRequestTimeout(session.sessionId, input.epoch, deferred);
        return {
          kind: "send" as const,
          deferred,
          lease: undefined,
          command: {
            type: "requestControl",
            sessionId: session.sessionId,
            epoch: input.epoch,
            geometryVersion: geometry.version,
          } satisfies WindowPreviewHostCommand,
        };
      }),
    );
    if (opened.kind === "lease") return opened.lease;
    if (opened.kind === "send") {
      const sent = yield* trySend(opened.command);
      if (!sent) return yield* fail("host_unavailable");
    }
    return yield* Deferred.await(opened.deferred);
  });

  const request: WindowPreviewService["Service"]["request"] = Effect.fn(
    "WindowPreviewService.request",
  )(function* (viewerSessionId, input, options) {
    const mode = input.mode ?? "view";
    const viewerLabel = normalizeViewerLabel(options?.viewerLabel);
    if (mode !== "view") return yield* fail("unsupported_mode");
    const resolution = yield* resolveTargets(input.projectId, input.threadId);
    if (resolution._tag !== "found") return yield* targetError(resolution);

    const opened = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        if (input.requestId !== undefined) {
          const existing = [...state.sessions.values()].find(
            (session) =>
              session.viewerSessionId === viewerSessionId && session.requestId === input.requestId,
          );
          if (existing !== undefined) {
            if (
              existing.projectId !== input.projectId ||
              existing.threadId !== input.threadId ||
              existing.mode !== mode
            ) {
              return yield* fail("request_conflict", existing.sessionId);
            }
            return { kind: "existing" as const, snapshot: snapshotOf(existing) };
          }
        }
        const active =
          state.activeSessionId === null ? undefined : state.sessions.get(state.activeSessionId);
        if (active !== undefined && active.state !== "ended") {
          if (active.viewerSessionId === viewerSessionId) {
            if (
              active.projectId === input.projectId &&
              active.threadId === input.threadId &&
              active.mode === mode
            ) {
              return { kind: "existing" as const, snapshot: snapshotOf(active) };
            }
            return yield* fail("already_active", active.sessionId);
          }
          return yield* fail("busy");
        }
        if (state.host === null) {
          return yield* failHostState(state);
        }
        const sessionId = WindowPreviewSessionId.make(yield* random.uuidV4());
        const now = yield* DateTime.now;
        const expiresAt = DateTime.add(now, {
          milliseconds: WINDOW_PREVIEW_APPROVAL_TIMEOUT_MS,
        });
        const expiresAtMillis = DateTime.toEpochMillis(expiresAt);
        const session: SessionRecord = {
          ...(yield* issueIce(sessionId, expiresAtMillis, input.policy)),
          resumable: state.host.resumable && input.resumable === true,
          serverTime: DateTime.toEpochMillis(now),
          sessionId,
          viewerSessionId,
          projectId: input.projectId,
          threadId: input.threadId,
          mode,
          requestId: input.requestId,
          hostInstanceId: state.host.instanceId,
          subscribers: new Set(),
          state: "waiting_for_approval",
          epoch: 0,
          revision: 0,
          reason: undefined,
          expiresAt,
          expiresAtMillis,
          source: undefined,
          geometry: undefined,
          targetId: undefined,
          controlAllowed: false,
          control: undefined,
          controlPending: undefined,
          lastControlSeq: -1,
          lastViewerSeq: -1,
          lastHostSeq: -1,
          viewerSdpSignals: 0,
          viewerIceCandidates: 0,
          hostSdpSignals: 0,
          hostIceCandidates: 0,
          endedAtMillis: undefined,
        };
        state.sessions.set(sessionId, session);
        yield* Ref.update(stateRef, (current) => ({
          ...current,
          activeSessionId: sessionId,
        }));
        yield* pruneEndedLocked(sessionId);
        yield* scheduleExpiry(sessionId, expiresAtMillis, "approval");
        const command: WindowPreviewHostCommand = {
          type: "request",
          ...(session.resumable ? { resumable: true } : {}),
          ...(session.ice ? { ice: session.ice } : {}),
          sessionId,
          project: {
            id: input.projectId,
            title: resolution.projectTitle,
            workspaceRoot: resolution.workspaceRoot,
            ...(resolution.previewUrls === undefined
              ? {}
              : { previewUrls: resolution.previewUrls }),
          },
          ...(input.threadId === undefined
            ? {}
            : {
                thread: {
                  id: input.threadId,
                  ...(resolution.threadTitle === undefined
                    ? {}
                    : { title: resolution.threadTitle }),
                  ...(resolution.worktreePath === undefined
                    ? {}
                    : { worktreePath: resolution.worktreePath }),
                },
              }),
          viewer: {
            sessionId: viewerSessionId,
            ...(options?.canLaunch === true
              ? { canLaunch: true, ...(options.confirmLaunch ? { confirmLaunch: true } : {}) }
              : {}),
            ...(options?.canControl === true ? { canControl: true } : {}),
            ...(viewerLabel === undefined ? {} : { label: viewerLabel }),
          },
        };
        if (options?.canLaunch && !resolution.previewUrls?.length) {
          const retry = yield* Queue.dropping<void>(1);
          const run = Effect.gen(function* () {
            const scan = yield* development.start({
              sessionId,
              cwd: resolution.worktreePath ?? resolution.workspaceRoot,
              scripts: resolution.scripts ?? [],
            });
            if (scan !== null) {
              while (session.state === "waiting_for_approval") {
                yield* Effect.sleep("2 seconds");
                const urls = yield* scan;
                const sent = yield* mutex
                  .withPermits(1)(
                    Effect.gen(function* () {
                      if (session.state !== "waiting_for_approval") return false;
                      if (DateTime.toEpochMillis(yield* DateTime.now) >= expiresAtMillis - 5_000)
                        return false;
                      yield* channel.send(
                        urls.length === 0
                          ? {
                              ...command,
                              viewer: command.viewer.confirmLaunch
                                ? { ...command.viewer, confirmLaunch: false }
                                : command.viewer,
                            }
                          : {
                              ...command,
                              viewer: command.viewer.confirmLaunch
                                ? { ...command.viewer, confirmLaunch: false }
                                : command.viewer,
                              project: { ...command.project, previewUrls: urls },
                            },
                      );
                      return true;
                    }),
                  )
                  .pipe(Effect.catch(() => hostLost("host_unavailable").pipe(Effect.as(false))));
                if (!sent) break;
                yield* Queue.take(retry);
              }
            }
            yield* mutex.withPermits(1)(
              Effect.gen(function* () {
                if (session.state !== "waiting_for_approval") return;
                delete session.development;
                yield* endSessionLocked(session, "no_preview_surface", false);
              }),
            );
          }).pipe(Effect.scoped);
          session.development = { retry, run };
        }
        return { kind: "created" as const, session, command };
      }),
    );

    if (opened.kind === "existing") return opened.snapshot;
    const sent = yield* trySend(opened.command);
    if (!sent) return yield* fail("host_unavailable");
    return snapshotOf(opened.session);
  });

  const subscribe: WindowPreviewService["Service"]["subscribe"] = Effect.fn(
    "WindowPreviewService.subscribe",
  )(function* (viewerSessionId, input) {
    return yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        const session = state.sessions.get(input.sessionId);
        if (session === undefined || session.viewerSessionId !== viewerSessionId) {
          return yield* fail("session_not_found", input.sessionId);
        }
        if (session.state === "ended") {
          return Stream.make(stateEvent(session));
        }
        const queue = yield* Queue.unbounded<WindowPreviewStreamEvent>();
        session.subscribers.add(queue);
        yield* Queue.offer(queue, stateEvent(session));
        return Stream.fromQueue(queue).pipe(
          Stream.takeUntil(isSessionEndedEvent),
          Stream.ensuring(
            mutex.withPermits(1)(
              Effect.sync(() => {
                session.subscribers.delete(queue);
              }),
            ),
          ),
        );
      }),
    );
  });

  const signal: WindowPreviewService["Service"]["signal"] = Effect.fn(
    "WindowPreviewService.signal",
  )(function* (viewerSessionId, input) {
    const command = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        const session = state.sessions.get(input.sessionId);
        if (session === undefined || session.viewerSessionId !== viewerSessionId) {
          return yield* fail("session_not_found", input.sessionId);
        }
        if (!["connecting", "viewing", "paused"].includes(session.state)) {
          return yield* fail("invalid_state", session.sessionId);
        }
        if (
          input.signal.type === "restart" &&
          session.lastRestart?.epoch === input.epoch &&
          session.lastRestart.seq === input.seq &&
          session.lastRestart.policy === input.signal.policy
        )
          return undefined;
        if (session.epoch !== input.epoch) {
          return yield* fail("stale_epoch", session.sessionId);
        }
        if (input.seq <= session.lastViewerSeq) {
          return yield* fail("stale_signal", session.sessionId);
        }
        const viewerSignal: WindowPreviewViewerSignal = input.signal;
        if (viewerSignal.type !== "offer" && viewerSignal.type !== "ice") {
          if (!session.resumable) return yield* fail("protocol_unsupported", session.sessionId);
          const now = DateTime.toEpochMillis(yield* DateTime.now);
          if (now >= session.expiresAtMillis)
            return yield* fail("invalid_state", session.sessionId);
          session.lastViewerSeq = input.seq;
          if (viewerSignal.type === "frame") {
            if (
              session.state !== "viewing" ||
              viewerSignal.geometryVersion !== session.geometry?.version
            )
              return yield* fail("stale_geometry", session.sessionId);
            const wasDisconnected = session.disconnected === true;
            if (
              wasDisconnected &&
              session.recoveryStartedAtMillis !== undefined &&
              now - session.recoveryStartedAtMillis < 600
            ) {
              // An acknowledgement already in flight when recovery started still belongs to
              // the stream that just went away and must not cancel the recovery budget.
              return undefined;
            }
            session.frameAt = now;
            delete session.recoveringUntil;
            delete session.disconnected;
            delete session.recoveryStartedAtMillis;
            delete session.recoveryRestarts;
            if (wasDisconnected) {
              session.revision++;
              yield* publishLocked(session, stateEvent(session));
            }
            const route = viewerSignal.route ?? "…";
            if (session.route === route) return undefined;
            session.route = route;
            return {
              type: "viewerStatus",
              sessionId: session.sessionId,
              epoch: session.epoch,
              route,
              expires: session.expiresAtMillis,
            } satisfies WindowPreviewHostCommand;
          }
          if (viewerSignal.type === "renewView") {
            if (
              session.renewal === "pending" ||
              session.expiresAtMillis - now > 61000 ||
              session.disconnected
            )
              return yield* fail("invalid_state", session.sessionId);
            session.renewal = "pending";
            session.revision++;
            yield* publishLocked(session, stateEvent(session));
            return {
              type: "renewView",
              sessionId: session.sessionId,
              epoch: session.epoch,
            } satisfies WindowPreviewHostCommand;
          }
          if (viewerSignal.type === "suspend" || viewerSignal.type === "recovering") {
            return yield* beginRecoveryLocked(session);
          }
          const { ice, desktopPolicy } = yield* issueIce(
            session.sessionId,
            now,
            viewerSignal.policy,
          );
          session.desktopPolicy = desktopPolicy;
          if (session.recoveringUntil !== undefined && now >= session.recoveringUntil)
            return yield* fail("invalid_state", session.sessionId);
          session.recoveryRestarts = (session.recoveryRestarts ?? 0) + 1;
          session.recoveringUntil ??= now + 20000;
          const next = session.epoch + 1;
          const sent = yield* channel
            .send({
              type: "resetMedia",
              epoch: next,
              sessionId: session.sessionId,
              ...(ice ? { ice } : {}),
            })
            .pipe(Effect.isSuccess);
          if (!sent) {
            yield* hostLostLocked("host_unavailable");
            return yield* fail("host_unavailable");
          }
          yield* rejectPendingControlLocked(session, "stale_epoch");
          session.control = undefined;
          delete session.frameAt;
          delete session.disconnected;
          session.renewal = undefined;
          session.lastRestart = {
            epoch: session.epoch,
            seq: input.seq,
            policy: viewerSignal.policy,
          };
          session.epoch = next;
          delete session.route;
          session.ice = ice;
          session.revision++;
          session.reason = undefined;
          session.state = "connecting";
          session.lastControlSeq = session.lastHostSeq = session.lastViewerSeq = -1;
          session.hostSdpSignals =
            session.viewerSdpSignals =
            session.hostIceCandidates =
            session.viewerIceCandidates =
              0;
          yield* publishLocked(session, stateEvent(session));
          return undefined;
        }
        if (viewerSignal.type === "offer") {
          if (viewerSignal.sdp.trim().length === 0) {
            return yield* fail("invalid_signal", session.sessionId);
          }
          if (byteLength(viewerSignal.sdp) > WINDOW_PREVIEW_MAX_SDP_BYTES) {
            return yield* fail("signal_too_large", session.sessionId);
          }
          if (session.viewerSdpSignals >= WINDOW_PREVIEW_MAX_SDP_SIGNALS_PER_EPOCH) {
            return yield* fail("signal_limit_exceeded", session.sessionId);
          }
          session.viewerSdpSignals += 1;
        } else {
          if (viewerSignal.candidate.trim().length === 0) {
            return yield* fail("invalid_signal", session.sessionId);
          }
          if (byteLength(viewerSignal.candidate) > WINDOW_PREVIEW_MAX_ICE_BYTES) {
            return yield* fail("signal_too_large", session.sessionId);
          }
          if (session.viewerIceCandidates >= WINDOW_PREVIEW_MAX_ICE_CANDIDATES_PER_EPOCH) {
            return yield* fail("signal_limit_exceeded", session.sessionId);
          }
          session.viewerIceCandidates += 1;
        }
        session.lastViewerSeq = input.seq;
        return {
          type: "signal",
          sessionId: session.sessionId,
          epoch: input.epoch,
          seq: input.seq,
          signal: viewerSignal,
        } satisfies WindowPreviewHostCommand;
      }),
    );
    const sent = command === undefined || (yield* trySend(command));
    if (!sent) return yield* fail("host_unavailable");
    return { accepted: true } satisfies WindowPreviewSignalResult;
  });

  const input: WindowPreviewService["Service"]["input"] = Effect.fn("WindowPreviewService.input")(
    function* (viewerSessionId, input) {
      const command = yield* mutex.withPermits(1)(
        Effect.gen(function* () {
          const state = yield* Ref.get(stateRef);
          const session = state.sessions.get(input.sessionId);
          if (session === undefined || session.viewerSessionId !== viewerSessionId) {
            return yield* fail("session_not_found", input.sessionId);
          }
          if (session.epoch !== input.epoch) return yield* fail("stale_epoch", session.sessionId);
          const control = session.control;
          if (control === undefined || control.controlLeaseId !== input.controlLeaseId) {
            return yield* fail("stale_control_lease", session.sessionId);
          }
          if (session.state !== "viewing") return yield* fail("invalid_state", session.sessionId);
          const geometry = session.geometry;
          if (
            geometry === undefined ||
            geometry.version !== input.geometryVersion ||
            control.geometryVersion !== input.geometryVersion
          ) {
            return yield* fail("stale_geometry", session.sessionId);
          }
          if (input.seq <= session.lastControlSeq) {
            return yield* fail("stale_input", session.sessionId);
          }
          const nowMillis = DateTime.toEpochMillis(yield* DateTime.now);
          if (
            session.resumable &&
            (session.disconnected ||
              session.frameAt === undefined ||
              nowMillis - session.frameAt > 5000 ||
              nowMillis >= session.expiresAtMillis)
          )
            return yield* fail("invalid_state", session.sessionId);
          if (nowMillis >= control.expiresAtMillis) {
            session.control = undefined;
            session.revision += 1;
            yield* publishLocked(session, stateEvent(session));
            return yield* fail("control_lease_expired", session.sessionId);
          }
          session.lastControlSeq = input.seq;
          return { type: "input", input } satisfies WindowPreviewHostCommand;
        }),
      );
      const sent = yield* trySend(command);
      if (!sent) return yield* fail("host_unavailable");
      return { accepted: true } satisfies WindowPreviewInputResult;
    },
  );

  const releaseControl: WindowPreviewService["Service"]["releaseControl"] = Effect.fn(
    "WindowPreviewService.releaseControl",
  )(function* (viewerSessionId, input) {
    let command: WindowPreviewHostCommand | undefined;
    yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        const session = state.sessions.get(input.sessionId);
        if (session === undefined || session.viewerSessionId !== viewerSessionId) {
          return yield* fail("session_not_found", input.sessionId);
        }
        if (session.control === undefined) return;
        if (session.control.controlLeaseId !== input.controlLeaseId) {
          return yield* fail("stale_control_lease", session.sessionId);
        }
        session.control = undefined;
        session.revision += 1;
        yield* publishLocked(session, stateEvent(session));
        command = {
          type: "releaseControl",
          sessionId: session.sessionId,
          epoch: session.epoch,
          controlLeaseId: input.controlLeaseId,
          reason: "viewer_released",
        };
      }),
    );
    if (command !== undefined) yield* trySend(command).pipe(Effect.ignore);
    return { released: true } satisfies WindowPreviewReleaseControlResult;
  });

  const stop: WindowPreviewService["Service"]["stop"] = Effect.fn("WindowPreviewService.stop")(
    function* (viewerSessionId, input) {
      const closed = yield* mutex.withPermits(1)(
        Effect.gen(function* () {
          const state = yield* Ref.get(stateRef);
          const session = state.sessions.get(input.sessionId);
          if (session === undefined || session.viewerSessionId !== viewerSessionId) {
            return yield* fail("session_not_found", input.sessionId);
          }
          if (session.state === "ended") return { command: undefined, closed: true } as const;
          if (
            input.keepDevelopment &&
            session.resumable &&
            session.development?.fiber &&
            session.epoch > 0
          ) {
            yield* retainDevelopmentLocked(session);
          }
          const command = yield* endSessionLocked(session, "viewer_stopped", true);
          return { command, closed: true } as const;
        }),
      );
      if (closed.command !== undefined) yield* trySend(closed.command).pipe(Effect.ignore);
      return { closed: closed.closed } satisfies WindowPreviewStopResult;
    },
  );

  const disconnectViewer: WindowPreviewService["Service"]["disconnectViewer"] = Effect.fn(
    "WindowPreviewService.disconnectViewer",
  )(function* (viewerSessionId) {
    const command = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        let lastCommand: WindowPreviewHostCommand | undefined;
        for (const session of state.sessions.values()) {
          if (session.viewerSessionId !== viewerSessionId || session.state === "ended") continue;
          if (session.resumable && session.epoch > 0) {
            lastCommand = yield* beginRecoveryLocked(session);
          } else lastCommand = yield* endSessionLocked(session, "viewer_disconnected", true);
        }
        return lastCommand;
      }),
    );
    if (command !== undefined) yield* trySend(command).pipe(Effect.ignore);
  });

  const revokeViewer: WindowPreviewService["Service"]["revokeViewer"] = Effect.fn(
    "WindowPreviewService.revokeViewer",
  )(function* (viewerSessionId) {
    const commands = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        const stopped: WindowPreviewHostCommand[] = [];
        for (const session of state.sessions.values()) {
          if (session.viewerSessionId !== viewerSessionId || session.state === "ended") continue;
          const command = yield* endSessionLocked(session, "viewer_stopped", true);
          if (command !== undefined) stopped.push(command);
        }
        return stopped;
      }),
    );
    for (const command of commands) yield* trySend(command).pipe(Effect.ignore);
  });

  return WindowPreviewService.of({
    capabilities,
    request,
    subscribe,
    signal,
    requestControl,
    input,
    releaseControl,
    stop,
    disconnectViewer,
    revokeViewer,
  });
});

export const layer = Layer.effect(WindowPreviewService, make);
