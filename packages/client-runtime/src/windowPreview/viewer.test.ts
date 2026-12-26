import { createNetworkSampler } from "./network.ts";
import {
  ProjectId,
  WindowPreviewControlLeaseId,
  WindowPreviewSessionId,
  type WindowPreviewInput,
  type WindowPreviewCapabilities,
  type WindowPreviewControlLease,
  type WindowPreviewReason,
  type WindowPreviewSession,
  type WindowPreviewSignalEvent,
  type WindowPreviewViewerSignal,
} from "@aicodev/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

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
  windowPreviewControlEndedFailure,
  windowPreviewEndedCopyKey,
  windowPreviewErrorCopyKey,
  windowPreviewFailureCopyKey,
  windowPreviewGateCopyKey,
  windowPreviewHasActiveWork,
  windowPreviewHostRejectCopyKey,
  windowPreviewIsLive,
  windowPreviewMediaErrorCopyKey,
  windowPreviewMediaPlan,
  windowPreviewReasonCopyKey,
  windowPreviewShouldStopSession,
  type WindowPreviewViewerState,
} from "./viewer.ts";

const PROJECT_ID = ProjectId.make("project-window-preview");
const SESSION_ID = WindowPreviewSessionId.make("preview-session-1");
const OTHER_SESSION_ID = WindowPreviewSessionId.make("preview-session-2");
const EXPIRES_AT = DateTime.makeUnsafe("2026-12-18T12:00:00.000Z");

const VIEWABLE: WindowPreviewCapabilities = {
  version: 1,
  available: true,
  modes: ["view"],
};

const WINDOW_SOURCE = { label: "Desktop Template" };
const WINDOW_GEOMETRY = { version: 1, widthPx: 800, heightPx: 534 };

function session(overrides: Partial<WindowPreviewSession> = {}): WindowPreviewSession {
  return {
    version: 1,
    sessionId: SESSION_ID,
    projectId: PROJECT_ID,
    mode: "view",
    state: "waiting_for_approval",
    epoch: 0,
    revision: 0,
    expiresAt: EXPIRES_AT,
    controlAllowed: false,
    ...overrides,
  };
}

function approved(overrides: Partial<WindowPreviewSession> = {}): WindowPreviewSession {
  return session({
    state: "connecting",
    epoch: 1,
    revision: 1,
    source: WINDOW_SOURCE,
    geometry: WINDOW_GEOMETRY,
    ...overrides,
  });
}

function signalEvent(
  epoch: number,
  seq: number,
  signal: WindowPreviewSignalEvent["signal"],
): WindowPreviewSignalEvent {
  return { version: 1, type: "signal", sessionId: SESSION_ID, epoch, seq, signal };
}

const OFFER: WindowPreviewViewerSignal = {
  type: "offer",
  sdp: "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n",
};

const T0 = 1_000;

function requesting(): WindowPreviewViewerState {
  return reduceWindowPreviewViewer(
    initialWindowPreviewViewerState(),
    { type: "request/start", requestId: "req-1" },
    T0,
  );
}

function waiting(): WindowPreviewViewerState {
  return reduceWindowPreviewViewer(
    requesting(),
    { type: "request/success", session: session() },
    T0 + 1,
  );
}

function connecting(): WindowPreviewViewerState {
  return reduceWindowPreviewViewer(
    waiting(),
    { type: "session/state", session: approved() },
    T0 + 2,
  );
}

