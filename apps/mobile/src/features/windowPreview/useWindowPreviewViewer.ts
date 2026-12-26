import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  queuePreviewInput,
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
  AuthTerminalOperateScope,
  AuthDesktopPreviewLaunchScope,
  AuthDesktopPreviewControlScope,
  AuthDesktopPreviewViewScope,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  type WindowPreviewControlLeaseId,
  type WindowPreviewInput,
  type WindowPreviewInputEvent,
  WindowPreviewRequestId,
  type WindowPreviewPolicy,
  type WindowPreviewSessionId,
  type WindowPreviewSignalInput,
  type WindowPreviewStreamEvent,
} from "@aicodev/contracts";
import * as DateTime from "effect/DateTime";
import type { NetworkSample } from "@aicodev/client-runtime/windowPreview/network";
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
  readonly canLaunch: boolean;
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
  readonly onNetwork: (sample: NetworkSample) => void;
  readonly recovery: number | null;
  readonly switchingPolicy: boolean;
  readonly reminder: "control" | "view" | null;
  readonly renew: () => void;
  readonly keep: () => void;
  readonly ready: boolean;
  readonly switchPolicy: (value: WindowPreviewPolicy | undefined) => void;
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
  const policyRef = useRef<WindowPreviewPolicy | undefined>(undefined);
  const keepRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [recovery, setRecovery] = useState<number | null>(null);
  const [switchingPolicy, setSwitchingPolicy] = useState(false);
  const [reminder, setReminder] = useState<"control" | "view" | null>(null);
  const link = useRef({
    epoch: 0,
    at: 0,
    route: "…" as NetworkSample["route"],
    width: 0,
    height: 0,
  });
  const confirmed = useRef(0);
  const offset = useRef(0);
  const resumeUntil = useRef(0);
  const recovering = useRef<{
    until: number;
    next: number;
    tries: number;
    waiting: number;
    forceRestart: boolean;
  } | null>(null);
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
  const pendingInputs = useRef<WindowPreviewInput[]>([]);
  const nextInputSeqRef = useRef(0);
  const retainFailureRef = useRef(false);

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
        {
          environmentId,
          input: {
            sessionId,
            ...(keepRef.current || retainFailureRef.current ? { keepDevelopment: true } : {}),
          },
        },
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
    if (leaseSession?.serverTime !== undefined && leaseSession !== previous.session)
      offset.current = leaseSession.serverTime - Date.now();
    if (newAttempt || next.phase === "ended" || next.phase === "failed") {
      recovering.current = null;
      resumeUntil.current = 0;
      if (mountedRef.current) setRecovery(null);
      if (mountedRef.current) setSwitchingPolicy(false);
    }
    if (newAttempt) retainFailureRef.current = false;
    if (
      newAttempt ||
      leaseSession?.epoch !== previous.session?.epoch ||
      leaseSession?.geometry?.version !== previous.session?.geometry?.version ||
      next.phase !== "viewing"
    ) {
      confirmed.current = 0;
      link.current.at = 0;
      if (mountedRef.current) setReady(false);
    }
    if (newAttempt) {
      controlRequestTokenRef.current += 1;
      controlRequestingRef.current = false;
      if (mountedRef.current) setControlRequesting(false);
    }
    if (newAttempt || leaseKey !== controlLeaseKeyRef.current) {
      const wasReleasing = controlReleasingRef.current;
      controlLeaseKeyRef.current = leaseKey;
      pendingInputs.current = [];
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
      (session.resumable && (!confirmed.current || recovering.current)) ||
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
      (state.session?.resumable && !ready) ||
      state.phase !== "viewing" ||
      state.firstFrameAtMs === null ||
      session?.state !== "viewing" ||
      !session.controlAllowed ||
      autoControlSession.current === session.sessionId
    )
      return;
    autoControlSession.current = session.sessionId;
    if (session.control === undefined) startControl();
  }, [ready, focused, foreground, canControl, state.phase, state.firstFrameAtMs, state.session]);

  const releaseControl = () => {
    const current = stateRef.current;
    const session = current.session;
    const lease = session?.control;
    if (session === null || lease === undefined || controlReleasingRef.current) return;
    controlRequestTokenRef.current += 1;
    pendingInputs.current = [];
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
      (session.resumable &&
        (session.disconnected === true ||
          recovering.current !== null ||
          Date.now() - confirmed.current > 2900 ||
          Date.now() - link.current.at > 2900 ||
          Date.now() + offset.current >= DateTime.toEpochMillis(lease.expiresAt))) ||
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
    const queue = pendingInputs.current;
    const first = queue.length === 0;
    if (!queuePreviewInput(queue, input)) {
      releaseControl();
      return false;
    }
    if (!first) return true;
    const drain = async () => {
      while (queue.length && pendingInputs.current === queue && mountedRef.current) {
        const item = queue[0]!;
        if (
          recovering.current ||
          stateRef.current.stopRequested ||
          stateRef.current.phase !== "viewing" ||
          stateRef.current.session?.sessionId !== session.sessionId ||
          stateRef.current.session?.epoch !== session.epoch ||
          stateRef.current.session?.control?.controlLeaseId !== lease.controlLeaseId ||
          (session.resumable &&
            (stateRef.current.session?.disconnected === true ||
              Date.now() - confirmed.current > 2900 ||
              Date.now() - link.current.at > 2900))
        ) {
          releaseControl();
          return;
        }
        const result = await runAtomCommand(
          appAtomRegistry,
          windowPreviewEnvironment.input,
          { environmentId, input: item },
          { label: "window preview input", reportFailure: false },
        ).catch(() => null);
        if (queue !== pendingInputs.current || !mountedRef.current) return;
        queue.shift();
        if (result?._tag === "Success") continue;
        if (result === null || isAtomCommandInterrupted(result)) {
          releaseControl();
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
        releaseControl();
        return;
      }
    };
    void drain();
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
            ...(policyRef.current ? { policy: policyRef.current } : {}),
            resumable: true,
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

  const action = async (signal: WindowPreviewSignalInput["signal"]) => {
    const current = stateRef.current;
    if (!current.session?.resumable || current.stopRequested || !mountedRef.current)
      return { ok: false as const, failure: undefined };
    const prepared = prepareViewerSignal(current, signal, {
      epoch: current.session.epoch,
      attempt: current.attempt,
    });
    if (!prepared) return { ok: false as const, failure: undefined };
    applyState(prepared.state);
    const result = await runAtomCommand(
      appAtomRegistry,
      windowPreviewEnvironment.signal,
      { environmentId, input: prepared.input },
      { label: "window preview media", reportFailure: false },
    ).catch(() => null);
    if (result?._tag === "Success") return { ok: true as const };
    if (result === null || isAtomCommandInterrupted(result))
      return { ok: false as const, failure: undefined };
    return {
      ok: false as const,
      failure: isAtomCommandOutcomeUnknown(result)
        ? ({ kind: "connection", reason: "dropped" } as const)
        : classifyWindowPreviewError(squashAtomCommandFailure(result)),
    };
  };
  const requestRecoveryRestart = (
    entry: NonNullable<typeof recovering.current>,
    sentEpoch: number,
    now: number,
  ) => {
    const session = stateRef.current.session;
    if (session === null) return;
    entry.waiting = sentEpoch;
    entry.forceRestart = false;
    entry.tries += 1;
    entry.next = now + 8000;
    appAtomRegistry.refresh(
      windowPreviewEnvironment.subscribe({
        environmentId,
        input: { sessionId: session.sessionId },
      }),
    );
    void action({
      type: "restart",
      ...(policyRef.current ? { policy: policyRef.current } : {}),
    }).then((result) => {
      if (result.ok || recovering.current !== entry || !mountedRef.current) return;
      if (stateRef.current.session?.epoch !== sentEpoch) return;
      if (result.failure?.kind === "request" && result.failure.reason === "stale_epoch") {
        entry.waiting = 0;
        entry.forceRestart = true;
        entry.tries = Math.max(0, entry.tries - 1);
        entry.next = Date.now() + 300;
        return;
      }
      if (result.failure === undefined || result.failure.kind === "connection") {
        entry.waiting = 0;
        entry.forceRestart = true;
        entry.tries = Math.max(0, entry.tries - 1);
        entry.next = Date.now() + 700;
        return;
      }
      entry.waiting = 0;
    });
  };

  const recover = (manual = false) => {
    const current = stateRef.current;
    const session = current.session;
    if (
      !session?.resumable ||
      !session.epoch ||
      current.stopRequested ||
      !foreground ||
      !focused ||
      !mountedRef.current ||
      session.state === "ended" ||
      session.state === "waiting_for_approval" ||
      session.state === "paused"
    )
      return false;
    if (recovering.current && !manual) return true;
    if (session.control && !controlReleasingRef.current)
      resumeUntil.current = DateTime.toEpochMillis(session.control.expiresAt);
    confirmed.current = 0;
    setReady(false);
    controlRequestTokenRef.current++;
    controlRequestingRef.current = false;
    setControlRequesting(false);
    const now = Date.now();
    const serverRemaining =
      session.recoveryDeadline === undefined
        ? undefined
        : session.recoveryDeadline - (now + offset.current);
    const remaining =
      serverRemaining === undefined
        ? 20000
        : Math.max(0, Math.min(20000, Math.max(0, serverRemaining)));
    if (recovering.current) {
      if (manual) {
        recovering.current.next = now + 250;
        recovering.current.waiting = 0;
        recovering.current.forceRestart = true;
      }
    } else {
      recovering.current = {
        until: now + remaining,
        next: manual ? now + 250 : now + 3000,
        tries: 0,
        waiting: 0,
        forceRestart: manual,
      };
      setRecovery(Math.max(1, Math.ceil(remaining / 1000)));
      if (manual && mountedRef.current) setSwitchingPolicy(true);
    }
    if (manual && recovering.current && mountedRef.current) setSwitchingPolicy(true);
    pendingInputs.current = [];
    void action({ type: "recovering" });
    if (manual && recovering.current) {
      // A manual policy switch must advance the server epoch immediately; waiting for the next
      // timer tick lets an in-flight frame acknowledgement from the old stream cancel recovery.
      requestRecoveryRestart(recovering.current, session.epoch, now);
    }
    return true;
  };
  const tick = useEffectEvent(() => {
    const current = stateRef.current;
    const session = current.session;
    if (
      !mountedRef.current ||
      !focused ||
      !foreground ||
      !session?.resumable ||
      !session.epoch ||
      session.state === "ended" ||
      current.stopRequested
    )
      return;
    const now = Date.now(),
      serverNow = now + offset.current;
    setReminder(
      DateTime.toEpochMillis(session.expiresAt) - serverNow <= 60000
        ? "view"
        : session.control && DateTime.toEpochMillis(session.control.expiresAt) - serverNow <= 30000
          ? "control"
          : null,
    );
    const sample = link.current;
    const geometry = session.geometry;
    if (
      session.disconnected ||
      (confirmed.current && (now - confirmed.current > 3000 || now - sample.at > 3000))
    )
      recover();
    const entry = recovering.current;
    if (entry) {
      if (session.recoveryDeadline !== undefined) {
        const serverUntil = session.recoveryDeadline - offset.current;
        if (serverUntil > 0 && serverUntil < entry.until) entry.until = serverUntil;
      }
      setRecovery(Math.max(0, Math.ceil((entry.until - Date.now()) / 1000)));
      if (now >= entry.until) {
        if (session.launched) retainFailureRef.current = true;
        if (mountedRef.current) setSwitchingPolicy(false);
        applyState(
          reduceWindowPreviewViewer(
            current,
            { type: "failure", failure: { kind: "connection", reason: "dropped" } },
            now,
          ),
        );
        return;
      }
      if (entry.waiting !== 0 && entry.waiting !== session.epoch) entry.waiting = 0;
      if (now >= entry.next) {
        const sendRestart = () => requestRecoveryRestart(entry, session.epoch, now);
        if (entry.forceRestart) {
          sendRestart();
          return;
        }
        if (entry.tries < 2 && entry.waiting === 0) {
          if (entry.tries === 0 && current.firstFrameAtMs !== null && webViewRef.current) {
            entry.tries = 1;
            entry.next = now + 8000;
            sample.at = 0;
            webViewRef.current.restartIce();
            return;
          }
          sendRestart();
          return;
        }
      }
      if (entry.waiting === session.epoch) return;
    }
    if (
      session.disconnected ||
      session.state !== "viewing" ||
      !geometry ||
      current.firstFrameAtMs === null ||
      sample.epoch !== session.epoch ||
      now - sample.at > 2500 ||
      !sample.at ||
      now - confirmed.current < 1200
    )
      return;
    if (
      !sample.width ||
      !sample.height ||
      Math.abs((sample.width * geometry.heightPx) / (sample.height * geometry.widthPx) - 1) > 0.025
    )
      return;
    void action({ type: "frame", geometryVersion: geometry.version, route: sample.route }).then(
      (result) => {
        const latest = stateRef.current.session;
        if (
          !result.ok ||
          !mountedRef.current ||
          latest?.sessionId !== session.sessionId ||
          latest.epoch !== session.epoch ||
          latest.state !== "viewing" ||
          latest.geometry?.version !== geometry.version ||
          recovering.current !== entry ||
          Date.now() - now > 1600 ||
          now <= confirmed.current
        )
          return;
        confirmed.current = now;
        setReady(true);
        setRecovery(null);
        setSwitchingPolicy(false);
        recovering.current = null;
        if (resumeUntil.current && !latest.control) {
          if (resumeUntil.current > Date.now() + offset.current) requestControl();
          resumeUntil.current = 0;
        }
      },
    );
  });
  const handleMediaError = (epoch: number, attempt: number, code: WindowPreviewStreamErrorCode) => {
    if (
      stateRef.current.session?.epoch === epoch &&
      stateRef.current.attempt === attempt &&
      recover()
    )
      return;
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
    if (failure.kind === "connection" && recover()) return;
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

  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- maintain the server-side frame lease while a physical video track is live
  useEffect(() => {
    if (!sessionId || !state.session?.resumable) return;
    const timer = setInterval(() => tick(), 500);
    return () => clearInterval(timer);
  }, [sessionId, state.session?.resumable]);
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
    if ((gate.kind === "checking" || gate.kind === "failed") && recover()) return;
    stopActiveSession();
  });
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- releases an active session when capability or permission gates stop passing while mounted
  useEffect(() => {
    if (gate.kind === "ready") return;
    stopForGate();
  }, [gate.kind]);

  const retryGateWhileActive = useEffectEvent(() => {
    refreshSessionState();
    capabilityQuery.refresh();
    if (stateRef.current.phase !== "failed" && !recovering.current) recover();
  });
  // A signaling reconnect can leave the capability query failed even though the media path and
  // the resumable server session are still alive. Keep refreshing the gate until it recovers or
  // the server ends the session; the recovery budget remains authoritative.
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- polls the capability query while a resumable preview survives a signaling reconnect
  useEffect(() => {
    if (
      gate.kind === "ready" ||
      state.session?.resumable !== true ||
      !state.session.epoch ||
      state.phase === "ended"
    )
      return;
    const timer = setInterval(() => retryGateWhileActive(), 1000);
    return () => clearInterval(timer);
  }, [gate.kind, state.session?.resumable, state.session?.epoch, state.phase]);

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
          if (recompilingRetryUntilRef.current === null)
            recompilingRetryUntilRef.current =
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
    canLaunch:
      sessionHasScope(sessionResult, AuthDesktopPreviewLaunchScope) ||
      sessionHasScope(sessionResult, AuthTerminalOperateScope),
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
    ready: !state.session?.resumable || ready,
    reminder,
    recovery,
    switchingPolicy,
    keep: () => {
      keepRef.current = true;
      exit();
    },
    renew: () => {
      if (reminder === "view") void action({ type: "renewView" });
      else if (state.session?.control) {
        resumeUntil.current = DateTime.toEpochMillis(state.session.control.expiresAt);
        releaseControl();
      }
    },
    onNetwork: (sample) => {
      if (!media || stateRef.current.session?.epoch !== media.epoch) return;
      link.current = {
        at: sample.healthy === false ? 0 : Date.now(),
        epoch: media.epoch,
        route: sample.route,
        width: sample.width ?? 0,
        height: sample.height ?? 0,
      };
      if (sample.healthy === false && stateRef.current.phase === "viewing") recover();
    },
    switchPolicy: (value) => {
      policyRef.current = value;
      if (!recover(true)) retry();
    },
    retry,
    exit,
    refreshGate,
  };
}
