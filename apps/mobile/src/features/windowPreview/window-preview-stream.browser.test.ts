import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  acceptAnswer,
  addIce,
  reject,
  setPaused,
  setViewTransform,
  start,
  stop,
} from "./window-preview-stream.browser";

interface PostedMessage {
  readonly type: string;
  readonly epoch?: number;
  readonly sdp?: string;
  readonly code?: string;
  readonly detail?: string;
}

interface FakeTrack {
  readonly kind: string;
  readonly readyState: string;
  onended: (() => void) | null;
  readonly stop: ReturnType<typeof vi.fn>;
}

interface FakeStream {
  readonly id: string;
  readonly tracks?: readonly FakeTrack[];
}

interface PeerOptions {
  readonly createOfferRejects?: boolean;
  readonly setRemoteRejects?: boolean;
}

interface VideoOptions {
  readonly withFrameCallback?: boolean;
  readonly playRejects?: boolean;
}

interface FakePeerInstance {
  readonly configuration: { readonly iceServers: readonly unknown[] };
  readonly transceivers: Array<{ readonly kind: string; readonly direction: string | undefined }>;
  readonly remoteDescriptions: Array<{ readonly type?: string; readonly sdp?: string }>;
  readonly addedCandidates: Array<{ readonly candidate: string }>;
  createOfferCalls: number;
  setLocalDescriptionCalls: number;
  closed: boolean;
  readonly localDescription: { readonly type: string; readonly sdp: string } | null;
  readonly iceGatheringState: string;
  onicegatheringstatechange: (() => void) | null;
  completeIce: (sdp?: string) => void;
  emitConnectionState: (state: string) => void;
  emitTrack: (track: FakeTrack, streams?: readonly FakeStream[]) => void;
}

let posted: PostedMessage[] = [];

const flush = async () => {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
};

function createVideo(options: VideoOptions = {}) {
  const frameCallbacks = new Map<number, () => void>();
  const canceledFrames = new Set<number>();
  const playingListeners = new Set<() => void>();
  let nextFrameHandle = 1;
  const element = {
    style: {} as Record<string, string>,
    srcObject: null as unknown,
    muted: false,
    autoplay: false,
    playsInline: false,
    attributes: {} as Record<string, string>,
    play: vi.fn(() =>
      options.playRejects ? Promise.reject(new Error("play blocked")) : Promise.resolve(),
    ),
    pause: vi.fn(),
    remove: vi.fn(),
    setAttribute(name: string, value: string) {
      element.attributes[name] = value;
    },
    addEventListener(type: string, listener: () => void) {
      if (type === "playing") playingListeners.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === "playing") playingListeners.delete(listener);
    },
    ...(options.withFrameCallback === false
      ? {}
      : {
          requestVideoFrameCallback: vi.fn((callback: () => void) => {
            const handle = nextFrameHandle;
            nextFrameHandle += 1;
            frameCallbacks.set(handle, callback);
            return handle;
          }),
          cancelVideoFrameCallback: vi.fn((handle: number) => {
            canceledFrames.add(handle);
            frameCallbacks.delete(handle);
          }),
        }),
  };
  return {
    element,
    frameCallbacks,
    canceledFrames,
    playingListeners,
    emitFrame() {
      for (const handle of Array.from(frameCallbacks.keys())) {
        const callback = frameCallbacks.get(handle);
        frameCallbacks.delete(handle);
        if (callback !== undefined && !canceledFrames.has(handle)) callback();
      }
    },
    emitPlaying() {
      for (const listener of Array.from(playingListeners)) {
        playingListeners.delete(listener);
        listener();
      }
    },
  };
}