describe("window preview gate", () => {
  it("lets a definitive permission denial win over capability state", () => {
    expect(
      evaluateWindowPreviewGate({ permission: "denied", capability: { kind: "loading" } }),
    ).toEqual({ kind: "permission_required" });
    expect(
      evaluateWindowPreviewGate({
        permission: "denied",
        capability: { kind: "loaded", capabilities: VIEWABLE },
      }),
    ).toEqual({ kind: "permission_required" });
  });

  it("waits for capabilities, maps unavailable hosts, and requires the view mode", () => {
    expect(
      evaluateWindowPreviewGate({ permission: "granted", capability: { kind: "loading" } }),
    ).toEqual({ kind: "checking" });
    expect(
      evaluateWindowPreviewGate({
        permission: "granted",
        capability: { kind: "failed", failure: { kind: "connection", reason: "unavailable" } },
      }),
    ).toEqual({ kind: "failed", failure: { kind: "connection", reason: "unavailable" } });
    expect(
      evaluateWindowPreviewGate({
        permission: "granted",
        capability: {
          kind: "failed",
          failure: { kind: "permission" },
        },
      }),
    ).toEqual({ kind: "permission_required" });
    expect(
      evaluateWindowPreviewGate({
        permission: "granted",
        capability: {
          kind: "loaded",
          capabilities: {
            version: 1,
            available: false,
            modes: ["view"],
            reason: "protocol_unsupported",
          },
        },
      }),
    ).toEqual({ kind: "unavailable", reason: "protocol_unsupported" });
    expect(
      evaluateWindowPreviewGate({
        permission: "granted",
        capability: { kind: "loaded", capabilities: { version: 1, available: true, modes: [] } },
      }),
    ).toEqual({ kind: "unavailable", reason: "protocol_unsupported" });
  });

  it("starts a request while permission is still resolving because the command checks the grant", () => {
    expect(
      evaluateWindowPreviewGate({
        permission: "unknown",
        capability: { kind: "loaded", capabilities: VIEWABLE },
      }),
    ).toEqual({ kind: "ready", capabilities: VIEWABLE });
  });

  it("maps gate outcomes to copy keys", () => {
    expect(windowPreviewGateCopyKey({ kind: "checking" })).toBeNull();
    expect(windowPreviewGateCopyKey({ kind: "ready", capabilities: VIEWABLE })).toBeNull();
    expect(windowPreviewGateCopyKey({ kind: "permission_required" })).toBe("permission_required");
    expect(windowPreviewGateCopyKey({ kind: "unavailable", reason: "host_unavailable" })).toBe(
      "host_unavailable",
    );
    expect(
      windowPreviewGateCopyKey({ kind: "failed", failure: { kind: "request", reason: "busy" } }),
    ).toBe("busy");
  });
});

