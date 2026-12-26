import {
  createNetworkSampler,
  type NetworkSample,
} from "@aicodev/client-runtime/windowPreview/network";
import {
  isWindowPreviewStreamEpoch,
  isWindowPreviewStreamIceCandidate,
  isWindowPreviewStreamSdp,
  type WindowPreviewStreamConfiguration,
  type WindowPreviewStreamErrorCode,
} from "./window-preview-stream-document";

declare global {
  interface Window {
    ReactNativeWebView: { postMessage: (message: string) => void };
  }
}

const ICE_GATHERING_TIMEOUT_MS = 10_000;
const MAX_PENDING_ICE = 128;

type PostedMessage =
  | { readonly type: "network"; readonly epoch: number; readonly sample: NetworkSample }
  | { readonly type: "offer"; readonly epoch: number; readonly sdp: string }
  | { readonly type: "first-frame"; readonly epoch: number }
  | {
      readonly type: "error";
      readonly code: WindowPreviewStreamErrorCode;
      readonly detail?: string;
    };

interface StreamSession {
  statsTimer: ReturnType<typeof setTimeout> | null;
  readonly epoch: number;
  readonly peer: RTCPeerConnection;
  readonly video: HTMLVideoElement;
  readonly pendingIce: string[];
  remoteTrack: MediaStreamTrack | null;
  remoteStream: MediaStream | null;
  remoteDescriptionReady: boolean;
  answerPending: boolean;
  firstFrameReported: boolean;
  firstFrameArmed: boolean;
  firstFrameHandle: number | null;
  firstFrameCleanup: (() => void) | null;
  paused: boolean;
  pageHidden: boolean;
  disposed: boolean;
  gatheringFinish: (() => void) | null;
  gatheringTimer: ReturnType<typeof setTimeout> | null;
}

let current: StreamSession | null = null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const post = (message: PostedMessage): void => {
  try {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- The native WebView bridge takes one string.
    window.ReactNativeWebView.postMessage(JSON.stringify(message));
  } catch {}
};

const postError = (code: WindowPreviewStreamErrorCode, detail?: string): void => {
  post(detail === undefined ? { type: "error", code } : { type: "error", code, detail });
};

const cancelFirstFrameWait = (session: StreamSession): void => {
  const video = session.video;
  if (session.firstFrameHandle !== null) {
    const handle = session.firstFrameHandle;
    session.firstFrameHandle = null;
    try {
      if (typeof video.cancelVideoFrameCallback === "function") {
        video.cancelVideoFrameCallback(handle);
      }
    } catch {}
  }
  const cleanup = session.firstFrameCleanup;
  session.firstFrameCleanup = null;
  if (cleanup !== null) {
    try {
      cleanup();
    } catch {}
  }
  session.firstFrameArmed = false;
};

const reportFirstFrame = (session: StreamSession): void => {
  if (current !== session || session.disposed || session.firstFrameReported) return;
  session.firstFrameReported = true;
  post({ type: "first-frame", epoch: session.epoch });
  if (typeof session.peer.getStats !== "function") return;
  const sample = createNetworkSampler();
  const poll = async () => {
    if (current !== session || session.disposed) return;
    if (!session.paused && !session.pageHidden) {
      try {
        const report = await session.peer.getStats();
        const rows: Record<string, unknown>[] = [];
        report.forEach((row: unknown) => {
          if (isRecord(row)) rows.push(row);
        });
        if (current === session && !session.disposed)
          post({
            type: "network",
            epoch: session.epoch,
            sample: {
              ...sample(rows),
              healthy:
                session.remoteDescriptionReady &&
                session.peer.connectionState === "connected" &&
                session.remoteTrack?.readyState === "live",
              width: session.video.videoWidth,
              height: session.video.videoHeight,
            },
          });
      } catch {
        if (current === session && !session.disposed)
          post({
            type: "network",
            epoch: session.epoch,
            sample: { ...sample([]), healthy: false },
          });
      }
    }
    if (current === session && !session.disposed)
      session.statsTimer = setTimeout(() => void poll(), 1000);
  };
  void poll();
};

