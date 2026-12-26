import type { WindowPreviewSessionId } from "@aicodev/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type {
  WindowPreviewAnswerInput,
  WindowPreviewApprovalRequest,
  WindowPreviewCaptureReady,
  WindowPreviewCaptureSize,
  WindowPreviewHostBridge,
  WindowPreviewHostStateInput,
  WindowPreviewInit,
  WindowPreviewOffer,
  WindowPreviewPageStrings,
  WindowPreviewRejectInput,
  WindowPreviewViewerIce,
  WindowPreviewWindowCandidate,
} from "./WindowPreviewIpc.ts";
import { buildWindowPreviewPageHtml } from "./WindowPreviewPage.ts";

const STRINGS = {
  brand: "s.brand",
  requestEyebrow: "s.requestEyebrow",
  requestHeading: "s.requestHeading",
  requestDescription: "s.requestDescription",
  projectLabel: "s.projectLabel",
  threadLabel: "s.threadLabel",
  requesterLabel: "s.requesterLabel",
  windowsHeading: "s.windowsHeading",
  refresh: "s.refresh",
  loadingWindows: "s.loadingWindows",
  noWindows: "s.noWindows",
  allow: "s.allow",
  deny: "s.deny",
  startingCapture: "s.startingCapture",
  captureFailed: "s.captureFailed",
  controlBadge: "s.controlBadge",
  readOnlyBadge: "s.readOnlyBadge",
  sharingHeading: "s.sharingHeading",
  sharingDescription: "s.sharingDescription",
  waitingViewer: "s.waitingViewer",
  connected: "s.connected",
  paused: "s.paused",
  connectionFailed: "s.connectionFailed",
  windowEnded: "s.windowEnded",
  stopSharing: "s.stopSharing",
  forgetWindow: "s.forgetWindow",
  thumbnailImageAlt: "s.thumbnailImageAlt",
  viewerFallback: "s.viewerFallback",
  unknownProject: "s.unknownProject",
} satisfies WindowPreviewPageStrings;

const OFFER_SDP = [
  "v=0",
  "o=- 1 1 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "m=video 9 UDP/TLS/RTP/SAVPF 96",
  "c=IN IP4 0.0.0.0",
  "a=recvonly",
  "a=rtpmap:96 VP8/90000",
  "",
].join("\r\n");

const ANSWER_SDP = [
  "v=0",
  "o=- 2 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "m=video 9 UDP/TLS/RTP/SAVPF 96",
  "c=IN IP4 0.0.0.0",
  "a=sendonly",
  "a=candidate:1 1 udp 2122260223 192.168.1.10 50000 typ host",
  "a=rtpmap:96 VP8/90000",
  "",
].join("\r\n");

interface Listeners {
  reset?: (input: { epoch: number }) => void;
  paused: ((paused: boolean) => void) | null;
  offer: ((offer: WindowPreviewOffer) => void) | null;
  ice: ((ice: WindowPreviewViewerIce) => void) | null;
}

interface FakePeerOptions {
  readonly autoCompleteGathering?: boolean | undefined;
  readonly transceivers?: (() => Array<ReturnType<typeof createTransceiver>>) | undefined;
  readonly setRemoteDescriptionError?: boolean | undefined;
  readonly createAnswerError?: boolean | undefined;
  readonly answerSdp?: string | undefined;
}

const cleanups: Array<() => void> = [];

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing #${id}`);
  return element as T;
};

const candidateRadios = (): HTMLInputElement[] =>
  Array.from(document.querySelectorAll<HTMLInputElement>('input[name="window-candidate"]'));

const flushPromises = async () => {
  for (let index = 0; index < 24; index += 1) {
    await Promise.resolve();
  }
};

const createBridge = (init: WindowPreviewInit) => {
  const listeners: Listeners = { offer: null, ice: null, paused: null };
  const mocks = {
    ready: vi.fn(async () => init),
    approvalReady: vi.fn(),
    listWindows: vi.fn(
      async (): Promise<ReadonlyArray<WindowPreviewWindowCandidate>> => init.candidates,
    ),
    select: vi.fn((_token: string) => {}),
    deny: vi.fn(() => {}),
    captureReady: vi.fn(
      async (_size: WindowPreviewCaptureSize): Promise<WindowPreviewCaptureReady> => ({
        epoch: 7,
        label: "Capture label",
      }),
    ),
    answer: vi.fn((_input: WindowPreviewAnswerInput) => {}),
    ice: vi.fn((_input: { readonly epoch: number; readonly candidate: string }) => {}),
    reject: vi.fn((_input: WindowPreviewRejectInput) => {}),
    state: vi.fn((_input: WindowPreviewHostStateInput) => {}),
    stop: vi.fn(() => {}),
    forget: vi.fn(() => {}),
    captureEnded: vi.fn(() => {}),
    onControlActive: vi.fn(() => () => {}),
    onCapturePaused: vi.fn((listener: (paused: boolean) => void) => {
      listeners.paused = listener;
      return () => {
        listeners.paused = null;
      };
    }),
    onResetMedia: vi.fn((listener: (input: { epoch: number }) => void) => {
      listeners.reset = listener;
      return () => {
        delete listeners.reset;
      };
    }),
    onOffer: vi.fn((listener: (offer: WindowPreviewOffer) => void) => {
      listeners.offer = listener;
      return () => {
        if (listeners.offer === listener) listeners.offer = null;
      };
    }),
    onIce: vi.fn((listener: (ice: WindowPreviewViewerIce) => void) => {
      listeners.ice = listener;
      return () => {
        if (listeners.ice === listener) listeners.ice = null;
      };
    }),
  };
  const bridge: WindowPreviewHostBridge = mocks;
  return { bridge, mocks, listeners };
};

const baseRequest = (): WindowPreviewApprovalRequest => ({
  sessionId: "session-1" as WindowPreviewSessionId,
  projectTitle: "Project Athena",
  threadTitle: "Fix the window preview",
  viewerLabel: "Pixel 9",
  mode: "view",
});

const baseCandidates: ReadonlyArray<WindowPreviewWindowCandidate> = [
  {
    token: "token-1",
    title: "Desktop Template",
    thumbnailDataUrl: "data:image/png;base64,AAA",
    iconDataUrl: "data:image/png;base64,BBB",
  },
  {
    token: "token-2",
    title: "Second window",
    iconDataUrl: "data:image/png;base64,CCC",
  },
];