describe("window preview viewer session lifecycle", () => {
  it("tracks approval, connection, viewing, pause, and first/last frame times", () => {
    let state = requesting();
    expect(state.phase).toBe("requesting");
    expect(windowPreviewMediaPlan(state)).toBeNull();

    state = reduceWindowPreviewViewer(
      state,
      { type: "request/success", session: session() },
      T0 + 1,
    );
    expect(state.phase).toBe("waiting_for_approval");
    expect(windowPreviewMediaPlan(state)).toBeNull();

    // The subscribe stream starts with a snapshot at the same revision the request already delivered.
    expect(
      reduceWindowPreviewViewer(state, { type: "session/state", session: session() }, T0 + 2),
    ).toBe(state);

    state = reduceWindowPreviewViewer(
      state,
      { type: "session/state", session: approved() },
      T0 + 3,
    );
    expect(state.phase).toBe("connecting");
    expect(windowPreviewMediaPlan(state)).toEqual({
      key: `${SESSION_ID}:1:1`,
      sessionId: SESSION_ID,
      epoch: 1,
      attempt: 1,
      paused: false,
    });

    // A frame report from another mount must not mark this session live.
    expect(
      reduceWindowPreviewViewer(
        state,
        { type: "media/first-frame", source: { epoch: 1, attempt: 2 } },
        T0 + 4,
      ),
    ).toBe(state);
    state = reduceWindowPreviewViewer(
      state,
      { type: "media/first-frame", source: { epoch: 1, attempt: 1 } },
      T0 + 10,
    );
    expect(state.firstFrameAtMs).toBe(T0 + 10);
    expect(state.lastFrameAtMs).toBe(T0 + 10);
    expect(windowPreviewIsLive(state)).toBe(true);

    state = reduceWindowPreviewViewer(
      state,
      {
        type: "session/state",
        session: approved({ state: "viewing", revision: 2 }),
      },
      T0 + 20,
    );
    expect(state.phase).toBe("viewing");
    expect(state.firstFrameAtMs).toBe(T0 + 10);

    // A stale revision must not roll viewing back to a waiting snapshot or an earlier pause.
    expect(
      reduceWindowPreviewViewer(
        state,
        {
          type: "session/state",
          session: session({ state: "paused", revision: 1, reason: "window_hidden" }),
        },
        T0 + 21,
      ),
    ).toBe(state);

    state = reduceWindowPreviewViewer(
      state,
      {
        type: "session/state",
        session: approved({ state: "paused", revision: 3, reason: "window_hidden" }),
      },
      T0 + 30,
    );
    expect(state.phase).toBe("paused");
    expect(state.session?.reason).toBe("window_hidden");
    expect(state.lastFrameAtMs).toBe(T0 + 30);
    expect(windowPreviewIsLive(state)).toBe(false);
    expect(windowPreviewMediaPlan(state)).toMatchObject({ paused: true });

    // A stale frame while paused neither advances the timestamp nor marks video live.
    expect(
      reduceWindowPreviewViewer(
        state,
        { type: "media/first-frame", source: { epoch: 1, attempt: 1 } },
        T0 + 35,
      ),
    ).toBe(state);

    state = reduceWindowPreviewViewer(
      state,
      { type: "session/state", session: approved({ state: "viewing", revision: 4 }) },
      T0 + 40,
    );
    expect(state.phase).toBe("viewing");
    expect(state.lastFrameAtMs).toBe(T0 + 40);
    expect(windowPreviewIsLive(state)).toBe(true);

    state = reduceWindowPreviewViewer(
      state,
      {
        type: "session/state",
        session: approved({ state: "ended", revision: 5, reason: "host_stopped" }),
      },
      T0 + 50,
    );
    expect(state.phase).toBe("ended");
    expect(state.failure).toBeNull();
    expect(state.ended).toEqual({ reason: "host_stopped", atMs: T0 + 50, locallyRequested: false });
    expect(state.lastFrameAtMs).toBe(T0 + 50);
    expect(windowPreviewMediaPlan(state)).toBeNull();
    expect(windowPreviewEndedCopyKey(state)).toBe("host_stopped");

    // Terminal states stay terminal even if a late stream event arrives.
    expect(
      reduceWindowPreviewViewer(
        state,
        { type: "session/state", session: approved({ state: "viewing", revision: 6 }) },
        T0 + 60,
      ),
    ).toBe(state);
  });

  it("ignores state from another session", () => {
    const state = connecting();
    const foreign = approved({
      sessionId: OTHER_SESSION_ID,
      state: "ended",
      revision: 2,
      reason: "host_denied",
    });
    expect(
      reduceWindowPreviewViewer(state, { type: "session/state", session: foreign }, T0 + 5),
    ).toBe(state);
  });

  it("fails a reused approved session as already active without stopping it", () => {
    let state = reduceWindowPreviewViewer(
      requesting(),
      {
        type: "request/success",
        session: approved({ state: "viewing", revision: 2 }),
      },
      T0 + 1,
    );
    expect(state.phase).toBe("failed");
    expect(state.failure).toEqual({ kind: "request", reason: "already_active" });
    expect(state.session?.state).toBe("viewing");
    expect(state.stopRequested).toBe(false);
    expect(windowPreviewShouldStopSession(state)).toBe(false);
    expect(windowPreviewMediaPlan(state)).toBeNull();
    expect(windowPreviewFailureCopyKey(state.failure!)).toBe("already_active");

    // Applying again stops the known session before a new request starts.
    state = reduceWindowPreviewViewer(state, { type: "stop" }, T0 + 2);
    expect(state.phase).toBe("failed");
    expect(windowPreviewShouldStopSession(state)).toBe(true);
    state = reduceWindowPreviewViewer(state, { type: "request/start", requestId: "req-2" }, T0 + 3);
    expect(state.phase).toBe("requesting");
    expect(state.attempt).toBe(2);
    expect(state.requestId).toBe("req-2");
    expect(state.session).toBeNull();
    expect(state.stopRequested).toBe(false);
    expect(state.signaling.nextViewerSeq).toBe(0);
  });
});

