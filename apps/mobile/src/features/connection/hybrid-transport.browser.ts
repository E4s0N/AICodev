declare global {
  interface Window {
    ReactNativeWebView: { postMessage: (message: string) => void };
    AICodevHybridTransport?: { handle: (command: unknown) => void };
  }
}

interface PeerSession {
  readonly id: string;
  readonly pc: RTCPeerConnection;
  dc: RTCDataChannel | undefined;
  statsTimer: number | undefined;
  closed: boolean;
  intentional: boolean;
  lastRoute: string | undefined;
  lastRtt: number | undefined;
}

const ICE_GATHER_TIMEOUT_MS = 3_500;
const STATS_INTERVAL_MS = 2_000;
const sessions = new Map<string, PeerSession>();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const post = (message: Record<string, unknown>): void => {
  try {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- The native WebView bridge takes one string.
    window.ReactNativeWebView.postMessage(JSON.stringify(message));
  } catch {
    // The host WebView is gone; the native side cleans up on timeout.
  }
};

function cleanup(session: PeerSession, reason: string | undefined): void {
  if (session.closed) return;
  session.closed = true;
  if (session.statsTimer !== undefined) window.clearInterval(session.statsTimer);
  session.statsTimer = undefined;
  sessions.delete(session.id);
  try {
    session.dc?.close();
  } catch {
    // Already closed.
  }
  try {
    session.pc.close();
  } catch {
    // Already closed.
  }
  if (reason !== undefined && !session.intentional) {
    post({ type: "closed", id: session.id, reason });
  }
}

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

function routeFromStats(rows: Record<string, unknown>[]) {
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
  const route = relay
    ? relay.relayProtocol === "udp"
      ? "TURN UDP"
      : relay.relayProtocol === "tcp"
        ? "TURN TCP"
        : relay.relayProtocol === "tls"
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

function startStats(session: PeerSession): void {
  const sample = () => {
    if (session.closed) return;
    void session.pc
      .getStats()
      .then((report) => {
        if (session.closed) return;
        const rows: Record<string, unknown>[] = [];
        report.forEach((row: unknown) => {
          if (isRecord(row)) rows.push(row);
        });
        const { route, rtt } = routeFromStats(rows);
        if (route === session.lastRoute && rtt === session.lastRtt) return;
        session.lastRoute = route;
        session.lastRtt = rtt;
        post({
          type: "stats",
          id: session.id,
          ...(route === undefined ? {} : { route }),
          ...(rtt === undefined ? {} : { rttMs: rtt }),
        });
      })
      .catch(() => undefined);
  };
  session.statsTimer = window.setInterval(sample, STATS_INTERVAL_MS);
  window.setTimeout(sample, 300);
}

async function openSession(command: Record<string, unknown>): Promise<void> {
  const id = command.id;
  const ice = command.ice;
  const offerSdp = command.offerSdp;
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    id.length > 128 ||
    !isRecord(ice) ||
    (ice.iceTransportPolicy !== "all" && ice.iceTransportPolicy !== "relay") ||
    !Array.isArray(ice.iceServers) ||
    typeof offerSdp !== "string" ||
    offerSdp.length === 0
  ) {
    return;
  }
  if (sessions.has(id)) return;
  const iceServers: RTCIceServer[] = [];
  for (const server of ice.iceServers) {
    if (!isRecord(server) || typeof server.urls !== "string") continue;
    iceServers.push({
      urls: server.urls,
      ...(typeof server.username === "string" ? { username: server.username } : {}),
      ...(typeof server.credential === "string" ? { credential: server.credential } : {}),
    });
  }
  const pc = new RTCPeerConnection({
    iceServers,
    iceTransportPolicy: ice.iceTransportPolicy,
  });
  const session: PeerSession = {
    id,
    pc,
    dc: undefined,
    statsTimer: undefined,
    closed: false,
    intentional: false,
    lastRoute: undefined,
    lastRtt: undefined,
  };
  sessions.set(id, session);
  pc.ondatachannel = (event) => {
    if (session.closed) return;
    const dc = event.channel;
    session.dc = dc;
    dc.binaryType = "arraybuffer";
    dc.onopen = () => {
      if (session.closed) return;
      post({ type: "open", id });
      startStats(session);
    };
    dc.onmessage = (message) => {
      if (session.closed) return;
      if (typeof message.data === "string") {
        post({ type: "message", id, data: message.data });
      } else if (message.data instanceof ArrayBuffer) {
        let binary = "";
        const bytes = new Uint8Array(message.data);
        for (const byte of bytes) binary += String.fromCharCode(byte);
        post({ type: "message", id, data: window.btoa(binary), binary: true });
      }
    };
    dc.onclose = () => cleanup(session, "data_channel_closed");
    dc.onerror = () => cleanup(session, "data_channel_error");
  };
  pc.onconnectionstatechange = () => {
    const state = pc.connectionState;
    if (state === "failed" || state === "closed") cleanup(session, `peer_${state}`);
  };
  try {
    await pc.setRemoteDescription({ type: "offer", sdp: offerSdp });
    if (session.closed) return;
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIceGathering(pc);
    if (session.closed) return;
    const sdp = pc.localDescription?.sdp;
    if (sdp === undefined) throw new Error("missing_answer");
    post({ type: "answer", id, sdp });
  } catch {
    cleanup(session, "offer_failed");
  }
}

function sendMessage(command: Record<string, unknown>): void {
  const id = command.id;
  if (typeof id !== "string") return;
  const session = sessions.get(id);
  if (session === undefined || session.closed || session.dc?.readyState !== "open") return;
  try {
    if (typeof command.data !== "string") return;
    if (command.binary === true) {
      const binary = window.atob(command.data);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1)
        bytes[index] = binary.charCodeAt(index);
      session.dc.send(bytes);
    } else {
      session.dc.send(command.data);
    }
  } catch {
    cleanup(session, "send_failed");
  }
}

window.AICodevHybridTransport = {
  handle(command: unknown) {
    if (!isRecord(command) || typeof command.id !== "string") return;
    if (command.type === "open") {
      void openSession(command);
      return;
    }
    if (command.type === "send") {
      sendMessage(command);
      return;
    }
    if (command.type === "close") {
      const session = sessions.get(command.id);
      if (session !== undefined) {
        session.intentional = true;
        cleanup(session, undefined);
      }
    }
  },
};

post({ type: "ready" });