const createInit = (
  options: {
    readonly request?: Partial<WindowPreviewApprovalRequest>;
    readonly omitThread?: boolean;
    readonly candidates?: ReadonlyArray<WindowPreviewWindowCandidate>;
    readonly strings?: WindowPreviewPageStrings;
    readonly selectedToken?: string;
    readonly autoApprove?: boolean;
  } = {},
): WindowPreviewInit => {
  const request = { ...baseRequest(), ...options.request };
  if (options.omitThread) delete request.threadTitle;
  return {
    request,
    candidates: options.candidates ?? baseCandidates,
    ...(options.selectedToken === undefined ? {} : { selectedToken: options.selectedToken }),
    ...(options.autoApprove === true ? { autoApprove: true } : {}),
    strings: options.strings ?? STRINGS,
  };
};

const createCapture = (options: { readonly width?: number; readonly height?: number } = {}) => {
  const track = {
    kind: "video",
    readyState: "live",
    muted: false,
    enabled: true,
    stop: vi.fn(() => {}),
    getSettings: vi.fn(() => ({
      width: options.width ?? 1024,
      height: options.height ?? 768,
    })),
    onended: null as (() => void) | null,
    onmute: null as (() => void) | null,
    onunmute: null as (() => void) | null,
  };
  const tracks = [track];
  const stream = {
    getTracks: vi.fn(() => tracks),
    getVideoTracks: vi.fn(() => tracks),
  };
  return { stream, track };
};

const createTransceiver = (kind = "video") => {
  const parameters = { encodings: [{ maxBitrate: 0 }] };
  const replaceTrack = vi.fn(async (_track: unknown) => {});
  const setParameters = vi.fn(async (_parameters: unknown) => {});
  return {
    direction: "recvonly",
    receiver: { track: { kind } },
    sender: {
      replaceTrack,
      getParameters: vi.fn(() => parameters),
      setParameters,
    },
    parameters,
    replaceTrack,
    setParameters,
  };
};

const installPeerConnection = (options: FakePeerOptions = {}) => {
  const instances: FakePeerConnection[] = [];

  class FakePeerConnection {
    readonly config: unknown;
    connectionState: RTCPeerConnectionState = "new";
    iceGatheringState: RTCIceGatheringState;
    localDescription: RTCSessionDescriptionInit | null = null;
    remoteDescription: RTCSessionDescriptionInit | null = null;
    onconnectionstatechange: (() => void) | null = null;
    onicegatheringstatechange: (() => void) | null = null;
    readonly transceivers: Array<ReturnType<typeof createTransceiver>>;
    readonly addIceCandidate = vi.fn(async (_candidate: unknown) => {});
    readonly close = vi.fn(() => {
      this.connectionState = "closed";
    });
    readonly setRemoteDescription = vi.fn(async (description: RTCSessionDescriptionInit) => {
      if (options.setRemoteDescriptionError) throw new Error("invalid offer");
      this.remoteDescription = description;
    });
    readonly createAnswer = vi.fn(async () => {
      if (options.createAnswerError) throw new Error("answer failed");
      return { type: "answer" as const, sdp: options.answerSdp ?? ANSWER_SDP };
    });
    readonly setLocalDescription = vi.fn(async (description: RTCSessionDescriptionInit) => {
      this.localDescription = description;
      if (options.autoCompleteGathering === false) {
        this.iceGatheringState = "gathering";
        return;
      }
      this.iceGatheringState = "complete";
      this.onicegatheringstatechange?.();
    });

    constructor(config: unknown) {
      this.config = config;
      this.iceGatheringState = options.autoCompleteGathering === false ? "new" : "complete";
      this.transceivers = (options.transceivers ?? (() => [createTransceiver()]))();
      instances.push(this);
    }

    getTransceivers() {
      return this.transceivers;
    }

    emitConnectionState(state: RTCPeerConnectionState) {
      this.connectionState = state;
      this.onconnectionstatechange?.();
    }

    completeGathering(sdp?: string) {
      if (sdp !== undefined && this.localDescription) {
        this.localDescription = { ...this.localDescription, sdp };
      }
      this.iceGatheringState = "complete";
      this.onicegatheringstatechange?.();
    }
  }

  Object.defineProperty(window, "RTCPeerConnection", {
    configurable: true,
    writable: true,
    value: FakePeerConnection,
  });
  return instances;
};

const setDisplayMedia = (getDisplayMedia: (...args: unknown[]) => Promise<unknown>) => {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getDisplayMedia },
  });
};

const mountPage = (bridge: WindowPreviewHostBridge) => {
  const html = buildWindowPreviewPageHtml();
  const script = /<script>([\s\S]*?)<\/script>/u.exec(html)?.[1];
  const body = /<body>([\s\S]*?)<\/body>/u.exec(html)?.[1];
  if (!script || !body) throw new Error("window preview page is missing its script or body");
  const bodyMarkup = body.replace(/<script>[\s\S]*?<\/script>/u, "");
  document.body.innerHTML = bodyMarkup;
  Object.defineProperty(window, "windowPreviewHost", {
    configurable: true,
    writable: true,
    value: bridge,
  });
  if (!("srcObject" in HTMLMediaElement.prototype)) {
    Object.defineProperty(HTMLMediaElement.prototype, "srcObject", {
      configurable: true,
      writable: true,
      value: null,
    });
  }
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  window.eval(script);
  cleanups.push(() => {
    window.dispatchEvent(new Event("pagehide"));
  });
};

const selectCandidate = (index = 0) => {
  const radio = candidateRadios()[index];
  if (!radio) throw new Error(`candidate radio ${index} missing`);
  radio.click();
  return radio;
};

const clickAllow = () => {
  byId<HTMLButtonElement>("allow-button").click();
};

const emitOffer = (listeners: Listeners, offer: WindowPreviewOffer) => {
  if (!listeners.offer) throw new Error("offer listener not registered");
  listeners.offer(offer);
};

const emitIce = (listeners: Listeners, ice: WindowPreviewViewerIce) => {
  if (!listeners.ice) throw new Error("ice listener not registered");
  listeners.ice(ice);
};