describe("window preview signaling", () => {
  it("sends no viewer signal before approval and starts offers at seq 0 per epoch", () => {
    let state = requesting();
    expect(prepareViewerSignal(state, OFFER, { epoch: 0, attempt: 1 })).toBeNull();
    state = waiting();
    expect(prepareViewerSignal(state, OFFER, { epoch: 0, attempt: 1 })).toBeNull();
    expect(prepareViewerSignal(state, OFFER, { epoch: 1, attempt: 1 })).toBeNull();

    state = connecting();
    const first = prepareViewerSignal(state, OFFER, { epoch: 1, attempt: 1 });
    expect(first?.input).toEqual({
      sessionId: SESSION_ID,
      epoch: 1,
      seq: 0,
      signal: OFFER,
    });
    state = first!.state;
    expect(state.signaling).toMatchObject({ epoch: 1, nextViewerSeq: 1 });

    const second = prepareViewerSignal(
      state,
      { type: "offer", sdp: "v=0 second" },
      { epoch: 1, attempt: 1 },
    );
    expect(second?.input.seq).toBe(1);
    state = second!.state;

    // A stale mount or empty payload is ignored without consuming a sequence number.
    expect(prepareViewerSignal(state, OFFER, { epoch: 0, attempt: 1 })).toBeNull();
    expect(prepareViewerSignal(state, OFFER, { epoch: 1, attempt: 2 })).toBeNull();
    expect(
      prepareViewerSignal(state, { type: "offer", sdp: "   " }, { epoch: 1, attempt: 1 }),
    ).toBeNull();
    expect(state.signaling.nextViewerSeq).toBe(2);

    state = reduceWindowPreviewViewer(
      state,
      { type: "session/state", session: approved({ epoch: 2, revision: 2 }) },
      T0 + 15,
    );
    const renegotiated = prepareViewerSignal(state, OFFER, { epoch: 2, attempt: 1 });
    expect(renegotiated?.input).toMatchObject({ epoch: 2, seq: 0 });
    expect(state.signaling).toMatchObject({ epoch: 2, lastHostSeq: -1, answerReceived: false });
  });

  it("accepts host answer and ICE only for the current epoch and strictly increasing sequence", () => {
    let state = connecting();
    const answer = signalEvent(1, 0, { type: "answer", sdp: "v=0 answer" });
    const acceptedAnswer = acceptHostSignal(state, answer, T0 + 5);
    expect(acceptedAnswer.accepted).toBe(true);
    expect(acceptedAnswer.state.signaling).toMatchObject({
      epoch: 1,
      lastHostSeq: 0,
      answerReceived: true,
    });
    state = acceptedAnswer.state;

    expect(acceptHostSignal(state, answer, T0 + 6).accepted).toBe(false);
    expect(
      acceptHostSignal(
        state,
        signalEvent(1, 0, { type: "ice", candidate: "candidate:old" }),
        T0 + 6,
      ).accepted,
    ).toBe(false);
    expect(
      acceptHostSignal(
        state,
        signalEvent(0, 1, { type: "ice", candidate: "candidate:old-epoch" }),
        T0 + 6,
      ).accepted,
    ).toBe(false);
    expect(
      acceptHostSignal(
        state,
        {
          ...signalEvent(1, 1, { type: "ice", candidate: "candidate:1" }),
          sessionId: OTHER_SESSION_ID,
        },
        T0 + 6,
      ).accepted,
    ).toBe(false);

    const acceptedIce = acceptHostSignal(
      state,
      signalEvent(1, 1, { type: "ice", candidate: "candidate:1" }),
      T0 + 7,
    );
    expect(acceptedIce.accepted).toBe(true);
    expect(acceptedIce.state.signaling.lastHostSeq).toBe(1);
    expect(acceptedIce.state.phase).toBe("connecting");
  });

  it("turns a host reject into a failed negotiation that requests a server stop", () => {
    let state = connecting();
    state = reduceWindowPreviewViewer(
      state,
      { type: "media/first-frame", source: { epoch: 1, attempt: 1 } },
      T0 + 3,
    );
    const rejected = acceptHostSignal(
      state,
      signalEvent(1, 0, { type: "reject", reason: "unsupported_codec" }),
      T0 + 4,
    );
    expect(rejected.accepted).toBe(true);
    expect(rejected.state.phase).toBe("failed");
    expect(rejected.state.failure).toEqual({
      kind: "host_rejected",
      reason: "unsupported_codec",
    });
    expect(rejected.state.stopRequested).toBe(true);
    expect(windowPreviewShouldStopSession(rejected.state)).toBe(true);
    expect(windowPreviewMediaPlan(rejected.state)).toBeNull();
    expect(windowPreviewFailureCopyKey(rejected.state.failure!)).toBe("negotiation_failed");

    // Late or duplicate host signals after the failure are ignored.
    expect(
      acceptHostSignal(
        rejected.state,
        signalEvent(1, 1, { type: "reject", reason: "invalid_offer" }),
        T0 + 5,
      ).accepted,
    ).toBe(false);
  });

  it("ignores host signals before approval", () => {
    const state = waiting();
    expect(
      acceptHostSignal(state, signalEvent(0, 0, { type: "answer", sdp: "v=0 answer" }), T0 + 3)
        .accepted,
    ).toBe(false);
  });
});