const armFirstFrame = (session: StreamSession): void => {
  if (
    session.firstFrameReported ||
    session.firstFrameArmed ||
    session.disposed ||
    session.paused ||
    session.pageHidden ||
    session.remoteStream === null
  ) {
    return;
  }
  const video = session.video;
  session.firstFrameArmed = true;
  if (typeof video.requestVideoFrameCallback !== "function") {
    const onPlaying = () => {
      session.firstFrameCleanup = null;
      session.firstFrameArmed = false;
      if (current !== session || session.disposed || session.paused || session.pageHidden) return;
      reportFirstFrame(session);
    };
    try {
      video.addEventListener("playing", onPlaying, { once: true });
      session.firstFrameCleanup = () => video.removeEventListener("playing", onPlaying);
    } catch {
      session.firstFrameArmed = false;
      reportFirstFrame(session);
    }
    return;
  }
  try {
    session.firstFrameHandle = video.requestVideoFrameCallback(() => {
      session.firstFrameHandle = null;
      session.firstFrameArmed = false;
      if (current !== session || session.disposed || session.paused || session.pageHidden) return;
      reportFirstFrame(session);
    });
  } catch {
    session.firstFrameArmed = false;
    reportFirstFrame(session);
  }
};

const clearRemoteVideo = (session: StreamSession): void => {
  cancelFirstFrameWait(session);
  const video = session.video;
  try {
    video.pause();
  } catch {}
  try {
    if (video.srcObject !== null) video.srcObject = null;
  } catch {}
  try {
    video.style.visibility = "hidden";
  } catch {}
};

const showRemoteVideo = (session: StreamSession): void => {
  if (session.disposed || session.paused || session.pageHidden || session.remoteStream === null) {
    return;
  }
  const video = session.video;
  try {
    if (video.srcObject !== session.remoteStream) video.srcObject = session.remoteStream;
    video.style.visibility = "visible";
    const playing = video.play();
    if (playing && typeof playing.catch === "function") {
      playing.catch(() => {
        if (current !== session || session.disposed || session.paused || session.pageHidden) return;
        failSession(session, "media_failed", "play_failed");
      });
    }
  } catch {
    failSession(session, "media_failed", "play_failed");
    return;
  }
  armFirstFrame(session);
};

const applyPauseState = (session: StreamSession): void => {
  if (session.disposed) return;
  if (session.paused || session.pageHidden) {
    clearRemoteVideo(session);
  } else if (session.remoteStream !== null) {
    showRemoteVideo(session);
  } else {
    clearRemoteVideo(session);
  }
};