const setupSharing = async (
  options: {
    readonly autoCompleteGathering?: boolean;
    readonly transceivers?: () => Array<ReturnType<typeof createTransceiver>>;
    readonly init?: WindowPreviewInit;
    readonly capture?: ReturnType<typeof createCapture>;
    readonly createAnswerError?: boolean;
    readonly setRemoteDescriptionError?: boolean;
  } = {},
) => {
  const { bridge, mocks, listeners } = createBridge(options.init ?? createInit());
  const capture = options.capture ?? createCapture();
  const getDisplayMedia = vi.fn(async (..._args: unknown[]) => capture.stream);
  setDisplayMedia(getDisplayMedia);
  const peers = installPeerConnection({
    autoCompleteGathering: options.autoCompleteGathering ?? true,
    transceivers: options.transceivers,
    createAnswerError: options.createAnswerError,
    setRemoteDescriptionError: options.setRemoteDescriptionError,
  });
  mountPage(bridge);
  await flushPromises();
  selectCandidate(0);
  clickAllow();
  await flushPromises();
  return { bridge, mocks, listeners, capture, peers, getDisplayMedia };
};

const connectSharing = async (
  options: {
    readonly autoCompleteGathering?: boolean;
    readonly transceivers?: () => Array<ReturnType<typeof createTransceiver>>;
    readonly init?: WindowPreviewInit;
    readonly capture?: ReturnType<typeof createCapture>;
    readonly createAnswerError?: boolean;
    readonly setRemoteDescriptionError?: boolean;
  } = {},
) => {
  const sharing = await setupSharing(options);
  emitOffer(sharing.listeners, { epoch: 7, seq: 1, sdp: OFFER_SDP });
  await flushPromises();
  const pc = sharing.peers[0];
  if (!pc) throw new Error("peer connection missing");
  return { ...sharing, pc };
};

const captureTimers = () => {
  const scheduled: Array<{ callback: () => void; delay: number }> = [];
  vi.spyOn(window, "setTimeout").mockImplementation(((handler: TimerHandler, timeout?: number) => {
    scheduled.push({
      callback: () => {
        if (typeof handler === "function") handler();
      },
      delay: Number(timeout ?? 0),
    });
    return scheduled.length;
  }) as unknown as typeof window.setTimeout);
  vi.spyOn(window, "clearTimeout").mockImplementation(
    (() => {}) as unknown as typeof window.clearTimeout,
  );
  return scheduled;
};

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  document.title = "";
  Reflect.deleteProperty(window, "windowPreviewHost");
  Reflect.deleteProperty(window, "RTCPeerConnection");
  Reflect.deleteProperty(navigator, "mediaDevices");
});