describe("window preview failures and stop", () => {
  it("classifies RPC and WebView failures", () => {
    expect(classifyWindowPreviewError({ _tag: "WindowPreviewError", reason: "busy" })).toEqual({
      kind: "request",
      reason: "busy",
    });
    expect(classifyWindowPreviewError({ _tag: "EnvironmentAuthorizationError" })).toEqual({
      kind: "permission",
    });
    expect(classifyWindowPreviewError({ _tag: "EnvironmentScopeRequiredError" })).toEqual({
      kind: "permission",
    });
    expect(classifyWindowPreviewError({ _tag: "EnvironmentRpcUnavailableError" })).toEqual({
      kind: "connection",
      reason: "unavailable",
    });
    expect(classifyWindowPreviewError({ _tag: "RpcClientError" })).toEqual({
      kind: "connection",
      reason: "dropped",
    });
    expect(classifyWindowPreviewError(new Error("boom"))).toEqual({
      kind: "request",
      reason: "internal_error",
    });
    expect(
      classifyWindowPreviewSignalError({ _tag: "WindowPreviewError", reason: "stale_epoch" }),
    ).toEqual({ kind: "signal", reason: "stale_epoch" });
    expect(classifyWindowPreviewSignalError({ _tag: "EnvironmentRpcUnavailableError" })).toEqual({
      kind: "connection",
      reason: "unavailable",
    });
  });

  it("only retries transient connection or unknown-request failures during recovery", () => {
    expect(
      isWindowPreviewTransientRecoveryFailure({ kind: "connection", reason: "unavailable" }),
    ).toBe(true);
    expect(isWindowPreviewTransientRecoveryFailure({ kind: "connection", reason: "dropped" })).toBe(
      true,
    );
    expect(
      isWindowPreviewTransientRecoveryFailure({ kind: "request", reason: "internal_error" }),
    ).toBe(true);
    expect(isWindowPreviewTransientRecoveryFailure({ kind: "request", reason: "busy" })).toBe(
      false,
    );
    expect(
      isWindowPreviewTransientRecoveryFailure({ kind: "signal", reason: "internal_error" }),
    ).toBe(false);
    expect(isWindowPreviewTransientRecoveryFailure({ kind: "permission" })).toBe(false);
    expect(isWindowPreviewTransientRecoveryFailure(null)).toBe(false);
  });

  it("fails on media errors only for the current mount and requests a server stop", () => {
    let state = connecting();
    expect(
      reduceWindowPreviewViewer(
        state,
        { type: "media/error", source: { epoch: 1, attempt: 2 }, code: "media_failed" },
        T0 + 5,
      ),
    ).toBe(state);
    state = reduceWindowPreviewViewer(
      state,
      { type: "media/error", source: { epoch: 1, attempt: 1 }, code: "unsupported" },
      T0 + 6,
    );
    expect(state.phase).toBe("failed");
    expect(state.failure).toEqual({ kind: "media", code: "unsupported" });
    expect(state.stopRequested).toBe(true);
    expect(windowPreviewShouldStopSession(state)).toBe(true);
    expect(windowPreviewMediaPlan(state)).toBeNull();
    expect(windowPreviewFailureCopyKey(state.failure!)).toBe("media_unsupported");
  });

  it("keeps a request failure distinct from a server-ended session", () => {
    let state = reduceWindowPreviewViewer(
      requesting(),
      {
        type: "failure",
        failure: classifyWindowPreviewError({ _tag: "WindowPreviewError", reason: "busy" }),
      },
      T0 + 2,
    );
    expect(state.phase).toBe("failed");
    expect(state.failure).toEqual({ kind: "request", reason: "busy" });
    expect(state.session).toBeNull();
    expect(state.stopRequested).toBe(false);
    expect(windowPreviewShouldStopSession(state)).toBe(false);
    expect(windowPreviewFailureCopyKey(state.failure!)).toBe("busy");

    state = reduceWindowPreviewViewer(state, { type: "stop" }, T0 + 3);
    expect(state.phase).toBe("failed");
    expect(windowPreviewShouldStopSession(state)).toBe(false);
  });

  it("requests a server stop when a failure happens while the approval request is open", () => {
    const state = reduceWindowPreviewViewer(
      waiting(),
      { type: "failure", failure: { kind: "connection", reason: "dropped" } },
      T0 + 5,
    );
    expect(state.phase).toBe("failed");
    expect(state.stopRequested).toBe(true);
    expect(windowPreviewShouldStopSession(state)).toBe(true);
    expect(windowPreviewHasActiveWork(state)).toBe(true);
    expect(windowPreviewHasActiveWork({ ...state, stopRequested: false })).toBe(false);
    expect(windowPreviewHasActiveWork(initialWindowPreviewViewerState())).toBe(false);
  });

  it("ends locally on stop, requests a server stop only while the session is active", () => {
    let state = connecting();
    state = reduceWindowPreviewViewer(
      state,
      { type: "media/first-frame", source: { epoch: 1, attempt: 1 } },
      T0 + 3,
    );
    state = reduceWindowPreviewViewer(
      state,
      { type: "session/state", session: approved({ state: "viewing", revision: 2 }) },
      T0 + 4,
    );
    state = reduceWindowPreviewViewer(state, { type: "stop" }, T0 + 10);
    expect(state.phase).toBe("ended");
    expect(state.ended).toEqual({
      reason: "viewer_stopped",
      atMs: T0 + 10,
      locallyRequested: true,
    });
    expect(state.stopRequested).toBe(true);
    expect(state.lastFrameAtMs).toBe(T0 + 10);
    expect(windowPreviewShouldStopSession(state)).toBe(true);
    expect(windowPreviewEndedCopyKey(state)).toBe("viewer_stopped");
    expect(windowPreviewMediaPlan(state)).toBeNull();

    const serverEnded = reduceWindowPreviewViewer(
      connecting(),
      {
        type: "session/state",
        session: approved({ state: "ended", revision: 2, reason: "window_closed" }),
      },
      T0 + 10,
    );
    expect(windowPreviewShouldStopSession(serverEnded)).toBe(false);
    const exiting = reduceWindowPreviewViewer(serverEnded, { type: "stop" }, T0 + 11);
    expect(exiting.phase).toBe("ended");
    expect(exiting.ended?.reason).toBe("window_closed");
    expect(windowPreviewShouldStopSession(exiting)).toBe(false);
  });
});

