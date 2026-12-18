import {
  AuthSessionId,
  ProjectId,
  ThreadId,
  WINDOW_PREVIEW_APPROVAL_TIMEOUT_MS,
  WINDOW_PREVIEW_MAX_ICE_BYTES,
  WINDOW_PREVIEW_MAX_ICE_CANDIDATES_PER_EPOCH,
  WINDOW_PREVIEW_MAX_RETAINED_ENDED_SESSIONS,
  WINDOW_PREVIEW_MAX_SDP_BYTES,
  WINDOW_PREVIEW_MAX_SDP_SIGNALS_PER_EPOCH,
  WINDOW_PREVIEW_PROTOCOL_VERSION,
  WINDOW_PREVIEW_VIEW_TIMEOUT_MS,
  type WindowPreviewCapabilities,
  type WindowPreviewCapabilitiesInput,
  WindowPreviewError,
  type WindowPreviewErrorReason,
  type WindowPreviewHostCommand,
  type WindowPreviewHostEvent,
  type WindowPreviewMode,
  type WindowPreviewReason,
  type WindowPreviewRequestId,
  type WindowPreviewRequestInput,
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
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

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
  readonly instanceId: string;
  readonly platform: string;
  readonly modes: ReadonlyArray<WindowPreviewMode>;
}

interface SessionRecord {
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
  lastViewerSeq: number;
  lastHostSeq: number;
  viewerSdpSignals: number;
  viewerIceCandidates: number;
  hostSdpSignals: number;
  hostIceCandidates: number;
  endedAtMillis: number | undefined;
}

interface ServiceState {
  readonly host: HostAttachment | null;
  readonly hostUnavailableReason: WindowPreviewUnavailableReason;
  readonly sessions: Map<WindowPreviewSessionId, SessionRecord>;
  readonly activeSessionId: WindowPreviewSessionId | null;
}

export interface WindowPreviewRequestOptions {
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
    readonly stop: (
      viewerSessionId: AuthSessionId,
      input: { readonly sessionId: WindowPreviewSessionId },
    ) => Effect.Effect<WindowPreviewStopResult, WindowPreviewError>;
    /** Best-effort cleanup when a viewer socket closes or its session is revoked. */
    readonly disconnectViewer: (viewerSessionId: AuthSessionId) => Effect.Effect<void>;
  }
>()("t3/windowPreview/WindowPreviewService") {}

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
  mode: session.mode,
  state: session.state,
  epoch: session.epoch,
  revision: session.revision,
  ...(session.reason === undefined ? {} : { reason: session.reason }),
  expiresAt: session.expiresAt,
  ...(session.source === undefined ? {} : { source: session.source }),
  ...(session.geometry === undefined ? {} : { geometry: session.geometry }),
  controlAllowed: false,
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

const make = Effect.gen(function* () {
  const channel = yield* WindowPreviewHostChannel.WindowPreviewHostChannel;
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

  const resolveTargets = (projectId: ProjectId, threadId?: ThreadId) =>
    targets.resolve({ projectId, ...(threadId === undefined ? {} : { threadId }) }).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Window preview target lookup failed", { errorTag: cause._tag }),
      ),
      Effect.mapError(() => new WindowPreviewError({ reason: "internal_error" })),
    );

  const publishLocked = (
    session: SessionRecord,
    event: WindowPreviewStreamEvent,
  ): Effect.Effect<void> =>
    Effect.forEach(
      [...session.subscribers],
      (queue) => Queue.offer(queue, event).pipe(Effect.asVoid),
      { discard: true },
    );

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
    const previousState = session.state;
    const now = yield* DateTime.now;
    session.state = "ended";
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

  const failHostState = (state: ServiceState): Effect.Effect<never, WindowPreviewError> =>
    fail(
      state.hostUnavailableReason === "protocol_unsupported"
        ? "protocol_unsupported"
        : state.hostUnavailableReason === "protocol_error"
          ? "protocol_error"
          : "host_unavailable",
    );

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
            session.geometry = {
              version: 1,
              widthPx: event.geometry.widthPx,
              heightPx: event.geometry.heightPx,
            };
            session.expiresAt = expiresAt;
            session.expiresAtMillis = expiresAtMillis;
            yield* publishLocked(session, stateEvent(session));
            yield* scheduleExpiry(session.sessionId, expiresAtMillis, "view");
            return undefined;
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
            if (event.geometry !== undefined) {
              const current = session.geometry;
              if (
                current === undefined ||
                current.widthPx !== event.geometry.widthPx ||
                current.heightPx !== event.geometry.heightPx
              ) {
                session.geometry = {
                  version: current === undefined ? 1 : current.version + 1,
                  widthPx: event.geometry.widthPx,
                  heightPx: event.geometry.heightPx,
                };
              }
            }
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
            session.revision += 1;
            yield* publishLocked(session, stateEvent(session));
            return undefined;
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
    const resolution = yield* resolveTargets(input.projectId);
    if (resolution._tag !== "found") return yield* targetError(resolution);
    const hostState = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        return { attached: state.host !== null, reason: state.hostUnavailableReason };
      }),
    );
    if (hostState.attached) {
      return {
        version: WINDOW_PREVIEW_PROTOCOL_VERSION,
        available: true,
        modes: ["view"],
      } satisfies WindowPreviewCapabilities;
    }
    return {
      version: WINDOW_PREVIEW_PROTOCOL_VERSION,
      available: false,
      modes: ["view"],
      reason: hostState.reason,
    } satisfies WindowPreviewCapabilities;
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
            ...(viewerLabel === undefined ? {} : { label: viewerLabel }),
          },
        };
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
        if (session.epoch !== input.epoch) {
          return yield* fail("stale_epoch", session.sessionId);
        }
        if (input.seq <= session.lastViewerSeq) {
          return yield* fail("stale_signal", session.sessionId);
        }
        const viewerSignal: WindowPreviewViewerSignal = input.signal;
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
    const sent = yield* trySend(command);
    if (!sent) return yield* fail("host_unavailable");
    return { accepted: true } satisfies WindowPreviewSignalResult;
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
          lastCommand = yield* endSessionLocked(session, "viewer_disconnected", true);
        }
        return lastCommand;
      }),
    );
    if (command !== undefined) yield* trySend(command).pipe(Effect.ignore);
  });

  return WindowPreviewService.of({
    capabilities,
    request,
    subscribe,
    signal,
    stop,
    disconnectViewer,
  });
});

export const layer = Layer.effect(WindowPreviewService, make);