describe("window preview page", () => {
  it("builds a CSP-locked, self-contained data URL page with no hardcoded copy", () => {
    const html = buildWindowPreviewPageHtml();
    expect(html).toContain(
      `content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'"`,
    );
    expect(html).not.toMatch(/https?:\/\//u);
    expect(html.match(/<script>/gu) ?? []).toHaveLength(1);
    expect(html.match(/<\/script>/gu) ?? []).toHaveLength(1);
    const script = /<script>([\s\S]*?)<\/script>/u.exec(html)?.[1] ?? "";
    expect(script).not.toContain("</script");
    expect(script).not.toContain("<!--");
    const withoutScriptOrStyle = html
      .replace(/<script>[\s\S]*?<\/script>/u, "")
      .replace(/<style>[\s\S]*?<\/style>/u, "");
    expect(withoutScriptOrStyle.replace(/<[^>]*>/gu, "").trim()).toBe("");
    for (const copy of ['"aicodev"', '"Allow"', '"Deny"', '"Capture failed"', '"Stop sharing"']) {
      expect(script).not.toContain(copy);
    }
  });

  it("closes without showing a blank approval window if initialization fails", async () => {
    const { bridge, mocks } = createBridge(createInit());
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    mocks.ready.mockRejectedValueOnce(new Error("Request ended"));
    mountPage(bridge);
    await flushPromises();

    expect(close).toHaveBeenCalledTimes(1);
    expect(mocks.approvalReady).not.toHaveBeenCalled();
    expect(byId("approval-view").hidden).toBe(true);
  });

  it("renders the approval request, selects a window, and clears selection when refreshing", async () => {
    const { bridge, mocks } = createBridge(createInit());
    mountPage(bridge);
    await flushPromises();

    expect(mocks.ready).toHaveBeenCalledTimes(1);
    expect(mocks.approvalReady).toHaveBeenCalledTimes(1);
    expect(mocks.onOffer).toHaveBeenCalledTimes(1);
    expect(mocks.onIce).toHaveBeenCalledTimes(1);
    expect(byId("approval-view").hidden).toBe(false);
    expect(byId("sharing-view").hidden).toBe(true);
    expect(byId("brand-mark").textContent).toBe(STRINGS.brand);
    expect(document.title).toBe(STRINGS.brand);
    expect(byId("request-eyebrow").textContent).toBe(STRINGS.requestEyebrow);
    expect(byId("request-heading").textContent).toBe(STRINGS.requestHeading);
    expect(byId("request-description").textContent).toBe(STRINGS.requestDescription);
    expect(byId("project-label").textContent).toBe(STRINGS.projectLabel);
    expect(byId("project-value").textContent).toBe("Project Athena");
    expect(byId("thread-row").hidden).toBe(false);
    expect(byId("thread-label").textContent).toBe(STRINGS.threadLabel);
    expect(byId("thread-value").textContent).toBe("Fix the window preview");
    expect(byId("requester-label").textContent).toBe(STRINGS.requesterLabel);
    expect(byId("requester-value").textContent).toBe("Pixel 9");
    expect(byId("windows-heading").textContent).toBe(STRINGS.windowsHeading);
    expect(byId("refresh-button").textContent).toBe(STRINGS.refresh);
    expect(byId("allow-button").textContent).toBe(STRINGS.allow);
    expect(byId("deny-button").textContent).toBe(STRINGS.deny);
    expect(byId("candidate-list").getAttribute("role")).toBe("radiogroup");
    expect(byId("candidate-list").getAttribute("aria-labelledby")).toBe("windows-heading");

    const radios = candidateRadios();
    expect(radios.map((radio) => radio.value)).toEqual(["token-1", "token-2"]);
    expect(radios.every((radio) => !radio.checked)).toBe(true);
    const firstRow = radios[0]?.closest("label");
    const thumbnail = firstRow?.querySelector<HTMLImageElement>("img.candidate-thumb");
    expect(thumbnail?.getAttribute("src")).toBe("data:image/png;base64,AAA");
    expect(thumbnail?.getAttribute("alt")).toBe(STRINGS.thumbnailImageAlt);
    expect(firstRow?.querySelector("img.candidate-inline-icon")?.getAttribute("src")).toBe(
      "data:image/png;base64,BBB",
    );
    expect(firstRow?.querySelector(".candidate-title")?.textContent).toBe("Desktop Template");
    const secondRow = radios[1]?.closest("label");
    expect(secondRow?.querySelector("img.candidate-icon")?.getAttribute("src")).toBe(
      "data:image/png;base64,CCC",
    );
    expect(byId<HTMLButtonElement>("allow-button").disabled).toBe(true);
    expect(byId<HTMLButtonElement>("deny-button").disabled).toBe(false);
    expect(byId<HTMLButtonElement>("refresh-button").disabled).toBe(false);

    selectCandidate(0);
    expect(mocks.select).toHaveBeenCalledWith("token-1");
    expect(byId<HTMLButtonElement>("allow-button").disabled).toBe(false);

    const listing = Promise.withResolvers<ReadonlyArray<WindowPreviewWindowCandidate>>();
    mocks.listWindows.mockReturnValueOnce(listing.promise);
    byId<HTMLButtonElement>("refresh-button").click();
    expect(byId("approval-status").textContent).toBe(STRINGS.loadingWindows);
    expect(byId<HTMLButtonElement>("refresh-button").disabled).toBe(true);
    listing.resolve([{ token: "token-3", title: "Replacement window" }]);
    await flushPromises();
    expect(mocks.listWindows).toHaveBeenCalledTimes(1);
    expect(byId("approval-status").textContent).toBe("");
    expect(candidateRadios().map((radio) => radio.value)).toEqual(["token-3"]);
    expect(candidateRadios().every((radio) => !radio.checked)).toBe(true);
    expect(byId<HTMLButtonElement>("allow-button").disabled).toBe(true);

    mocks.listWindows.mockResolvedValueOnce([]);
    byId<HTMLButtonElement>("refresh-button").click();
    await flushPromises();
    expect(byId("no-windows").hidden).toBe(false);
    expect(byId("no-windows").textContent).toBe(STRINGS.noWindows);
    expect(byId("candidate-list").hidden).toBe(true);
    expect(byId<HTMLButtonElement>("allow-button").disabled).toBe(true);
  });

  it("preselects the automatic target and enables approval without another click", async () => {
    const { bridge, mocks } = createBridge(createInit({ selectedToken: "token-2" }));
    const capture = createCapture();
    const getDisplayMedia = vi.fn(async () => capture.stream);
    setDisplayMedia(getDisplayMedia);
    installPeerConnection();
    mountPage(bridge);
    await flushPromises();

    expect(candidateRadios().map((radio) => radio.checked)).toEqual([false, true]);
    expect(byId<HTMLButtonElement>("allow-button").disabled).toBe(false);
    expect(mocks.select).not.toHaveBeenCalled();
    expect(getDisplayMedia).not.toHaveBeenCalled();

    clickAllow();
    await flushPromises();
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    expect(mocks.captureReady).toHaveBeenCalledTimes(1);
    expect(byId("sharing-view").hidden).toBe(false);
    expect(byId("sharing-target").textContent).toBe("Capture label");
  });

  it("starts capture immediately for a window that was approved earlier", async () => {
    const { bridge, mocks } = createBridge(
      createInit({ selectedToken: "token-1", autoApprove: true }),
    );
    const capture = createCapture();
    const getDisplayMedia = vi.fn(async () => capture.stream);
    setDisplayMedia(getDisplayMedia);
    installPeerConnection();
    mountPage(bridge);
    await flushPromises();

    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    expect(mocks.captureReady).toHaveBeenCalledTimes(1);
    expect(mocks.select).not.toHaveBeenCalled();
    expect(byId("approval-view").hidden).toBe(true);
    expect(byId("sharing-view").hidden).toBe(false);
    expect(byId("sharing-target").textContent).toBe("Capture label");
  });

  it("renders fallbacks and ignores unsafe thumbnails, duplicate tokens, and markup titles", async () => {
    const title = '<img src=x onerror="alert(1)">';
    const { bridge } = createBridge(
      createInit({
        request: { projectTitle: "   ", viewerLabel: " " },
        omitThread: true,
        candidates: [
          {
            token: "safe",
            title,
            thumbnailDataUrl: "https://evil.test/thumbnail.png",
            iconDataUrl: "data:image/png;base64,SAFE",
          },
          { token: "safe", title: "Duplicate token" },
          { token: "   ", title: "Blank token" },
          { token: "other", title: "Other window", thumbnailDataUrl: "data:image/jpeg;base64,OK" },
        ],
      }),
    );
    mountPage(bridge);
    await flushPromises();

    expect(byId("project-value").textContent).toBe(STRINGS.unknownProject);
    expect(byId("requester-value").textContent).toBe(STRINGS.viewerFallback);
    expect(byId("thread-row").hidden).toBe(true);
    const radios = candidateRadios();
    expect(radios.map((radio) => radio.value)).toEqual(["safe", "other"]);
    expect(document.querySelector('img[src^="https://"]')).toBeNull();
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(
      radios[0]?.closest("label")?.querySelector("img.candidate-icon")?.getAttribute("src"),
    ).toBe("data:image/png;base64,SAFE");
    expect(radios[0]?.closest("label")?.querySelector(".candidate-title")?.textContent).toBe(title);
    expect(
      radios[1]?.closest("label")?.querySelector("img.candidate-thumb")?.getAttribute("src"),
    ).toBe("data:image/jpeg;base64,OK");
  });

  it("denies once from the button and does not send extra IPC during pagehide", async () => {
    const { bridge, mocks, listeners } = createBridge(createInit());
    mountPage(bridge);
    await flushPromises();

    byId<HTMLButtonElement>("deny-button").click();
    expect(mocks.deny).toHaveBeenCalledTimes(1);
    expect(byId<HTMLButtonElement>("allow-button").disabled).toBe(true);
    expect(byId<HTMLButtonElement>("refresh-button").disabled).toBe(true);
    expect(byId<HTMLButtonElement>("deny-button").disabled).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    window.dispatchEvent(new Event("pagehide"));
    expect(mocks.deny).toHaveBeenCalledTimes(1);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.captureEnded).not.toHaveBeenCalled();
    expect(listeners.offer).toBeNull();
    expect(listeners.ice).toBeNull();
  });

  it("maps Escape to deny in the approval view", async () => {
    const { bridge, mocks } = createBridge(createInit());
    mountPage(bridge);
    await flushPromises();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(mocks.deny).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(mocks.deny).toHaveBeenCalledTimes(1);
    expect(mocks.stop).not.toHaveBeenCalled();
  });

  it("starts capture in the click gesture, waits for dimensions, and shows and stops the sharing view", async () => {
    const { bridge, mocks } = createBridge(createInit());
    const capture = createCapture();
    const stream = Promise.withResolvers<unknown>();
    const getDisplayMedia = vi.fn((..._args: unknown[]) => stream.promise);
    setDisplayMedia(getDisplayMedia);
    const captureReady = Promise.withResolvers<WindowPreviewCaptureReady>();
    mocks.captureReady.mockReturnValueOnce(captureReady.promise);
    mountPage(bridge);
    await flushPromises();
    selectCandidate(0);

    clickAllow();
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    expect(getDisplayMedia).toHaveBeenCalledWith({
      video: { frameRate: { ideal: 15, max: 15 }, width: { max: 1280 } },
      audio: false,
    });
    expect(mocks.captureReady).not.toHaveBeenCalled();
    expect(byId("approval-status").textContent).toBe(STRINGS.startingCapture);
    expect(byId<HTMLButtonElement>("allow-button").disabled).toBe(true);
    expect(byId<HTMLButtonElement>("refresh-button").disabled).toBe(true);
    expect(byId<HTMLButtonElement>("deny-button").disabled).toBe(false);

    stream.resolve(capture.stream);
    await flushPromises();
    expect(mocks.captureReady).toHaveBeenCalledTimes(1);
    expect(mocks.captureReady).toHaveBeenCalledWith({ widthPx: 1024, heightPx: 768 });
    expect(byId("sharing-view").hidden).toBe(true);

    captureReady.resolve({ epoch: 3, label: "Desktop Template" });
    await flushPromises();
    expect(byId("approval-view").hidden).toBe(true);
    expect(byId("sharing-view").hidden).toBe(false);
    expect(byId("sharing-brand").textContent).toBe(baseRequest().viewerLabel);
    expect(byId("readonly-badge").textContent).toBe(STRINGS.readOnlyBadge);
    expect(byId("sharing-heading-text").textContent).toBe(STRINGS.sharingHeading);
    expect(byId("sharing-target").hidden).toBe(false);
    expect(byId("sharing-target").textContent).toBe("Desktop Template");
    expect(byId("sharing-description").textContent).toBe(STRINGS.sharingDescription);
    expect(byId("sharing-status").textContent).toBe(STRINGS.waitingViewer);
    const preview = byId<HTMLVideoElement>("preview-video");
    expect(preview.srcObject).toBe(capture.stream);
    expect(preview.muted).toBe(true);
    expect(preview.autoplay).toBe(true);
    expect(preview.playsInline).toBe(true);
    expect(capture.track.onended).toBeTypeOf("function");
    expect(mocks.captureReady).toHaveBeenCalledTimes(1);
    expect(mocks.answer).not.toHaveBeenCalled();

    const stopButton = byId<HTMLButtonElement>("stop-button");
    expect(stopButton.disabled).toBe(false);
    expect(stopButton.textContent).toBe(STRINGS.stopSharing);
    stopButton.click();
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(capture.track.stop).toHaveBeenCalledTimes(1);
    expect(capture.track.onended).toBeNull();
    expect(preview.srcObject).toBeNull();
    window.dispatchEvent(new Event("pagehide"));
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(mocks.captureEnded).not.toHaveBeenCalled();
    expect(mocks.deny).not.toHaveBeenCalled();
  });

  it("stops sharing and forgets the remembered approval when requested", async () => {
    const { mocks, capture } = await setupSharing();
    const forgetButton = byId<HTMLButtonElement>("forget-button");
    expect(forgetButton.textContent).toBe(STRINGS.forgetWindow);
    expect(forgetButton.disabled).toBe(false);
    forgetButton.click();
    expect(mocks.forget).toHaveBeenCalledTimes(1);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(capture.track.stop).toHaveBeenCalledTimes(1);
    expect(forgetButton.disabled).toBe(true);
  });

  it("shows captureFailed, stops tracks, refreshes windows, and stays open for retry", async () => {
    const { bridge, mocks } = createBridge(createInit());
    const capture = createCapture();
    const getDisplayMedia = vi
      .fn()
      .mockRejectedValueOnce(new Error("denied"))
      .mockResolvedValueOnce(capture.stream);
    setDisplayMedia(getDisplayMedia);
    mocks.listWindows.mockResolvedValueOnce([{ token: "token-9", title: "Replacement window" }]);
    mountPage(bridge);
    await flushPromises();
    selectCandidate(0);

    clickAllow();
    await flushPromises();
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    expect(mocks.captureReady).not.toHaveBeenCalled();
    expect(mocks.listWindows).toHaveBeenCalledTimes(1);
    expect(byId("approval-view").hidden).toBe(false);
    expect(byId("sharing-view").hidden).toBe(true);
    expect(byId("approval-alert").hidden).toBe(false);
    expect(byId("approval-alert").textContent).toBe(STRINGS.captureFailed);
    expect(byId("approval-status").textContent).toBe("");
    expect(candidateRadios().map((radio) => radio.value)).toEqual(["token-9"]);
    expect(byId<HTMLButtonElement>("allow-button").disabled).toBe(true);

    selectCandidate(0);
    expect(byId("approval-alert").hidden).toBe(true);
    clickAllow();
    await flushPromises();
    expect(getDisplayMedia).toHaveBeenCalledTimes(2);
    expect(mocks.captureReady).toHaveBeenCalledTimes(1);
    expect(mocks.captureReady).toHaveBeenCalledWith({ widthPx: 1024, heightPx: 768 });
    expect(byId("sharing-view").hidden).toBe(false);
  });

  it("stops tracks, returns to approval, and refreshes windows when captureReady fails", async () => {
    const { bridge, mocks } = createBridge(createInit());
    const capture = createCapture();
    setDisplayMedia(vi.fn(async () => capture.stream));
    mocks.captureReady.mockRejectedValueOnce(new Error("session ended"));
    mountPage(bridge);
    await flushPromises();
    selectCandidate(0);

    clickAllow();
    await flushPromises();
    expect(mocks.captureReady).toHaveBeenCalledTimes(1);
    expect(mocks.listWindows).toHaveBeenCalledTimes(1);
    expect(capture.track.stop).toHaveBeenCalledTimes(1);
    expect(byId("approval-view").hidden).toBe(false);
    expect(byId("approval-alert").textContent).toBe(STRINGS.captureFailed);
    expect(candidateRadios().every((radio) => !radio.checked)).toBe(true);
  });

  it("waits for video metadata before captureReady when track settings have no size", async () => {
    const { bridge, mocks } = createBridge(createInit());
    const capture = createCapture({ width: 0, height: 0 });
    setDisplayMedia(vi.fn(async () => capture.stream));
    mountPage(bridge);
    await flushPromises();
    selectCandidate(0);

    clickAllow();
    await flushPromises();
    expect(mocks.captureReady).not.toHaveBeenCalled();
    const probe = byId<HTMLVideoElement>("size-probe");
    expect(probe.srcObject).toBe(capture.stream);
    Object.defineProperty(probe, "videoWidth", { configurable: true, value: 1440 });
    Object.defineProperty(probe, "videoHeight", { configurable: true, value: 900 });
    probe.dispatchEvent(new Event("loadedmetadata"));
    await flushPromises();
    expect(mocks.captureReady).toHaveBeenCalledTimes(1);
    expect(mocks.captureReady).toHaveBeenCalledWith({ widthPx: 1440, heightPx: 900 });
    expect(byId("sharing-view").hidden).toBe(false);
  });

  it("queues the early offer and ICE, answers with the capture epoch after ICE gathering, and reports viewing", async () => {
    const { bridge, mocks, listeners } = createBridge(createInit());
    const captureReady = Promise.withResolvers<WindowPreviewCaptureReady>();
    mocks.captureReady.mockReturnValueOnce(captureReady.promise);
    const capture = createCapture({ width: 1280, height: 720 });
    setDisplayMedia(vi.fn(async () => capture.stream));
    const peers = installPeerConnection({ autoCompleteGathering: false });
    mountPage(bridge);
    await flushPromises();
    selectCandidate(0);

    clickAllow();
    await flushPromises();
    expect(peers).toHaveLength(0);
    expect(byId("sharing-view").hidden).toBe(true);

    emitOffer(listeners, { epoch: 7, seq: 1, sdp: OFFER_SDP });
    emitIce(listeners, {
      epoch: 7,
      seq: 2,
      candidate: "candidate:early 1 udp 1 127.0.0.1 9 typ host",
    });
    await flushPromises();
    expect(peers).toHaveLength(0);
    expect(mocks.answer).not.toHaveBeenCalled();

    captureReady.resolve({ epoch: 7, label: "Desktop Template" });
    await flushPromises();
    expect(peers).toHaveLength(1);
    const pc = peers[0];
    if (!pc) throw new Error("peer connection missing");
    expect(pc.config).toEqual({ iceServers: [] });
    expect(pc.setRemoteDescription).toHaveBeenCalledWith({ type: "offer", sdp: OFFER_SDP });
    const transceiver = pc.transceivers[0];
    if (!transceiver) throw new Error("transceiver missing");
    expect(transceiver.direction).toBe("sendonly");
    expect(transceiver.replaceTrack).toHaveBeenCalledWith(capture.track);
    expect(transceiver.parameters.encodings[0]?.maxBitrate).toBe(1_500_000);
    expect(transceiver.setParameters).toHaveBeenCalledTimes(1);
    expect(pc.createAnswer).toHaveBeenCalledTimes(1);
    expect(pc.setLocalDescription).toHaveBeenCalledTimes(1);
    expect(pc.addIceCandidate).toHaveBeenCalledWith({
      candidate: "candidate:early 1 udp 1 127.0.0.1 9 typ host",
    });
    expect(mocks.answer).not.toHaveBeenCalled();

    pc.addIceCandidate.mockRejectedValueOnce(new Error("bad candidate"));
    emitIce(listeners, {
      epoch: 7,
      seq: 3,
      candidate: "candidate:late 1 udp 1 127.0.0.1 10 typ host",
    });
    emitIce(listeners, { epoch: 8, seq: 4, candidate: "candidate:wrong-epoch" });
    await flushPromises();
    expect(pc.addIceCandidate).toHaveBeenCalledWith({
      candidate: "candidate:late 1 udp 1 127.0.0.1 10 typ host",
    });
    expect(pc.addIceCandidate).not.toHaveBeenCalledWith({ candidate: "candidate:wrong-epoch" });
    expect(mocks.answer).not.toHaveBeenCalled();

    pc.completeGathering(ANSWER_SDP);
    await flushPromises();
    expect(mocks.answer).toHaveBeenCalledTimes(1);
    expect(mocks.answer).toHaveBeenCalledWith({ epoch: 7, sdp: ANSWER_SDP });
    expect(byId("sharing-status").textContent).toBe(STRINGS.waitingViewer);

    pc.emitConnectionState("connected");
    expect(byId("sharing-status").textContent).toBe(STRINGS.connected);
    expect(mocks.state).toHaveBeenCalledWith({
      epoch: 7,
      state: "viewing",
      geometry: { widthPx: 1280, heightPx: 720 },
    });
  });

  it("replaces the peer without reopening the approved capture or accepting delayed offers", async () => {
    const { listeners, peers, mocks, capture, getDisplayMedia } = await connectSharing({
      init: { ...createInit(), resumable: true },
    });
    for (let epoch = 8; epoch <= 17; epoch++) {
      listeners.reset?.({ epoch });
      emitOffer(listeners, { epoch: epoch - 1, seq: 1, sdp: OFFER_SDP });
      emitOffer(listeners, { epoch, seq: 0, sdp: OFFER_SDP });
      await flushPromises();
      expect(peers[epoch - 8]?.close).toHaveBeenCalledTimes(1);
      expect(mocks.answer).toHaveBeenLastCalledWith(expect.objectContaining({ epoch }));
    }
    expect(peers).toHaveLength(11);
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    expect(capture.track.stop).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
  });

  it("keeps a resumable capture alive across transient disconnects and restarts media on reset", async () => {
    const scheduled = captureTimers();
    const { mocks, listeners, capture, peers, getDisplayMedia } = await connectSharing({
      init: { ...createInit(), resumable: true },
    });
    const first = peers[0];
    if (!first) throw new Error("peer connection missing");
    first.emitConnectionState("connected");
    expect(mocks.state).toHaveBeenLastCalledWith({
      epoch: 7,
      state: "viewing",
      geometry: { widthPx: 1024, heightPx: 768 },
    });
    mocks.state.mockClear();

    first.emitConnectionState("disconnected");
    expect(byId("sharing-status").textContent).toBe(STRINGS.paused);
    expect(mocks.state).not.toHaveBeenCalled();
    expect(scheduled.filter((entry) => entry.delay >= 10_000)).toEqual([]);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(capture.track.stop).not.toHaveBeenCalled();

    first.emitConnectionState("failed");
    expect(byId("sharing-status").textContent).toBe(STRINGS.paused);
    expect(mocks.state).not.toHaveBeenCalled();
    expect(scheduled.filter((entry) => entry.delay >= 10_000)).toEqual([]);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(capture.track.stop).not.toHaveBeenCalled();

    listeners.reset?.({ epoch: 8 });
    emitOffer(listeners, { epoch: 7, seq: 2, sdp: OFFER_SDP });
    emitOffer(listeners, { epoch: 8, seq: 0, sdp: OFFER_SDP });
    await flushPromises();
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(peers).toHaveLength(2);
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    expect(capture.track.stop).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.state).not.toHaveBeenCalled();
    expect(byId("sharing-status").textContent).toBe(STRINGS.waitingViewer);

    first.emitConnectionState("failed");
    expect(mocks.stop).not.toHaveBeenCalled();
    const second = peers[1];
    if (!second) throw new Error("replacement peer connection missing");
    second.emitConnectionState("connected");
    expect(byId("sharing-status").textContent).toBe(STRINGS.connected);
    expect(mocks.state).toHaveBeenLastCalledWith({
      epoch: 8,
      state: "viewing",
      geometry: { widthPx: 1024, heightPx: 768 },
    });

    byId<HTMLButtonElement>("stop-button").click();
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(capture.track.stop).toHaveBeenCalledTimes(1);
  });

  it("applies resetMedia that arrives before the page finishes entering sharing", async () => {
    const { bridge, mocks, listeners } = createBridge({ ...createInit(), resumable: true });
    const capture = createCapture();
    setDisplayMedia(vi.fn(async () => capture.stream));
    const peers = installPeerConnection();
    const ready = Promise.withResolvers<WindowPreviewCaptureReady>();
    mocks.captureReady.mockReturnValueOnce(ready.promise);
    mountPage(bridge);
    await flushPromises();
    selectCandidate(0);
    clickAllow();
    await flushPromises();
    expect(mocks.captureReady).toHaveBeenCalledTimes(1);

    listeners.reset?.({ epoch: 8 });
    emitOffer(listeners, { epoch: 8, seq: 0, sdp: OFFER_SDP });
    emitOffer(listeners, { epoch: 7, seq: 1, sdp: OFFER_SDP });
    ready.resolve({ epoch: 7, label: "Desktop Template" });
    await flushPromises();

    expect(peers).toHaveLength(1);
    expect(mocks.answer).toHaveBeenCalledTimes(1);
    expect(mocks.answer).toHaveBeenCalledWith(expect.objectContaining({ epoch: 8 }));
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(capture.track.stop).not.toHaveBeenCalled();
    const pc = peers[0];
    if (!pc) throw new Error("peer connection missing");
    pc.emitConnectionState("connected");
    expect(mocks.state).toHaveBeenLastCalledWith({
      epoch: 8,
      state: "viewing",
      geometry: { widthPx: 1024, heightPx: 768 },
    });
  });

  it("pauses when disconnected, resumes when reconnected, and stops after the recovery timeout", async () => {
    const scheduled = captureTimers();
    const { mocks, listeners, capture, peers } = await setupSharing();
    emitOffer(listeners, { epoch: 7, seq: 1, sdp: OFFER_SDP });
    await flushPromises();
    const pc = peers[0];
    if (!pc) throw new Error("peer connection missing");

    pc.emitConnectionState("connected");
    expect(byId("sharing-status").textContent).toBe(STRINGS.connected);
    expect(mocks.state).toHaveBeenLastCalledWith({
      epoch: 7,
      state: "viewing",
      geometry: { widthPx: 1024, heightPx: 768 },
    });

    pc.emitConnectionState("disconnected");
    expect(byId("sharing-status").textContent).toBe(STRINGS.paused);
    expect(mocks.state).toHaveBeenLastCalledWith({
      epoch: 7,
      state: "paused",
      reason: "paused_by_host",
      geometry: { widthPx: 1024, heightPx: 768 },
    });
    const recovery = scheduled.find((entry) => entry.delay === 10_000);
    expect(recovery).toBeDefined();

    pc.emitConnectionState("connected");
    expect(byId("sharing-status").textContent).toBe(STRINGS.connected);
    recovery?.callback();
    await flushPromises();
    expect(mocks.stop).not.toHaveBeenCalled();

    pc.emitConnectionState("disconnected");
    const nextRecovery = scheduled.filter((entry) => entry.delay === 10_000).at(-1);
    expect(nextRecovery).toBeDefined();
    nextRecovery?.callback();
    await flushPromises();
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(byId("sharing-alert").hidden).toBe(false);
    expect(byId("sharing-alert").textContent).toBe(STRINGS.connectionFailed);
    expect(byId("sharing-status").textContent).toBe("");
    expect(capture.track.stop).toHaveBeenCalledTimes(1);
    expect(pc.close).toHaveBeenCalledTimes(1);
  });

  it("disables the outgoing track until the desktop resumes and waits for unmute before reporting live", async () => {
    const { listeners, mocks, capture, pc } = await connectSharing();
    pc.emitConnectionState("connected");
    listeners.paused?.(true);
    expect(capture.track.enabled).toBe(false);
    expect(byId("sharing-status").textContent).toBe(STRINGS.paused);
    mocks.state.mockClear();
    pc.emitConnectionState("connected");
    capture.track.onmute?.();
    expect(mocks.state).not.toHaveBeenCalled();
    listeners.paused?.(false);
    expect(capture.track.enabled).toBe(true);
    expect(mocks.state).toHaveBeenLastCalledWith(expect.objectContaining({ state: "paused" }));
    capture.track.onunmute?.();
    expect(mocks.state).toHaveBeenLastCalledWith(expect.objectContaining({ state: "viewing" }));
  });

  it("reports window mute and geometry changes, and stops sharing with Escape", async () => {
    const { mocks, capture, peers } = await connectSharing();
    const pc = peers[0];
    if (!pc) throw new Error("peer connection missing");
    pc.emitConnectionState("connected");

    capture.track.muted = true;
    capture.track.onmute?.();
    expect(byId("sharing-status").textContent).toBe(STRINGS.paused);
    expect(mocks.state).toHaveBeenLastCalledWith({
      epoch: 7,
      state: "paused",
      reason: "window_hidden",
      geometry: { widthPx: 1024, heightPx: 768 },
    });

    capture.track.muted = false;
    capture.track.onunmute?.();
    expect(byId("sharing-status").textContent).toBe(STRINGS.connected);
    expect(mocks.state).toHaveBeenLastCalledWith({
      epoch: 7,
      state: "viewing",
      geometry: { widthPx: 1024, heightPx: 768 },
    });

    const preview = byId<HTMLVideoElement>("preview-video");
    Object.defineProperty(preview, "videoWidth", { configurable: true, value: 1280 });
    Object.defineProperty(preview, "videoHeight", { configurable: true, value: 720 });
    preview.dispatchEvent(new Event("resize"));
    expect(mocks.state).toHaveBeenLastCalledWith({
      epoch: 7,
      state: "viewing",
      geometry: { widthPx: 1280, heightPx: 720 },
    });
    const callsBefore = mocks.state.mock.calls.length;
    preview.dispatchEvent(new Event("resize"));
    expect(mocks.state.mock.calls.length).toBe(callsBefore);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(mocks.captureEnded).not.toHaveBeenCalled();
    expect(capture.track.stop).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("pagehide"));
    expect(mocks.stop).toHaveBeenCalledTimes(1);
  });

  it("ends the capture when the track ends without sending stop", async () => {
    const { mocks, capture, peers } = await connectSharing();
    const pc = peers[0];
    if (!pc) throw new Error("peer connection missing");

    capture.track.onended?.();
    await flushPromises();
    expect(mocks.captureEnded).toHaveBeenCalledTimes(1);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(byId("sharing-alert").hidden).toBe(false);
    expect(byId("sharing-alert").textContent).toBe(STRINGS.windowEnded);
    expect(byId("sharing-status").textContent).toBe("");
    expect(capture.track.stop).toHaveBeenCalledTimes(1);
    expect(pc.close).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("pagehide"));
    expect(mocks.captureEnded).toHaveBeenCalledTimes(1);
    expect(mocks.stop).not.toHaveBeenCalled();
  });

  it("cleans up the peer connection and tracks on pagehide without extra IPC", async () => {
    const { mocks, listeners, capture, peers } = await connectSharing();
    const pc = peers[0];
    if (!pc) throw new Error("peer connection missing");
    pc.emitConnectionState("connected");
    mocks.answer.mockClear();
    mocks.state.mockClear();

    window.dispatchEvent(new Event("pagehide"));
    expect(pc.close).toHaveBeenCalledTimes(1);
    expect(capture.track.stop).toHaveBeenCalledTimes(1);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.deny).not.toHaveBeenCalled();
    expect(mocks.captureEnded).not.toHaveBeenCalled();
    expect(mocks.answer).not.toHaveBeenCalled();
    expect(mocks.state).not.toHaveBeenCalled();
    expect(listeners.offer).toBeNull();
    expect(listeners.ice).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(mocks.stop).not.toHaveBeenCalled();
  });

  it("rejects an offer that does not contain exactly one video m-line", async () => {
    const { mocks, listeners, peers } = await setupSharing();
    const events: string[] = [];
    mocks.reject.mockImplementation(() => {
      events.push("reject");
    });
    mocks.stop.mockImplementation(() => {
      events.push("stop");
    });

    emitOffer(listeners, {
      epoch: 7,
      seq: 1,
      sdp: `${OFFER_SDP}\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=recvonly`,
    });
    await flushPromises();
    expect(peers).toHaveLength(0);
    expect(mocks.reject).toHaveBeenCalledWith({ epoch: 7, reason: "invalid_offer" });
    expect(mocks.answer).not.toHaveBeenCalled();
    expect(events).toEqual(["reject", "stop"]);
    expect(byId("sharing-alert").textContent).toBe(STRINGS.connectionFailed);
  });

  it("rejects an offer whose only transceiver is not video", async () => {
    const { mocks, listeners, peers } = await setupSharing({
      transceivers: () => [createTransceiver("audio")],
    });

    emitOffer(listeners, { epoch: 7, seq: 1, sdp: OFFER_SDP });
    await flushPromises();
    expect(peers).toHaveLength(1);
    expect(mocks.reject).toHaveBeenCalledWith({ epoch: 7, reason: "invalid_offer" });
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(mocks.answer).not.toHaveBeenCalled();
  });

  it("reports internal_error and stops when answer creation fails", async () => {
    const { mocks, listeners, peers } = await setupSharing({ createAnswerError: true });
    emitOffer(listeners, { epoch: 7, seq: 1, sdp: OFFER_SDP });
    await flushPromises();
    expect(peers).toHaveLength(1);
    expect(mocks.reject).toHaveBeenCalledWith({ epoch: 7, reason: "internal_error" });
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(mocks.answer).not.toHaveBeenCalled();
  });

  it("stops sharing when the peer connection fails", async () => {
    const { mocks, capture, peers } = await connectSharing();
    const pc = peers[0];
    if (!pc) throw new Error("peer connection missing");

    pc.emitConnectionState("failed");
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(byId("sharing-alert").hidden).toBe(false);
    expect(byId("sharing-alert").textContent).toBe(STRINGS.connectionFailed);
    expect(byId("sharing-status").textContent).toBe("");
    expect(capture.track.stop).toHaveBeenCalledTimes(1);
    expect(pc.close).toHaveBeenCalledTimes(1);
  });
});