describe("window preview recompiling retry", () => {
  it("keeps App restarting frame metadata while a retry is in flight, only after recompiling", () => {
    let viewing = connecting();
    viewing = reduceWindowPreviewViewer(
      viewing,
      { type: "media/first-frame", source: { epoch: 1, attempt: 1 } },
      T0 + 3,
    );
    viewing = reduceWindowPreviewViewer(
      viewing,
      { type: "session/state", session: approved({ state: "viewing", revision: 2 }) },
      T0 + 4,
    );
    const recompiling = reduceWindowPreviewViewer(
      viewing,
      {
        type: "session/state",
        session: approved({ state: "ended", reason: "recompiling", revision: 3 }),
      },
      T0 + 20,
    );
    expect(recompiling.phase).toBe("ended");
    expect(recompiling.ended).toEqual({
      reason: "recompiling",
      atMs: T0 + 20,
      locallyRequested: false,
    });
    expect(recompiling.lastFrameAtMs).toBe(T0 + 20);

    const retried = reduceWindowPreviewViewer(
      recompiling,
      { type: "request/start", requestId: "req-auto" },
      T0 + 21,
    );
    expect(retried.phase).toBe("requesting");
    expect(retried.attempt).toBe(recompiling.attempt + 1);
    expect(retried.requestId).toBe("req-auto");
    expect(retried.ended).toEqual(recompiling.ended);
    expect(retried.session).toBe(recompiling.session);
    expect(retried.firstFrameAtMs).toBe(viewing.firstFrameAtMs);
    expect(retried.lastFrameAtMs).toBe(T0 + 20);
    expect(windowPreviewMediaPlan(retried)).toBeNull();
    expect(windowPreviewHasActiveWork(retried)).toBe(true);
    expect(windowPreviewEndedCopyKey(retried)).toBe("recompiling");

    const closed = reduceWindowPreviewViewer(
      viewing,
      {
        type: "session/state",
        session: approved({ state: "ended", reason: "window_closed", revision: 3 }),
      },
      T0 + 30,
    );
    const retriedClosed = reduceWindowPreviewViewer(
      closed,
      { type: "request/start", requestId: "req-closed" },
      T0 + 31,
    );
    expect(retriedClosed.phase).toBe("requesting");
    expect(retriedClosed.ended).toBeNull();
    expect(retriedClosed.session).toBeNull();
    expect(retriedClosed.firstFrameAtMs).toBeNull();
    expect(retriedClosed.lastFrameAtMs).toBeNull();
  });
});