function createPeerClass(options: PeerOptions = {}) {
  const instances: FakePeerInstance[] = [];
  class FakeRTCPeerConnection implements FakePeerInstance {
    readonly configuration: { readonly iceServers: readonly unknown[] };
    readonly transceivers: Array<{
      readonly kind: string;
      readonly direction: string | undefined;
    }> = [];
    readonly remoteDescriptions: Array<{ readonly type?: string; readonly sdp?: string }> = [];
    readonly addedCandidates: Array<{ readonly candidate: string }> = [];
    createOfferCalls = 0;
    setLocalDescriptionCalls = 0;
    closed = false;
    connectionState = "new";
    iceGatheringState = "new";
    signalingState = "stable";
    localDescription: { readonly type: string; readonly sdp: string } | null = null;
    remoteDescription: { readonly type: string; readonly sdp: string } | null = null;
    onconnectionstatechange: (() => void) | null = null;
    onicegatheringstatechange: (() => void) | null = null;
    ontrack:
      | ((event: { readonly track: FakeTrack; readonly streams: readonly FakeStream[] }) => void)
      | null = null;

    constructor(configuration: { readonly iceServers: readonly unknown[] }) {
      this.configuration = configuration;
      instances.push(this);
    }

    addTransceiver(kind: string, init?: { readonly direction?: string }) {
      this.transceivers.push({ kind, direction: init?.direction });
      return { kind, direction: init?.direction };
    }

    async createOffer() {
      this.createOfferCalls += 1;
      if (options.createOfferRejects) throw new Error("offer failed");
      return { type: "offer", sdp: "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n" };
    }

    async setLocalDescription(_description: unknown) {
      this.setLocalDescriptionCalls += 1;
      this.signalingState = "have-local-offer";
      this.iceGatheringState = "gathering";
      this.localDescription = { type: "offer", sdp: "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n" };
    }

    async setRemoteDescription(description: { readonly type?: string; readonly sdp?: string }) {
      if (options.setRemoteRejects) throw new Error("answer rejected");
      this.remoteDescriptions.push(description);
      this.remoteDescription = { type: description.type ?? "", sdp: description.sdp ?? "" };
      this.signalingState = "stable";
    }

    async addIceCandidate(candidate: { readonly candidate: string }) {
      this.addedCandidates.push(candidate);
    }

    close() {
      this.closed = true;
      this.connectionState = "closed";
    }

    completeIce(sdp = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=candidate:host\r\n") {
      this.iceGatheringState = "complete";
      this.localDescription = { type: "offer", sdp };
      this.onicegatheringstatechange?.();
    }

    emitConnectionState(state: string) {
      this.connectionState = state;
      this.onconnectionstatechange?.();
    }

    emitTrack(track: FakeTrack, streams: readonly FakeStream[] = [{ id: "remote-stream" }]) {
      this.ontrack?.({ track, streams });
    }
  }
  return { FakeRTCPeerConnection, instances };
}

function createHarness(options: { peer?: PeerOptions; video?: VideoOptions } = {}) {
  posted = [];
  const video = createVideo(options.video);
  const listeners = new Map<string, Set<() => void>>();
  const window = {
    ReactNativeWebView: {
      postMessage: vi.fn((data: string) => {
        posted.push(JSON.parse(data) as PostedMessage);
      }),
    },
    addEventListener: vi.fn((type: string, listener: () => void) => {
      let entries = listeners.get(type);
      if (!entries) {
        entries = new Set();
        listeners.set(type, entries);
      }
      entries.add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      listeners.get(type)?.delete(listener);
    }),
    dispatch(type: string) {
      const entries = listeners.get(type);
      if (!entries) return;
      for (const listener of Array.from(entries)) listener();
    },
  };
  const document = {
    body: { appendChild: vi.fn((child: unknown) => child) },
    visibilityState: "visible",
    hidden: false,
    createElement: vi.fn((tag: string) => {
      if (tag !== "video") throw new Error(`unexpected element: ${tag}`);
      return video.element;
    }),
  };
  const { FakeRTCPeerConnection, instances } = createPeerClass(options.peer);
  vi.useFakeTimers();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("RTCPeerConnection", FakeRTCPeerConnection);
  vi.stubGlobal(
    "MediaStream",
    class {
      readonly tracks: readonly FakeTrack[];
      constructor(tracks: readonly FakeTrack[] = []) {
        this.tracks = tracks;
      }
    },
  );
  return { video, window, document, peers: instances };
}

function createTrack(): FakeTrack {
  return { kind: "video", readyState: "live", onended: null, stop: vi.fn() };
}

