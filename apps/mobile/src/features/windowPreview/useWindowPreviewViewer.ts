import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  acceptHostSignal,
  classifyWindowPreviewError,
  classifyWindowPreviewSignalError,
  evaluateWindowPreviewGate,
  initialWindowPreviewViewerState,
  prepareViewerSignal,
  reduceWindowPreviewViewer,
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
} from "@t3tools/client-runtime/windowPreview/viewer";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import {
  AuthDesktopPreviewViewScope,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  WindowPreviewRequestId,
  type WindowPreviewSessionId,
  type WindowPreviewSignalInput,
  type WindowPreviewStreamEvent,
} from "@t3tools/contracts";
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

  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const permission: WindowPreviewPermission = sessionDeniesScope(
    sessionResult,
    AuthDesktopPreviewViewScope,
  )
    ? "denied"
    : sessionHasScope(sessionResult, AuthDesktopPreviewViewScope)
      ? "granted"
      : "unknown";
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

  const stopSessionById = (sessionId: WindowPreviewSessionId): Promise<void> => {
    if (stopSentRef.current.has(sessionId)) return Promise.resolve();
    stopSentRef.current.add(sessionId);
    const settled = runAtomCommand(
      appAtomRegistry,
      windowPreviewEnvironment.stop,
      { environmentId, input: { sessionId } },
      { label: "window preview stop", reportFailure: false },
    ).then(
      () => undefined,
      () => undefined,
    );
    stopPromisesRef.current.add(settled);
    void settled.finally(() => {
      stopPromisesRef.current.delete(settled);
    });
    return settled;
  };

  const applyState = (next: WindowPreviewViewerState) => {
    const previous = stateRef.current;
    if (next === previous) return;
    stateRef.current = next;
    if (mountedRef.current) setState(next);
    if (next.phase !== previous.phase && (next.phase === "ended" || next.phase === "failed")) {
      webViewRef.current?.stop();
    }
    if (windowPreviewShouldStopSession(next) && next.session !== null) {
      void stopSessionById(next.session.sessionId);
    }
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps one server session stream open while a preview session is active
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the remote capture and local video when the app backgrounds or the route loses focus
  useEffect(() => {
    if (focused && foreground) return;
    stopForLifecycle();
  }, [focused, foreground]);

  const stopForUnmount = useEffectEvent(() => {
    lifecycleTokenRef.current += 1;
    const current = stateRef.current;
    if (pendingRequestRef.current !== null) pendingRequestRef.current.stopWhenSettled = true;
    webViewRef.current?.stop();
    if (current.session !== null && current.session.state !== "ended") {
      void stopSessionById(current.session.sessionId);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the stop RPC and releases the WebView when the route unmounts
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases an active session when capability or permission gates stop passing while mounted
  useEffect(() => {
    if (gate.kind === "ready") return;
    stopForGate();
  }, [gate.kind]);

  const startFromGate = useEffectEvent(() => {
    void startAttempt();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host for approval once the gates pass while the viewer is visible and idle
  useEffect(() => {
    if (gate.kind !== "ready" || !focused || !foreground) return;
    if (stateRef.current.phase !== "idle") return;
    startFromGate();
  }, [gate.kind, focused, foreground]);

  const mediaPaused = media?.paused ?? false;
  const mediaKey = media?.key ?? null;
  const pausedAppliedRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pauses and resumes the packaged video element as the session enters and leaves the paused phase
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