describe("window preview copy keys", () => {
  it("maps every ended, request, rejection, and media reason to a stable key", () => {
    const endedReasons: ReadonlyArray<WindowPreviewReason> = [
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
    ];
    for (const reason of endedReasons) {
      expect(windowPreviewReasonCopyKey(reason)).toBeTruthy();
    }
    expect(windowPreviewReasonCopyKey("host_denied")).toBe("host_denied");
    expect(windowPreviewReasonCopyKey("window_hidden")).toBe("window_hidden");
    expect(windowPreviewReasonCopyKey("approval_timeout")).toBe("approval_timeout");
    expect(windowPreviewReasonCopyKey("no_preview_surface")).toBe("no_preview_surface");
    expect(windowPreviewErrorCopyKey("busy")).toBe("busy");
    expect(windowPreviewErrorCopyKey("thread_not_found")).toBe("target_unavailable");
    expect(windowPreviewErrorCopyKey("stale_epoch")).toBe("negotiation_failed");
    expect(windowPreviewErrorCopyKey("session_not_found")).toBe("session_unavailable");
    expect(windowPreviewHostRejectCopyKey("invalid_offer")).toBe("negotiation_failed");
    expect(windowPreviewHostRejectCopyKey("unsupported_codec")).toBe("negotiation_failed");
    expect(windowPreviewHostRejectCopyKey("internal_error")).toBe("internal_error");
    expect(windowPreviewMediaErrorCopyKey("unsupported")).toBe("media_unsupported");
    expect(windowPreviewMediaErrorCopyKey("offer_failed")).toBe("media_failed");
    expect(windowPreviewMediaErrorCopyKey("media_failed")).toBe("media_failed");
    expect(windowPreviewMediaErrorCopyKey("connection_failed")).toBe("media_failed");
    expect(windowPreviewFailureCopyKey({ kind: "permission" })).toBe("permission_required");
    expect(windowPreviewFailureCopyKey({ kind: "connection", reason: "unavailable" })).toBe(
      "connection_unavailable",
    );
    expect(windowPreviewFailureCopyKey({ kind: "connection", reason: "dropped" })).toBe(
      "connection_dropped",
    );
    expect(windowPreviewFailureCopyKey({ kind: "signal", reason: "invalid_state" })).toBe(
      "session_unavailable",
    );
  });
});

