import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  acceptHostSignal,
  classifyWindowPreviewError,
  classifyWindowPreviewSignalError,
  evaluateWindowPreviewGate,
  initialWindowPreviewViewerState,
  isWindowPreviewTransientRecoveryFailure,
  prepareViewerSignal,
  reduceWindowPreviewViewer,
  WINDOW_PREVIEW_RECOMPILING_RECOVERY_WINDOW_MS,
  windowPreviewControlEndedFailure,
  windowPreviewHasActiveWork,
  windowPreviewMediaPlan,
  windowPreviewShouldStopSession,
  type WindowPreviewCapabilityState,
  type WindowPreviewGate,
  type WindowPreviewMediaErrorCode,
  type WindowPreviewMediaPlan,
  type WindowPreviewPermission,
  type WindowPreviewViewerFailure,
  type WindowPreviewViewerState,
} from "@aicodev/client-runtime/windowPreview/viewer";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@aicodev/client-runtime/state/runtime";
import { sessionDeniesScope } from "@aicodev/client-runtime/state/session";
import {
  AuthDesktopPreviewControlScope,
  AuthDesktopPreviewViewScope,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  type WindowPreviewControlLeaseId,
  type WindowPreviewInput,
  type WindowPreviewInputEvent,
  WindowPreviewRequestId,
  type WindowPreviewSessionId,
  type WindowPreviewSignalInput,
  type WindowPreviewStreamEvent,
} from "@aicodev/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession, sessionHasScope } from "../../state/session";
import { windowPreviewEnvironment } from "../../state/windowPreview";
import type {
  WindowPreviewStreamErrorCode,
  WindowPreviewStreamWebViewHandle,
} from "./WindowPreviewStreamWebView";

interface PendingAttempt {
  readonly requestId: string;
  readonly attempt: number;
  stopWhenSettled: boolean;
  promise: Promise<void>;
}

const RECOMPILING_RETRY_DELAY_MS = 2_000;

export interface WindowPreviewViewerOptions {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | null;
  readonly focused: boolean;
  readonly foreground: boolean;
  readonly onExit: () => void;
}

export interface WindowPreviewViewer {
  readonly gate: WindowPreviewGate;
  readonly state: WindowPreviewViewerState;
  readonly media: WindowPreviewMediaPlan | null;
  readonly canControl: boolean;
  readonly controlRequesting: boolean;
  readonly controlReleasing: boolean;
  readonly recompilingRecovery: boolean;
  readonly controlFailure: WindowPreviewViewerFailure | null;
  readonly requestControl: () => void;
  readonly releaseControl: () => void;
  readonly sendInput: (event: WindowPreviewInputEvent) => boolean;
  readonly attachWebView: (instance: WindowPreviewStreamWebViewHandle | null) => void;
  readonly onOffer: (sdp: string) => void;
  readonly onFirstFrame: () => void;
  readonly onError: (code: WindowPreviewStreamErrorCode) => void;
  readonly retry: () => void;
  readonly exit: () => void;
  readonly refreshGate: () => void;
}