const errors = () => posted.filter((message) => message.type === "error");

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("window preview WebView stream", () => {
  it("offers one recvonly video transceiver after ICE gathering completes", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    expect(peer.configuration).toEqual({ iceServers: [] });
    expect(peer.transceivers).toEqual([{ kind: "video", direction: "recvonly" }]);
    expect(peer.createOfferCalls).toBe(1);
    expect(peer.setLocalDescriptionCalls).toBe(1);
    expect(posted).toEqual([]);
    expect(harness.document.createElement).toHaveBeenCalledWith("video");
    expect(harness.video.element.attributes).toMatchObject({
      autoplay: "",
      playsinline: "",
      muted: "",
    });
    expect(harness.video.element).toMatchObject({
      muted: true,
      autoplay: true,
      playsInline: true,
    });
    expect(harness.video.element.style).toMatchObject({
      objectFit: "contain",
      background: "#000",
      visibility: "hidden",
    });

    peer.completeIce();
    await flush();
    expect(posted).toEqual([{ type: "offer", epoch: 7, sdp: peer.localDescription?.sdp }]);
  });

  it("posts the offer after the ICE gathering timeout when gathering never completes", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    await vi.advanceTimersByTimeAsync(9_999);
    expect(posted).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(posted).toEqual([{ type: "offer", epoch: 7, sdp: peer.localDescription?.sdp }]);
  });

  it("accepts the answer only for its epoch and flushes queued ICE in order", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    posted = [];

    addIce({ epoch: 7, candidate: "candidate:queued-first" });
    addIce({ epoch: 6, candidate: "candidate:stale-epoch" });
    addIce({ epoch: 7, candidate: "   " });
    addIce({ epoch: 7, candidate: "x".repeat(4 * 1024 + 1) });
    acceptAnswer({ epoch: 6, sdp: "v=0\r\nstale\r\n" });
    expect(peer.remoteDescriptions).toEqual([]);
    expect(peer.addedCandidates).toEqual([]);

    acceptAnswer({ epoch: 7, sdp: "v=0\r\nanswer\r\n" });
    await flush();
    expect(peer.remoteDescriptions).toEqual([{ type: "answer", sdp: "v=0\r\nanswer\r\n" }]);
    expect(peer.addedCandidates).toEqual([{ candidate: "candidate:queued-first" }]);

    addIce({ epoch: 7, candidate: "candidate:after-answer" });
    expect(peer.addedCandidates).toEqual([
      { candidate: "candidate:queued-first" },
      { candidate: "candidate:after-answer" },
    ]);
    acceptAnswer({ epoch: 7, sdp: "v=0\r\nsecond-answer\r\n" });
    await flush();
    expect(peer.remoteDescriptions).toHaveLength(1);
    expect(posted).toEqual([]);
  });

  it("fails the offer when the remote answer is invalid or rejected", async () => {
    const invalidHarness = createHarness();
    start({ epoch: 7 });
    await flush();
    const invalidPeer = invalidHarness.peers[0]!;
    invalidPeer.completeIce();
    await flush();
    posted = [];
    acceptAnswer({ epoch: 7, sdp: "   " });
    expect(invalidPeer.remoteDescriptions).toEqual([]);
    expect(errors()).toEqual([{ type: "error", code: "offer_failed", detail: "invalid_answer" }]);
    expect(invalidPeer.closed).toBe(true);
    expect(invalidHarness.video.element.srcObject).toBeNull();

    stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();

    const rejectingHarness = createHarness({ peer: { setRemoteRejects: true } });
    start({ epoch: 7 });
    await flush();
    const rejectingPeer = rejectingHarness.peers[0]!;
    rejectingPeer.completeIce();
    await flush();
    posted = [];
    acceptAnswer({ epoch: 7, sdp: "v=0\r\nanswer\r\n" });
    await flush();
    expect(errors()).toEqual([{ type: "error", code: "offer_failed", detail: "answer_rejected" }]);
    expect(rejectingPeer.closed).toBe(true);
  });

  it("plays the remote video track and reports the first presented frame once", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    posted = [];

    const track = createTrack();
    const stream: FakeStream = { id: "remote-stream" };
    peer.emitTrack(track, [stream]);
    expect(harness.video.element.srcObject).toBe(stream);
    expect(harness.video.element.style.visibility).toBe("visible");
    expect(harness.video.element.play).toHaveBeenCalledTimes(1);
    expect(harness.video.frameCallbacks.size).toBe(1);
    expect(posted).toEqual([]);

    harness.video.emitFrame();
    expect(posted).toEqual([{ type: "first-frame", epoch: 7 }]);

    harness.video.emitFrame();
    expect(posted).toEqual([{ type: "first-frame", epoch: 7 }]);

    setPaused(true);
    expect(harness.video.element.pause).toHaveBeenCalled();
    expect(harness.video.element.srcObject).toBeNull();
    expect(harness.video.element.style.visibility).toBe("hidden");
    setPaused(true);
    expect(harness.video.element.play).toHaveBeenCalledTimes(1);

    setPaused(false);
    expect(harness.video.element.srcObject).toBe(stream);
    expect(harness.video.element.style.visibility).toBe("visible");
    expect(harness.video.element.play).toHaveBeenCalledTimes(2);
    harness.video.emitFrame();
    expect(posted).toEqual([{ type: "first-frame", epoch: 7 }]);
    expect(errors()).toEqual([]);
  });

  it("applies local-only view transform styles and ignores invalid values", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    peer.emitTrack(createTrack(), [{ id: "remote-stream" }]);

    setViewTransform({ scale: 2, offsetX: 100, offsetY: 50 });
    expect(harness.video.element.style.transform).toBe("translate(100px, 50px) scale(2)");
    expect(harness.video.element.style.transformOrigin).toBe("center center");

    setViewTransform({ scale: 0.5, offsetX: 999, offsetY: 999 });
    setViewTransform({ scale: Number.NaN, offsetX: 0, offsetY: 0 });
    expect(harness.video.element.style.transform).toBe("translate(100px, 50px) scale(2)");

    setViewTransform({ scale: 1, offsetX: 0, offsetY: 0 });
    expect(harness.video.element.style.transform).toBe("none");
    stop();
  });

  it("clears the frame while paused before the first frame and re-arms after resume", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    posted = [];

    setPaused(true);
    const track = createTrack();
    const stream: FakeStream = { id: "remote-stream" };
    peer.emitTrack(track, [stream]);
    expect(harness.video.element.srcObject).toBeNull();
    expect(harness.video.element.play).not.toHaveBeenCalled();
    expect(harness.video.frameCallbacks.size).toBe(0);

    setPaused(false);
    expect(harness.video.element.srcObject).toBe(stream);
    expect(harness.video.element.play).toHaveBeenCalledTimes(1);
    expect(harness.video.frameCallbacks.size).toBe(1);
    harness.video.emitFrame();
    expect(posted).toEqual([{ type: "first-frame", epoch: 7 }]);
  });

  it("builds a stream from the track when the track event has no streams", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    const track = createTrack();
    peer.emitTrack(track, []);
    expect(harness.video.element.srcObject).toMatchObject({ tracks: [track] });
  });

  it("falls back to the playing event when frame callbacks are unavailable", async () => {
    const harness = createHarness({ video: { withFrameCallback: false } });
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    posted = [];
    peer.emitTrack(createTrack());
    expect(posted).toEqual([]);
    harness.video.emitPlaying();
    expect(posted).toEqual([{ type: "first-frame", epoch: 7 }]);
  });

  it("reports media_failed when the remote track ends and clears the frame", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    const track = createTrack();
    peer.emitTrack(track);
    harness.video.emitFrame();
    posted = [];

    track.onended?.();
    expect(errors()).toEqual([{ type: "error", code: "media_failed", detail: "track_ended" }]);
    expect(peer.closed).toBe(true);
    expect(harness.video.element.srcObject).toBeNull();
    expect(harness.video.element.style.visibility).toBe("hidden");
    peer.emitConnectionState("failed");
    track.onended?.();
    expect(errors()).toHaveLength(1);
  });

  it("reports media_failed when playback is rejected", async () => {
    const harness = createHarness({ video: { playRejects: true } });
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    posted = [];
    peer.emitTrack(createTrack());
    await flush();
    expect(errors()).toEqual([{ type: "error", code: "media_failed", detail: "play_failed" }]);
    expect(peer.closed).toBe(true);
  });

  it("reports connection_failed when the peer connection fails, disconnects, or closes", async () => {
    for (const state of ["failed", "disconnected", "closed"]) {
      const harness = createHarness();
      start({ epoch: 7 });
      await flush();
      const peer = harness.peers[0]!;
      peer.completeIce();
      await flush();
      posted = [];
      peer.emitConnectionState(state);
      expect(errors()).toHaveLength(1);
      expect(errors()[0]).toMatchObject({ type: "error", code: "connection_failed" });
      expect(peer.closed).toBe(true);
      expect(harness.video.element.srcObject).toBeNull();
      peer.emitConnectionState("failed");
      expect(errors()).toHaveLength(1);
      stop();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("reports unsupported when RTCPeerConnection is unavailable", async () => {
    const harness = createHarness();
    vi.stubGlobal("RTCPeerConnection", undefined);
    start({ epoch: 7 });
    await flush();
    expect(errors()).toEqual([{ type: "error", code: "unsupported", detail: "no_webrtc" }]);
    expect(harness.peers).toEqual([]);
    expect(harness.document.createElement).not.toHaveBeenCalled();
  });

  it("reports offer_failed when offer creation rejects and tears down", async () => {
    const harness = createHarness({ peer: { createOfferRejects: true } });
    start({ epoch: 7 });
    await flush();
    expect(errors()).toEqual([
      { type: "error", code: "offer_failed", detail: "create_offer_failed" },
    ]);
    const peer = harness.peers[0]!;
    expect(peer.closed).toBe(true);
    expect(harness.video.element.srcObject).toBeNull();
    expect(harness.video.element.remove).toHaveBeenCalled();
  });

  it("reports offer_failed for an invalid start configuration", async () => {
    const harness = createHarness();
    start({ epoch: -1 });
    await flush();
    expect(errors()).toEqual([{ type: "error", code: "offer_failed", detail: "invalid_config" }]);
    expect(harness.peers).toEqual([]);
  });

  it("stops silently on reject and ignores a stale reject epoch", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    const stream: FakeStream = { id: "remote-stream" };
    peer.emitTrack(createTrack(), [stream]);
    posted = [];

    reject({ epoch: 6, reason: "invalid_offer" });
    expect(peer.closed).toBe(false);
    expect(harness.video.element.srcObject).toBe(stream);

    reject({ epoch: 7, reason: "invalid_offer" });
    expect(peer.closed).toBe(true);
    expect(harness.video.element.srcObject).toBeNull();
    expect(harness.video.element.style.visibility).toBe("hidden");
    expect(posted).toEqual([]);
  });

  it("pauses and resumes with visibility changes and stops silently on pagehide", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    const stream: FakeStream = { id: "remote-stream" };
    peer.emitTrack(createTrack(), [stream]);
    posted = [];

    harness.document.visibilityState = "hidden";
    harness.document.hidden = true;
    harness.window.dispatch("visibilitychange");
    expect(harness.video.element.srcObject).toBeNull();
    expect(harness.video.element.style.visibility).toBe("hidden");
    expect(peer.closed).toBe(false);

    harness.document.visibilityState = "visible";
    harness.document.hidden = false;
    harness.window.dispatch("visibilitychange");
    expect(harness.video.element.srcObject).toBe(stream);
    expect(harness.video.element.style.visibility).toBe("visible");

    harness.window.dispatch("pagehide");
    expect(peer.closed).toBe(true);
    expect(harness.video.element.srcObject).toBeNull();
    expect(posted).toEqual([]);
    expect(harness.window.removeEventListener).toHaveBeenCalledWith(
      "visibilitychange",
      expect.any(Function),
    );
    expect(harness.window.removeEventListener).toHaveBeenCalledWith(
      "pagehide",
      expect.any(Function),
    );
  });

  it("stops idempotently without posting an error", async () => {
    const harness = createHarness();
    start({ epoch: 7 });
    await flush();
    const peer = harness.peers[0]!;
    peer.completeIce();
    await flush();
    const stream: FakeStream = { id: "remote-stream" };
    peer.emitTrack(createTrack(), [stream]);
    posted = [];

    stop();
    stop();
    expect(peer.closed).toBe(true);
    expect(harness.video.element.srcObject).toBeNull();
    expect(harness.video.element.remove).toHaveBeenCalledTimes(1);
    expect(posted).toEqual([]);
  });
});