describe("window preview control ended notice", () => {
  const CONTROL_LEASE: WindowPreviewControlLease = {
    controlLeaseId: WindowPreviewControlLeaseId.make("lease-1"),
    expiresAt: EXPIRES_AT,
    geometryVersion: 1,
  };
  const liveWithControl = (): WindowPreviewViewerState => ({
    ...connecting(),
    phase: "viewing",
    session: approved({
      state: "viewing",
      revision: 4,
      mode: "control",
      controlAllowed: true,
      control: CONTROL_LEASE,
    }),
  });
  const liveWithoutControl = (
    overrides: Partial<WindowPreviewSession> = {},
  ): WindowPreviewViewerState => ({
    ...connecting(),
    phase: "viewing",
    session: approved({
      state: "viewing",
      revision: 5,
      mode: "control",
      controlAllowed: true,
      ...overrides,
    }),
  });

  it("shows the control-expired notice when a live lease disappears unexpectedly", () => {
    const failure = windowPreviewControlEndedFailure({
      previous: liveWithControl(),
      next: liveWithoutControl(),
      releasing: false,
    });
    expect(failure).toEqual({ kind: "request", reason: "control_lease_expired" });
    expect(failure === null ? null : windowPreviewFailureCopyKey(failure)).toBe("control_expired");
  });

  it("stays silent for intentional releases, pauses, endings, session swaps, and stop requests", () => {
    expect(
      windowPreviewControlEndedFailure({
        previous: liveWithControl(),
        next: liveWithoutControl(),
        releasing: true,
      }),
    ).toBeNull();
    expect(
      windowPreviewControlEndedFailure({
        previous: liveWithControl(),
        next: liveWithoutControl({ state: "paused", reason: "window_hidden" }),
        releasing: false,
      }),
    ).toBeNull();
    expect(
      windowPreviewControlEndedFailure({
        previous: liveWithControl(),
        next: liveWithoutControl({ state: "ended", reason: "viewer_stopped" }),
        releasing: false,
      }),
    ).toBeNull();
    expect(
      windowPreviewControlEndedFailure({
        previous: liveWithControl(),
        next: liveWithoutControl({ sessionId: OTHER_SESSION_ID }),
        releasing: false,
      }),
    ).toBeNull();
    expect(
      windowPreviewControlEndedFailure({
        previous: liveWithControl(),
        next: liveWithoutControl({ epoch: 2 }),
        releasing: false,
      }),
    ).toBeNull();
    expect(
      windowPreviewControlEndedFailure({
        previous: liveWithControl(),
        next: { ...liveWithoutControl(), stopRequested: true },
        releasing: false,
      }),
    ).toBeNull();
    expect(
      windowPreviewControlEndedFailure({
        previous: liveWithoutControl(),
        next: liveWithoutControl(),
        releasing: false,
      }),
    ).toBeNull();
  });
});

it("reports only the selected ICE route and measures recent video traffic", () => {
  const sample = createNetworkSampler();
  const rows = [
    { type: "transport", selectedCandidatePairId: "live" },
    {
      type: "candidate-pair",
      id: "old",
      nominated: true,
      state: "succeeded",
      localCandidateId: "unused",
    },
    {
      type: "candidate-pair",
      id: "live",
      localCandidateId: "a",
      remoteCandidateId: "b",
      currentRoundTripTime: 0.015,
    },
    { type: "local-candidate", id: "unused", candidateType: "relay" },
    { type: "remote-candidate", id: "b", candidateType: "srflx" },
  ];
  const video = {
    type: "inbound-rtp",
    kind: "video",
    id: "track",
    timestamp: 1000,
    bytesReceived: 400,
    framesDecoded: 3,
    packetsLost: 20,
    packetsReceived: 60,
  };
  expect(
    sample([...rows, { type: "local-candidate", id: "a", candidateType: "host" }, video]),
  ).toEqual({
    route: "P2P",
    rtt: 15,
    kbps: null,
    fps: null,
    loss: null,
  });
  expect(
    sample([
      ...rows,
      { type: "local-candidate", id: "a", candidateType: "relay", relayProtocol: "tcp" },
      {
        ...video,
        timestamp: 3000,
        bytesReceived: 100400,
        framesDecoded: 43,
        packetsLost: 21,
        packetsReceived: 159,
      },
    ]),
  ).toEqual({
    route: "TURN TCP",
    rtt: 15,
    kbps: 400,
    fps: 20,
    loss: 1,
  });
  expect(sample([]).route).toBe("…");
});

it("preserves in-flight moves, button edges and text while coalescing pending moves", () => {
  const queue: WindowPreviewInput[] = [];
  const input = (
    seq: number,
    kind: "pointer.move" | "pointer.down" | "pointer.up",
  ): WindowPreviewInput => ({
    sessionId: WindowPreviewSessionId.make("s"),
    epoch: 1,
    controlLeaseId: WindowPreviewControlLeaseId.make("l"),
    geometryVersion: 1,
    seq,
    event: { kind, x: 0.1, y: 0.5 },
  });
  for (let i = 0; i < 100; i++) queuePreviewInput(queue, input(i, "pointer.move"));
  queuePreviewInput(queue, input(100, "pointer.down"));
  queuePreviewInput(queue, input(101, "pointer.move"));
  queuePreviewInput(queue, input(102, "pointer.up"));
  queuePreviewInput(queue, {
    ...input(103, "pointer.move"),
    event: { kind: "text", text: "hello" },
  });
  expect(queue.map((x) => x.seq)).toEqual([0, 99, 100, 101, 102, 103]);
});
