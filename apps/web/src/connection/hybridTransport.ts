import type {
  HybridDuplex,
  HybridTransportCreateInput,
  HybridTransportProvider,
} from "@aicodev/client-runtime/connection";

const ICE_GATHER_TIMEOUT_MS = 3_500;
const DATACHANNEL_OPEN_TIMEOUT_MS = 20_000;
const QUALITY_SAMPLE_MS = 2_000;
const BAD_RTT_MS = 1_000;
const BAD_SAMPLES_BEFORE_FALLBACK = 3;

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(finish, ICE_GATHER_TIMEOUT_MS);
    function finish() {
      window.clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onChange);
      resolve();
    }
    function onChange() {
      if (pc.iceGatheringState === "complete") finish();
    }
    pc.addEventListener("icegatheringstatechange", onChange);
  });
}

function sampleRoute(pc: RTCPeerConnection, stats: RTCStatsReport) {
  const rows = [...stats.values()].map((row) => asRecord(row));
  const transport = rows.find((row) => row.type === "transport");
  const selectedId = transport?.selectedCandidatePairId;
  const pair =
    (typeof selectedId === "string"
      ? rows.find((row) => row.type === "candidate-pair" && row.id === selectedId)
      : undefined) ??
    rows.find(
      (row) => row.type === "candidate-pair" && row.nominated === true && row.state === "succeeded",
    );
  const local = rows.find(
    (row) => row.type === "local-candidate" && row.id === pair?.localCandidateId,
  );
  const remote = rows.find(
    (row) => row.type === "remote-candidate" && row.id === pair?.remoteCandidateId,
  );
  const relay =
    local?.candidateType === "relay"
      ? local
      : remote?.candidateType === "relay"
        ? remote
        : undefined;
  const protocol = relay?.relayProtocol;
  const route = relay
    ? protocol === "udp"
      ? "TURN UDP"
      : protocol === "tcp"
        ? "TURN TCP"
        : protocol === "tls"
          ? "TURN TLS"
          : "TURN"
    : local?.candidateType !== undefined && remote?.candidateType !== undefined
      ? "P2P"
      : undefined;
  const rtt =
    typeof pair?.currentRoundTripTime === "number"
      ? Math.round(pair.currentRoundTripTime * 1000)
      : undefined;
  return { route, rtt };
}

function createWebHybridTransport(): HybridTransportProvider {
  return {
    create: async (input: HybridTransportCreateInput): Promise<HybridDuplex> => {
      const pc = new RTCPeerConnection({
        iceServers: input.ice.iceServers.map((server) => ({
          urls: server.urls,
          ...(server.username === undefined ? {} : { username: server.username }),
          ...(server.credential === undefined ? {} : { credential: server.credential }),
        })),
        iceTransportPolicy: input.ice.iceTransportPolicy,
      });
      const messageListeners = new Set<(chunk: string | Uint8Array) => void>();
      const closeListeners = new Set<(reason: string) => void>();
      let closed = false;
      let channel: RTCDataChannel | undefined;
      let statsTimer: number | undefined;
      let lastRoute: string | undefined;
      let badSamples = 0;

      const cleanup = () => {
        if (statsTimer !== undefined) window.clearInterval(statsTimer);
        statsTimer = undefined;
        try {
          channel?.close();
        } catch {
          // The data channel is already closing.
        }
        try {
          pc.close();
        } catch {
          // The peer connection is already closed.
        }
      };
      const notifyClose = (reason: string) => {
        if (closed) return;
        closed = true;
        cleanup();
        for (const listener of closeListeners) listener(reason);
        closeListeners.clear();
        messageListeners.clear();
      };

      try {
        const opened = new Promise<RTCDataChannel>((resolve, reject) => {
          const timer = window.setTimeout(
            () => reject(new Error("Data channel open timed out.")),
            DATACHANNEL_OPEN_TIMEOUT_MS,
          );
          pc.ondatachannel = (event) => {
            const dc = event.channel;
            channel = dc;
            dc.onopen = () => {
              window.clearTimeout(timer);
              resolve(dc);
            };
            dc.onmessage = (message) => {
              const data: unknown = message.data;
              if (typeof data === "string") {
                for (const listener of messageListeners) listener(data);
              } else if (data instanceof ArrayBuffer) {
                for (const listener of messageListeners) listener(new Uint8Array(data));
              }
            };
            dc.onclose = () => {
              window.clearTimeout(timer);
              notifyClose("data_channel_closed");
              reject(new Error("Data channel closed before it opened."));
            };
            dc.onerror = () => {
              window.clearTimeout(timer);
              notifyClose("data_channel_error");
              reject(new Error("Data channel error before open."));
            };
          };
        });
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === "failed" || pc.connectionState === "closed") {
            notifyClose(`peer_${pc.connectionState}`);
          }
        };
        await pc.setRemoteDescription({ type: "offer", sdp: input.offerSdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await waitForIceGathering(pc);
        const localSdp = pc.localDescription?.sdp;
        if (localSdp === undefined) throw new Error("WebRTC answer SDP was not created.");
        await input.sendAnswer(localSdp);
        const dc = await opened;
        if (closed) throw new Error("Data channel closed while connecting.");
        statsTimer = window.setInterval(() => {
          if (closed) return;
          void pc
            .getStats()
            .then((stats) => {
              if (closed) return;
              const sample = sampleRoute(pc, stats);
              if (sample.route !== undefined && sample.route !== lastRoute) {
                lastRoute = sample.route;
                input.reportRoute?.(sample.route);
              }
              if (lastRoute === "P2P" && sample.rtt !== undefined) {
                badSamples = sample.rtt > BAD_RTT_MS ? badSamples + 1 : 0;
                if (badSamples >= BAD_SAMPLES_BEFORE_FALLBACK) {
                  notifyClose("poor_quality");
                }
              } else {
                badSamples = 0;
              }
            })
            .catch(() => undefined);
        }, QUALITY_SAMPLE_MS);
        return {
          send: (chunk) => {
            if (closed || dc.readyState !== "open") {
              throw new Error("WebRTC data channel is not open.");
            }
            if (typeof chunk === "string") dc.send(chunk);
            else dc.send(chunk as Uint8Array<ArrayBuffer>);
          },
          close: () => {
            if (closed) return;
            closed = true;
            cleanup();
          },
          onMessage: (listener) => {
            messageListeners.add(listener);
            return () => {
              messageListeners.delete(listener);
            };
          },
          onClose: (listener) => {
            if (closed) {
              queueMicrotask(() => listener("closed"));
              return () => {};
            }
            closeListeners.add(listener);
            return () => {
              closeListeners.delete(listener);
            };
          },
        };
      } catch (cause) {
        closed = true;
        cleanup();
        throw cause;
      }
    },
  };
}

export const webHybridTransport: HybridTransportProvider = createWebHybridTransport();