const addRemoteIceCandidate = (session: StreamSession, candidate: string): void => {
  try {
    const result = session.peer.addIceCandidate({ candidate });
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch {}
};

const flushPendingIce = (session: StreamSession): void => {
  if (!session.remoteDescriptionReady || session.disposed || current !== session) return;
  const queued = session.pendingIce.splice(0);
  for (const candidate of queued) addRemoteIceCandidate(session, candidate);
};

const teardown = (session: StreamSession): void => {
  session.disposed = true;
  if (session.statsTimer !== null) clearTimeout(session.statsTimer);
  if (current === session) current = null;
  const finishGathering = session.gatheringFinish;
  session.gatheringFinish = null;
  if (finishGathering !== null) finishGathering();
  if (session.gatheringTimer !== null) {
    clearTimeout(session.gatheringTimer);
    session.gatheringTimer = null;
  }
  cancelFirstFrameWait(session);
  const track = session.remoteTrack;
  session.remoteTrack = null;
  session.remoteStream = null;
  if (track !== null) {
    try {
      track.onended = null;
    } catch {}
  }
  const video = session.video;
  try {
    video.pause();
  } catch {}
  try {
    video.srcObject = null;
  } catch {}
  try {
    video.style.visibility = "hidden";
  } catch {}
  try {
    if (typeof video.remove === "function") video.remove();
  } catch {}
  const peer = session.peer;
  try {
    peer.onconnectionstatechange = null;
    peer.onicegatheringstatechange = null;
    peer.ontrack = null;
  } catch {}
  try {
    peer.close();
  } catch {}
  try {
    window.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("pagehide", handlePageHide);
  } catch {}
};

const failSession = (
  session: StreamSession,
  code: WindowPreviewStreamErrorCode,
  detail?: string,
): void => {
  if (current !== session || session.disposed) return;
  teardown(session);
  postError(code, detail);
};

const waitForIceGathering = (session: StreamSession): Promise<void> =>
  new Promise((resolve) => {
    const peer = session.peer;
    if (session.disposed || current !== session || peer.iceGatheringState === "complete") {
      resolve();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (session.gatheringTimer !== null) {
        clearTimeout(session.gatheringTimer);
        session.gatheringTimer = null;
      }
      try {
        peer.onicegatheringstatechange = null;
      } catch {}
      if (session.gatheringFinish === finish) session.gatheringFinish = null;
      resolve();
    };
    session.gatheringFinish = finish;
    peer.onicegatheringstatechange = () => {
      if (current !== session || session.disposed || peer.iceGatheringState === "complete") {
        finish();
      }
    };
    session.gatheringTimer = setTimeout(finish, ICE_GATHERING_TIMEOUT_MS);
  });

const negotiate = async (session: StreamSession): Promise<void> => {
  const peer = session.peer;
  try {
    const offer = await peer.createOffer();
    if (current !== session || session.disposed) return;
    await peer.setLocalDescription(offer);
  } catch {
    if (current === session && !session.disposed) {
      failSession(session, "offer_failed", "create_offer_failed");
    }
    return;
  }
  if (current !== session || session.disposed) return;
  await waitForIceGathering(session);
  if (current !== session || session.disposed) return;
  const sdp = peer.localDescription?.sdp;
  if (!isWindowPreviewStreamSdp(sdp)) {
    failSession(session, "offer_failed", "missing_offer");
    return;
  }
  post({ type: "offer", epoch: session.epoch, sdp });
};

const handleVisibilityChange = (): void => {
  const session = current;
  if (session === null || session.disposed) return;
  const hidden = document.visibilityState === "hidden" || document.hidden === true;
  if (session.pageHidden === hidden) return;
  session.pageHidden = hidden;
  applyPauseState(session);
};

const handlePageHide = (): void => {
  stop();
};

/** Starts one receive-only negotiation for the document's epoch. */
export function start(configuration: WindowPreviewStreamConfiguration): void {
  stop();
  if (typeof window === "undefined") return;
  const rawEpoch: unknown = isRecord(configuration) ? configuration["epoch"] : undefined;
  if (!isWindowPreviewStreamEpoch(rawEpoch)) {
    postError("offer_failed", "invalid_config");
    return;
  }
  const epoch = rawEpoch;
  if (typeof RTCPeerConnection !== "function") {
    postError("unsupported", "no_webrtc");
    return;
  }
  if (typeof document === "undefined" || !document.body) {
    postError("offer_failed", "no_document");
    return;
  }
  let peer: RTCPeerConnection;
  try {
    peer = new RTCPeerConnection({
      iceServers: [...(configuration.ice?.iceServers ?? [])],
      ...(configuration.ice ? { iceTransportPolicy: configuration.ice.iceTransportPolicy } : {}),
    });
  } catch {
    postError("offer_failed", "peer_init_failed");
    return;
  }
  if (typeof peer.addTransceiver !== "function") {
    try {
      peer.close();
    } catch {}
    postError("unsupported", "no_transceiver");
    return;
  }
  try {
    peer.addTransceiver("video", { direction: "recvonly" });
  } catch {
    try {
      peer.close();
    } catch {}
    postError("offer_failed", "transceiver_failed");
    return;
  }

  let video: HTMLVideoElement;
  try {
    video = document.createElement("video");
    video.setAttribute("autoplay", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.setAttribute("muted", "");
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    Object.assign(video.style, {
      position: "fixed",
      inset: "0",
      width: "100%",
      height: "100%",
      objectFit: "contain",
      background: "#000",
      display: "block",
      visibility: "hidden",
      pointerEvents: "none",
    });
    document.body.appendChild(video);
  } catch {
    try {
      peer.close();
    } catch {}
    postError("offer_failed", "video_init_failed");
    return;
  }

  const session: StreamSession = {
    epoch,
    peer,
    video,
    pendingIce: [],
    remoteTrack: null,
    remoteStream: null,
    remoteDescriptionReady: false,
    answerPending: false,
    firstFrameReported: false,
    firstFrameArmed: false,
    firstFrameHandle: null,
    firstFrameCleanup: null,
    paused: false,
    pageHidden: false,
    disposed: false,
    gatheringFinish: null,
    gatheringTimer: null,
    statsTimer: null,
  };
  current = session;

  peer.onconnectionstatechange = () => {
    if (current !== session || session.disposed) return;
    const state = peer.connectionState;
    if (state === "disconnected" && session.firstFrameReported) {
      post({
        type: "network",
        epoch: session.epoch,
        sample: { ...createNetworkSampler()([]), healthy: false },
      });
      return;
    }
    if (state === "failed") failSession(session, "connection_failed", "connection_failed");
    else if (state === "disconnected") {
      failSession(session, "connection_failed", "connection_disconnected");
    } else if (state === "closed") failSession(session, "connection_failed", "connection_closed");
  };
  peer.ontrack = (event) => {
    if (current !== session || session.disposed || session.remoteTrack !== null) return;
    const track = event.track;
    if (!track || track.kind !== "video") return;
    let stream: MediaStream | null = event.streams[0] ?? null;
    if (stream === null) {
      if (typeof MediaStream !== "function") {
        failSession(session, "media_failed", "no_stream");
        return;
      }
      try {
        stream = new MediaStream([track]);
      } catch {
        failSession(session, "media_failed", "no_stream");
        return;
      }
    }
    session.remoteTrack = track;
    session.remoteStream = stream;
    track.onended = () => {
      if (current !== session || session.disposed) return;
      failSession(session, "media_failed", "track_ended");
    };
    if (track.readyState === "ended") {
      failSession(session, "media_failed", "track_ended");
      return;
    }
    if (!session.paused && !session.pageHidden) showRemoteVideo(session);
  };
  window.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("pagehide", handlePageHide);
  void negotiate(session);
}

/** Applies the host's answer SDP and flushes ICE candidates queued before it arrived. */
export function acceptAnswer(input: { epoch: number; sdp: string }): void {
  const session = current;
  if (session === null || session.disposed || !isRecord(input)) return;
  const epoch = input["epoch"];
  if (!isWindowPreviewStreamEpoch(epoch) || epoch !== session.epoch) return;
  if (session.remoteDescriptionReady || session.answerPending) return;
  const sdp = input["sdp"];
  if (!isWindowPreviewStreamSdp(sdp)) {
    failSession(session, "offer_failed", "invalid_answer");
    return;
  }
  session.answerPending = true;
  let applied: Promise<void>;
  try {
    applied = session.peer.setRemoteDescription({ type: "answer", sdp });
  } catch {
    failSession(session, "offer_failed", "answer_rejected");
    return;
  }
  Promise.resolve(applied).then(
    () => {
      if (current !== session || session.disposed) return;
      session.answerPending = false;
      session.remoteDescriptionReady = true;
      flushPendingIce(session);
    },
    () => {
      if (current !== session || session.disposed) return;
      failSession(session, "offer_failed", "answer_rejected");
    },
  );
}

/** Adds one remote ICE candidate, queueing it when the remote description is not ready yet. */
export function addIce(input: { epoch: number; candidate: string }): void {
  const session = current;
  if (session === null || session.disposed || !isRecord(input)) return;
  const epoch = input["epoch"];
  if (!isWindowPreviewStreamEpoch(epoch) || epoch !== session.epoch) return;
  const candidate = input["candidate"];
  if (!isWindowPreviewStreamIceCandidate(candidate)) return;
  if (session.remoteDescriptionReady) {
    addRemoteIceCandidate(session, candidate);
    return;
  }
  if (session.pendingIce.length < MAX_PENDING_ICE) session.pendingIce.push(candidate);
}

/**
 * Stops playback for the host's rejection epoch without posting an error: native already owns
 * the rejection reason and UI, so a second error code would be less specific and duplicate it.
 */
export function reject(input: { epoch: number; reason: string }): void {
  const session = current;
  if (session === null || session.disposed || !isRecord(input)) return;
  const epoch = input["epoch"];
  if (!isWindowPreviewStreamEpoch(epoch) || epoch !== session.epoch) return;
  teardown(session);
}

/** Pauses and clears the frame while paused; resumes the same stream when unpaused. */
export function setPaused(paused: boolean): void {
  const session = current;
  if (session === null || session.disposed) return;
  if (typeof paused !== "boolean" || session.paused === paused) return;
  session.paused = paused;
  applyPauseState(session);
}

/** Applies the local-only zoom/pan transform to the received video without touching the stream. */
export function setViewTransform(input: { scale: number; offsetX: number; offsetY: number }): void {
  const session = current;
  if (session === null || session.disposed || !isRecord(input)) return;
  const scale = input["scale"];
  const offsetX = input["offsetX"];
  const offsetY = input["offsetY"];
  if (
    typeof scale !== "number" ||
    typeof offsetX !== "number" ||
    typeof offsetY !== "number" ||
    !Number.isFinite(scale) ||
    !Number.isFinite(offsetX) ||
    !Number.isFinite(offsetY) ||
    scale < 1 ||
    scale > 4 ||
    Math.abs(offsetX) > 10_000 ||
    Math.abs(offsetY) > 10_000
  ) {
    return;
  }
  session.video.style.transformOrigin = "center center";
  session.video.style.transform =
    scale === 1 && offsetX === 0 && offsetY === 0
      ? "none"
      : `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
}

export function restartIce(): void {
  const session = current;
  if (
    !session ||
    session.disposed ||
    !session.remoteDescriptionReady ||
    session.peer.signalingState !== "stable"
  )
    return;
  session.peer.restartIce();
  session.remoteDescriptionReady = false;
  void negotiate(session);
}
/** Stops playback and releases the peer connection without reporting an error. */
export function stop(): void {
  const session = current;
  if (session === null) return;
  teardown(session);
}