export function useWindowPreviewViewer(options: WindowPreviewViewerOptions): WindowPreviewViewer {
  const { environmentId, projectId, threadId, focused, foreground, onExit } = options;
  const [state, setState] = useState(initialWindowPreviewViewerState);
  const [recompilingRecovery, setRecompilingRecovery] = useState(false);
  const recompilingRetryUntilRef = useRef<number | null>(null);
  const stateRef = useRef(state);
  const webViewRef = useRef<WindowPreviewStreamWebViewHandle | null>(null);
  const attachWebView = useCallback((instance: WindowPreviewStreamWebViewHandle | null) => {
    webViewRef.current = instance;
  }, []);
  const mountedRef = useRef(true);
  const startingRef = useRef(false);
  const lifecycleTokenRef = useRef(0);
  const pendingRequestRef = useRef<PendingAttempt | null>(null);
  const stopPromisesRef = useRef(new Set<Promise<unknown>>());
  const stopSentRef = useRef(new Set<WindowPreviewSessionId>());
  const [controlRequesting, setControlRequesting] = useState(false);
  const controlRequestingRef = useRef(false);
  const [controlReleasing, setControlReleasing] = useState(false);
  const controlReleasingRef = useRef(false);
  const [controlFailure, setControlFailure] = useState<WindowPreviewViewerFailure | null>(null);
  const controlRequestTokenRef = useRef(0);
  const controlLeaseKeyRef = useRef<string | null>(null);
  const nextInputSeqRef = useRef(0);

  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const permission: WindowPreviewPermission = sessionDeniesScope(
    sessionResult,
    AuthDesktopPreviewViewScope,
  )
    ? "denied"
    : sessionHasScope(sessionResult, AuthDesktopPreviewViewScope)
      ? "granted"
      : "unknown";
  const canControl =
    !sessionDeniesScope(sessionResult, AuthDesktopPreviewControlScope) &&
    sessionHasScope(sessionResult, AuthDesktopPreviewControlScope);
  const capabilityQuery = useEnvironmentQuery(
    windowPreviewEnvironment.capabilities({ environmentId, input: { projectId } }),
  );
  const refreshSessionState = useAtomRefresh(environmentSession.sessionStateAtom(environmentId));

  const capability: WindowPreviewCapabilityState =
    capabilityQuery.data !== null
      ? { kind: "loaded", capabilities: capabilityQuery.data }
      : capabilityQuery.failure !== null
        ? { kind: "failed", failure: classifyWindowPreviewError(capabilityQuery.failure) }
        : { kind: "loading" };
  const gate = evaluateWindowPreviewGate({ permission, capability });
  const media = windowPreviewMediaPlan(state);

  const releaseControlLease = async (
    sessionId: WindowPreviewSessionId,
    controlLeaseId: WindowPreviewControlLeaseId,
  ): Promise<void> => {
    await runAtomCommand(
      appAtomRegistry,
      windowPreviewEnvironment.releaseControl,
      { environmentId, input: { sessionId, controlLeaseId } },
      { label: "window preview release control", reportFailure: false },
    ).catch(() => null);
  };

  const stopSessionById = (sessionId: WindowPreviewSessionId): Promise<void> => {
    if (stopSentRef.current.has(sessionId)) return Promise.resolve();
    stopSentRef.current.add(sessionId);
    const settled = (async () => {
      const current = stateRef.current;
      if (current.session?.sessionId === sessionId && current.session.control !== undefined) {
        await releaseControlLease(sessionId, current.session.control.controlLeaseId);
      }
      await runAtomCommand(
        appAtomRegistry,
        windowPreviewEnvironment.stop,
        { environmentId, input: { sessionId } },
        { label: "window preview stop", reportFailure: false },
      ).catch(() => null);
    })();
    stopPromisesRef.current.add(settled);
    void settled.finally(() => {
      stopPromisesRef.current.delete(settled);
    });
    return settled;
  };

  const applyState = (next: WindowPreviewViewerState) => {
    const previous = stateRef.current;
    if (next === previous) return;
    const leaseSession = next.session;
    const leaseKey =
      leaseSession === null || leaseSession.control === undefined
        ? null
        : `${leaseSession.sessionId}:${leaseSession.epoch}:${leaseSession.control.controlLeaseId}`;
    const newAttempt = next.attempt !== previous.attempt;
    if (newAttempt) {
      controlRequestTokenRef.current += 1;
      controlRequestingRef.current = false;
      if (mountedRef.current) setControlRequesting(false);
    }
    if (newAttempt || leaseKey !== controlLeaseKeyRef.current) {
      const wasReleasing = controlReleasingRef.current;
      controlLeaseKeyRef.current = leaseKey;
      nextInputSeqRef.current = 0;
      controlReleasingRef.current = false;
      if (mountedRef.current) setControlReleasing(false);
      if (newAttempt || leaseKey !== null) {
        if (mountedRef.current) setControlFailure(null);
      } else {
        const ended = windowPreviewControlEndedFailure({
          previous,
          next,
          releasing: wasReleasing,
        });
        if (ended !== null) {
          if (mountedRef.current) setControlFailure(ended);
        }
      }
    }
    stateRef.current = next;
    if (mountedRef.current) setState(next);
    if (next.phase !== previous.phase && (next.phase === "ended" || next.phase === "failed")) {
      webViewRef.current?.stop();
    }
    if (windowPreviewShouldStopSession(next) && next.session !== null) {
      void stopSessionById(next.session.sessionId);
    }
  };

  const requestControl = () => {
    const current = stateRef.current;
    const session = current.session;
    if (
      session === null ||
      session.state !== "viewing" ||
      session.epoch === 0 ||
      current.phase !== "viewing" ||
      !session.controlAllowed ||
      !canControl ||
      session.control !== undefined ||
      controlRequestingRef.current ||
      controlReleasingRef.current
    ) {
      return;
    }
    const token = ++controlRequestTokenRef.current;
    controlRequestingRef.current = true;
    setControlRequesting(true);
    setControlFailure(null);
    void (async () => {
      const result = await runAtomCommand(
        appAtomRegistry,
        windowPreviewEnvironment.requestControl,
        {
          environmentId,
          input: { sessionId: session.sessionId, epoch: session.epoch },
        },
        { label: "window preview request control", reportFailure: false },
      ).catch(() => null);
      const stillWanted =
        controlRequestTokenRef.current === token &&
        mountedRef.current &&
        stateRef.current.session?.sessionId === session.sessionId &&
        stateRef.current.session.epoch === session.epoch &&
        !stateRef.current.stopRequested &&
        stateRef.current.phase !== "ended" &&
        stateRef.current.phase !== "failed";
      if (controlRequestTokenRef.current === token) {
        controlRequestingRef.current = false;
        if (mountedRef.current) setControlRequesting(false);
      }
      if (result !== null && result._tag === "Success") {
        if (!stillWanted) {
          await releaseControlLease(session.sessionId, result.value.controlLeaseId);
        }
        return;
      }
      if (!stillWanted || result === null || isAtomCommandInterrupted(result)) return;
      const failure: WindowPreviewViewerFailure = isAtomCommandOutcomeUnknown(result)
        ? { kind: "connection", reason: "dropped" }
        : classifyWindowPreviewError(squashAtomCommandFailure(result));
      if (mountedRef.current) setControlFailure(failure);
    })();
  };

  const autoControlSession = useRef<string | null>(null);
  const startControl = useEffectEvent(requestControl);
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- acquire the remote lease once after the first frame, never on release or resume
  useEffect(() => {
    const session = state.session;
    if (
      !focused ||
      !foreground ||
      !canControl ||
      state.phase !== "viewing" ||
      state.firstFrameAtMs === null ||
      session?.state !== "viewing" ||
      !session.controlAllowed ||
      autoControlSession.current === session.sessionId
    )
      return;
    autoControlSession.current = session.sessionId;
    if (session.control === undefined) startControl();
  }, [focused, foreground, canControl, state.phase, state.firstFrameAtMs, state.session]);

  const releaseControl = () => {
    const current = stateRef.current;
    const session = current.session;
    const lease = session?.control;
    if (session === null || lease === undefined || controlReleasingRef.current) return;
    controlRequestTokenRef.current += 1;
    controlReleasingRef.current = true;
    setControlReleasing(true);
    void (async () => {
      await releaseControlLease(session.sessionId, lease.controlLeaseId);
      if (!mountedRef.current) return;
      controlReleasingRef.current = false;
      setControlReleasing(false);
    })();
  };

  const sendInput = (event: WindowPreviewInputEvent): boolean => {
    const current = stateRef.current;
    const session = current.session;
    const lease = session?.control;
    if (
      session === null ||
      lease === undefined ||
      current.phase !== "viewing" ||
      session.state !== "viewing" ||
      current.stopRequested ||
      !mountedRef.current ||
      controlReleasingRef.current ||
      lease.geometryVersion !== session.geometry?.version
    ) {
      return false;
    }
    const seq = nextInputSeqRef.current;
    nextInputSeqRef.current += 1;
    const input = {
      sessionId: session.sessionId,
      epoch: session.epoch,
      controlLeaseId: lease.controlLeaseId,
      geometryVersion: lease.geometryVersion,
      seq,
      event,
    } satisfies WindowPreviewInput;
    void runAtomCommand(
      appAtomRegistry,
      windowPreviewEnvironment.input,
      { environmentId, input },
      { label: "window preview input", reportFailure: false },
    )
      .then((result) => {
        if (result === null || result._tag === "Success" || isAtomCommandInterrupted(result)) {
          return;
        }
        const now = stateRef.current;
        if (
          now.session?.sessionId !== session.sessionId ||
          now.session.control?.controlLeaseId !== lease.controlLeaseId
        ) {
          return;
        }
        const failure: WindowPreviewViewerFailure = isAtomCommandOutcomeUnknown(result)
          ? { kind: "connection", reason: "dropped" }
          : classifyWindowPreviewError(squashAtomCommandFailure(result));
        if (mountedRef.current) setControlFailure(failure);
      })
      .catch(() => undefined);
    return true;
  };

  const sendSignal = async (input: WindowPreviewSignalInput) => {
    const result = await runAtomCommand(
      appAtomRegistry,
      windowPreviewEnvironment.signal,
      { environmentId, input },
      { label: "window preview signal", reportFailure: false },
    ).catch(() => null);
    if (result === null) return;
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const current = stateRef.current;
    if (current.session?.sessionId !== input.sessionId || current.session.epoch !== input.epoch) {
      return;
    }
    if (
      current.phase !== "connecting" &&
      current.phase !== "viewing" &&
      current.phase !== "paused"
    ) {
      return;
    }
    const failure = classifyWindowPreviewSignalError(squashAtomCommandFailure(result));
    applyState(reduceWindowPreviewViewer(current, { type: "failure", failure }, Date.now()));
  };

  const launchRequest = (requestId: string, attempt: number) => {
    const pending: PendingAttempt = {
      requestId,
      attempt,
      stopWhenSettled: false,
      promise: Promise.resolve(),
    };
    pendingRequestRef.current = pending;
    const runRequest = async () => {
      const result = await runAtomCommand(
        appAtomRegistry,
        windowPreviewEnvironment.request,
        {
          environmentId,
          input: {
            projectId,
            ...(threadId === null ? {} : { threadId }),
            requestId: WindowPreviewRequestId.make(requestId),
          },
        },
        { label: "window preview request", reportFailure: false },
      ).catch(() => null);
      if (result === null) {
        const current = stateRef.current;
        if (!pending.stopWhenSettled && current.requestId === requestId && !current.stopRequested) {
          applyState(
            reduceWindowPreviewViewer(
              current,
              { type: "failure", failure: { kind: "request", reason: "internal_error" } },
              Date.now(),
            ),
          );
        }
        return;
      }
      const current = stateRef.current;
      const stale =
        pending.stopWhenSettled || current.requestId !== requestId || current.stopRequested;
      if (result._tag === "Success") {
        if (stale) {
          if (result.value.state !== "ended") await stopSessionById(result.value.sessionId);
          return;
        }
        applyState(
          reduceWindowPreviewViewer(
            current,
            { type: "request/success", session: result.value },
            Date.now(),
          ),
        );
        return;
      }
      if (stale || isAtomCommandInterrupted(result)) return;
      const failure: WindowPreviewViewerFailure = isAtomCommandOutcomeUnknown(result)
        ? { kind: "connection", reason: "dropped" }
        : classifyWindowPreviewError(squashAtomCommandFailure(result));
      applyState(reduceWindowPreviewViewer(current, { type: "failure", failure }, Date.now()));
    };
    const clearPending = () => {
      if (pendingRequestRef.current === pending) pendingRequestRef.current = null;
    };
    pending.promise = runRequest().then(clearPending, clearPending);
  };

  const startAttempt = async () => {
    if (startingRef.current) return;
    startingRef.current = true;
    const token = ++lifecycleTokenRef.current;
    const runAttempt = async () => {
      const pending = pendingRequestRef.current;
      pendingRequestRef.current = null;
      if (pending !== null) {
        pending.stopWhenSettled = true;
        await pending.promise;
      }
      if (!mountedRef.current || lifecycleTokenRef.current !== token) return;
      await Promise.all(stopPromisesRef.current);
      if (!mountedRef.current || lifecycleTokenRef.current !== token) return;
      const current = stateRef.current;
      if (current.session !== null && current.session.state !== "ended") {
        await stopSessionById(current.session.sessionId);
        if (!mountedRef.current || lifecycleTokenRef.current !== token) return;
      }
      const requestId = uuidv4();
      applyState(
        reduceWindowPreviewViewer(
          stateRef.current,
          { type: "request/start", requestId },
          Date.now(),
        ),
      );
      launchRequest(requestId, stateRef.current.attempt);
    };
    await runAttempt().then(
      () => {
        startingRef.current = false;
      },
      () => {
        startingRef.current = false;
        const current = stateRef.current;
        if (
          mountedRef.current &&
          lifecycleTokenRef.current === token &&
          !current.stopRequested &&
          current.phase !== "ended" &&
          current.phase !== "failed"
        ) {
          applyState(
            reduceWindowPreviewViewer(
              current,
              { type: "failure", failure: { kind: "request", reason: "internal_error" } },
              Date.now(),
            ),
          );
        }
      },
    );
  };

  const stopActiveSession = () => {
    const current = stateRef.current;
    if (
      !windowPreviewHasActiveWork(current) &&
      pendingRequestRef.current === null &&
      !startingRef.current
    ) {
      return;
    }
    lifecycleTokenRef.current += 1;
    controlRequestTokenRef.current += 1;
    controlRequestingRef.current = false;
    setControlRequesting(false);
    if (pendingRequestRef.current !== null) pendingRequestRef.current.stopWhenSettled = true;
    applyState(reduceWindowPreviewViewer(current, { type: "stop" }, Date.now()));
  };

  const handleOffer = (epoch: number, attempt: number, sdp: string) => {
    const prepared = prepareViewerSignal(
      stateRef.current,
      { type: "offer", sdp },
      { epoch, attempt },
    );
    if (prepared === null) return;
    applyState(prepared.state);
    void sendSignal(prepared.input);
  };

  const handleFirstFrame = (epoch: number, attempt: number) => {
    applyState(
      reduceWindowPreviewViewer(
        stateRef.current,
        { type: "media/first-frame", source: { epoch, attempt } },
        Date.now(),
      ),
    );
  };

  const handleMediaError = (epoch: number, attempt: number, code: WindowPreviewStreamErrorCode) => {
    applyState(
      reduceWindowPreviewViewer(
        stateRef.current,
        {
          type: "media/error",
          source: { epoch, attempt },
          code: code as WindowPreviewMediaErrorCode,
        },
        Date.now(),
      ),
    );
  };

  const handleStreamEvent = useEffectEvent((event: WindowPreviewStreamEvent) => {
    const current = stateRef.current;
    if (event.type === "state") {
      applyState(
        reduceWindowPreviewViewer(
          current,
          { type: "session/state", session: event.session },
          Date.now(),
        ),
      );
      return;
    }
    const outcome = acceptHostSignal(current, event, Date.now());
    if (!outcome.accepted) return;
    const signal = event.signal;
    if (signal.type === "answer") {
      webViewRef.current?.answer({ epoch: event.epoch, sdp: signal.sdp });
    } else if (signal.type === "ice") {
      webViewRef.current?.ice({ epoch: event.epoch, candidate: signal.candidate });
    } else {
      webViewRef.current?.reject({ epoch: event.epoch, reason: signal.reason });
    }
    applyState(outcome.state);
  });

  const handleStreamFailure = useEffectEvent((cause: Cause.Cause<unknown>) => {
    if (Cause.hasInterruptsOnly(cause)) return;
    const current = stateRef.current;
    if (current.phase === "ended" || current.phase === "failed" || current.session === null) return;
    const failure = classifyWindowPreviewError(Cause.squash(cause));
    applyState(reduceWindowPreviewViewer(current, { type: "failure", failure }, Date.now()));
  });

  const sessionId =
    state.phase === "ended" || state.phase === "failed" ? null : (state.session?.sessionId ?? null);
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- keeps one server session stream open while a preview session is active
  useEffect(() => {
    if (sessionId === null) return;
    const atom = windowPreviewEnvironment.subscribe({
      environmentId,
      input: { sessionId },
    });
    return appAtomRegistry.subscribe(
      atom,
      (result) => {
        if (AsyncResult.isSuccess(result)) {
          handleStreamEvent(result.value);
        } else if (AsyncResult.isFailure(result) && !result.waiting) {
          handleStreamFailure(result.cause);
        }
      },
      { immediate: true },
    );
  }, [environmentId, sessionId]);

  const stopForLifecycle = useEffectEvent(() => {
    stopActiveSession();
  });
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- releases the remote capture and local video when the app backgrounds or the route loses focus
  useEffect(() => {
    if (focused && foreground) return;
    stopForLifecycle();
  }, [focused, foreground]);

  const stopForUnmount = useEffectEvent(() => {
    lifecycleTokenRef.current += 1;
    controlRequestTokenRef.current += 1;
    controlRequestingRef.current = false;
    controlReleasingRef.current = false;
    const current = stateRef.current;
    if (pendingRequestRef.current !== null) pendingRequestRef.current.stopWhenSettled = true;
    webViewRef.current?.stop();
    if (current.session !== null && current.session.state !== "ended") {
      void stopSessionById(current.session.sessionId);
    }
  });
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- sends the stop RPC and releases the WebView when the route unmounts
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopForUnmount();
    };
  }, []);

  const stopForGate = useEffectEvent(() => {
    stopActiveSession();
  });
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- releases an active session when capability or permission gates stop passing while mounted
  useEffect(() => {
    if (gate.kind === "ready") return;
    stopForGate();
  }, [gate.kind]);

  const startFromGate = useEffectEvent(() => {
    void startAttempt();
  });
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- asks the host for approval once the gates pass while the viewer is visible and idle
  useEffect(() => {
    if (gate.kind !== "ready" || !focused || !foreground) return;
    if (stateRef.current.phase !== "idle") return;
    startFromGate();
  }, [gate.kind, focused, foreground]);

  const retryRecompiling = useEffectEvent(() => {
    void startAttempt();
  });
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- mirrors one bounded automatic recompile recovery episode into the UI across transient request failures
  useEffect(() => {
    let active = false;
    let keepBudget = false;
    const retryUntil = recompilingRetryUntilRef.current;
    const withinBudget = retryUntil !== null && Date.now() < retryUntil;
    if (focused && foreground) {
      if (gate.kind === "ready") {
        const recompileEnded =
          (state.phase === "ended" || state.phase === "requesting") &&
          state.ended?.reason === "recompiling" &&
          !state.ended.locallyRequested;
        if (recompileEnded) {
          recompilingRetryUntilRef.current ??=
            Date.now() + WINDOW_PREVIEW_RECOMPILING_RECOVERY_WINDOW_MS;
          active = true;
        } else if (state.phase === "requesting" && withinBudget) {
          active = true;
        } else if (
          state.phase === "ended" &&
          state.ended?.reason === "viewer_disconnected" &&
          !state.ended.locallyRequested &&
          withinBudget
        ) {
          active = true;
        } else if (
          state.phase === "failed" &&
          isWindowPreviewTransientRecoveryFailure(state.failure)
        ) {
          active = withinBudget;
        } else if (
          (state.phase === "waiting_for_approval" || state.phase === "connecting") &&
          withinBudget
        ) {
          keepBudget = true;
        }
      } else if ((gate.kind === "checking" || gate.kind === "failed") && withinBudget) {
        // An environment reconnect briefly takes the gate off ready; keep an existing bounded episode.
        active = true;
        keepBudget = true;
      }
    }
    if (!active && !keepBudget) recompilingRetryUntilRef.current = null;
    setRecompilingRecovery(active);
  }, [
    gate.kind,
    focused,
    foreground,
    state.phase,
    state.ended?.reason,
    state.ended?.locallyRequested,
    state.failure,
  ]);
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- automatically retries a recompiling preview or transient request failure on a timer while the viewer stays focused and foregrounded
  useEffect(() => {
    if (!recompilingRecovery || gate.kind !== "ready" || !focused || !foreground) {
      return;
    }
    const retryUntil = recompilingRetryUntilRef.current;
    if (retryUntil === null || Date.now() >= retryUntil) return;
    const recompileEnded =
      (state.phase === "ended" || state.phase === "requesting") &&
      state.ended?.reason === "recompiling" &&
      !state.ended.locallyRequested;
    const transientFailure =
      state.phase === "failed" && isWindowPreviewTransientRecoveryFailure(state.failure);
    const disconnectedDuringRecovery =
      state.phase === "ended" &&
      state.ended?.reason === "viewer_disconnected" &&
      !state.ended.locallyRequested;
    if (!recompileEnded && !transientFailure && !disconnectedDuringRecovery) return;
    const timer = setTimeout(() => {
      retryRecompiling();
    }, RECOMPILING_RETRY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [
    recompilingRecovery,
    gate.kind,
    focused,
    foreground,
    state.phase,
    state.ended?.reason,
    state.ended?.locallyRequested,
    state.failure,
  ]);

  const mediaPaused = media?.paused ?? false;
  const mediaKey = media?.key ?? null;
  const pausedAppliedRef = useRef(false);
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- pauses and resumes the packaged video element as the session enters and leaves the paused phase
  useEffect(() => {
    if (mediaKey === null) {
      pausedAppliedRef.current = false;
      return;
    }
    if (!mediaPaused && !pausedAppliedRef.current) return;
    webViewRef.current?.setPaused(mediaPaused);
    pausedAppliedRef.current = mediaPaused;
  }, [mediaKey, mediaPaused]);

  const retry = () => {
    if (gate.kind !== "ready") return;
    void startAttempt();
  };
  const exit = () => {
    stopActiveSession();
    onExit();
  };
  const refreshGate = () => {
    refreshSessionState();
    capabilityQuery.refresh();
  };

  return {
    gate,
    state,
    media,
    canControl,
    controlRequesting,
    controlReleasing,
    recompilingRecovery,
    controlFailure,
    requestControl,
    releaseControl,
    sendInput,
    attachWebView,
    onOffer: (sdp) => {
      if (media !== null) handleOffer(media.epoch, media.attempt, sdp);
    },
    onFirstFrame: () => {
      if (media !== null) handleFirstFrame(media.epoch, media.attempt);
    },
    onError: (code) => {
      if (media !== null) handleMediaError(media.epoch, media.attempt, code);
    },
    retry,
    exit,
    refreshGate,
  };
}
