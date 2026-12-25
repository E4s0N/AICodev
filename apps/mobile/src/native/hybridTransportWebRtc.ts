import type {
  HybridDuplex,
  HybridTransportCreateInput,
  HybridTransportProvider,
} from "@aicodev/client-runtime/connection";
import type { HybridTransportIce } from "@aicodev/contracts";

const HOST_READY_TIMEOUT_MS = 3_000;
const SETUP_TIMEOUT_MS = 25_000;
const STATS_BAD_RTT_MS = 1_000;
const STATS_BAD_SAMPLES = 3;
const MAX_SDP_CHARS = 1_000_000;
const MAX_QUEUED_MESSAGES = 64;

type Sender = (script: string) => void;

interface PeerSession {
  readonly id: string;
  readonly input: HybridTransportCreateInput;
  readonly messageListeners: Set<(chunk: string | Uint8Array) => void>;
  readonly closeListeners: Set<(reason: string) => void>;
  readonly pendingMessages: Array<string | Uint8Array>;
  resolveSetup: ((duplex: HybridDuplex) => void) | undefined;
  rejectSetup: ((error: Error) => void) | undefined;
  setupTimer: ReturnType<typeof setTimeout> | undefined;
  resolved: boolean;
  closed: boolean;
  answered: boolean;
  opened: boolean;
  lastRoute: string | undefined;
  badSamples: number;
}

let sender: Sender | undefined;
let hostReady = false;
const outbox: string[] = [];
const hostWaiters = new Set<() => void>();
const peers = new Map<string, PeerSession>();
let nextPeer = 0;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const commandScript = (command: Record<string, unknown>): string =>
  `window.AICodevHybridTransport && window.AICodevHybridTransport.handle(${JSON.stringify(command).replace(/</g, "\\u003c")}); true;`;

function flushOutbox(): void {
  if (!hostReady || sender === undefined) return;
  while (outbox.length > 0) {
    const script = outbox.shift();
    if (script !== undefined) sender(script);
  }
}

export function markHybridTransportHostReady(): void {
  hostReady = true;
  for (const waiter of hostWaiters) waiter();
  hostWaiters.clear();
  flushOutbox();
}

function sendHostCommand(command: Record<string, unknown>): void {
  const script = commandScript(command);
  if (hostReady && sender !== undefined) {
    sender(script);
    return;
  }
  if (outbox.length >= 128) outbox.shift();
  outbox.push(script);
}

function waitForHost(): Promise<void> {
  if (hostReady) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      hostWaiters.delete(onReady);
      reject(new Error("The mobile WebRTC bridge is unavailable."));
    }, HOST_READY_TIMEOUT_MS);
    const onReady = () => {
      clearTimeout(timer);
      resolve();
    };
    hostWaiters.add(onReady);
  });
}

function toBase64(chunk: Uint8Array): string {
  let binary = "";
  for (const byte of chunk) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = globalThis.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function notifyClose(session: PeerSession, reason: string): void {
  for (const listener of session.closeListeners) listener(reason);
  session.closeListeners.clear();
  session.messageListeners.clear();
}

function closeSession(session: PeerSession, reason: string, notify: boolean): void {
  if (session.closed) return;
  session.closed = true;
  if (session.setupTimer !== undefined) clearTimeout(session.setupTimer);
  session.setupTimer = undefined;
  peers.delete(session.id);
  sendHostCommand({ type: "close", id: session.id });
  if (session.resolved) {
    if (notify) notifyClose(session, reason);
    return;
  }
  const reject = session.rejectSetup;
  session.rejectSetup = undefined;
  session.resolveSetup = undefined;
  reject?.(new Error(`Mobile WebRTC setup failed: ${reason}`));
}

function maybeResolve(session: PeerSession): void {
  if (session.closed || session.resolved || !session.answered || !session.opened) return;
  session.resolved = true;
  if (session.setupTimer !== undefined) clearTimeout(session.setupTimer);
  session.setupTimer = undefined;
  const resolve = session.resolveSetup;
  session.resolveSetup = undefined;
  session.rejectSetup = undefined;
  const duplex: HybridDuplex = {
    send: (chunk) => {
      if (session.closed) throw new Error("The mobile WebRTC channel is closed.");
      if (typeof chunk === "string") {
        sendHostCommand({ type: "send", id: session.id, data: chunk });
      } else {
        sendHostCommand({ type: "send", id: session.id, data: toBase64(chunk), binary: true });
      }
    },
    close: () => {
      if (session.closed) return;
      session.closed = true;
      if (session.setupTimer !== undefined) clearTimeout(session.setupTimer);
      session.setupTimer = undefined;
      peers.delete(session.id);
      sendHostCommand({ type: "close", id: session.id });
      session.closeListeners.clear();
      session.messageListeners.clear();
    },
    onMessage: (listener) => {
      if (session.closed) return () => {};
      session.messageListeners.add(listener);
      return () => {
        session.messageListeners.delete(listener);
      };
    },
    onClose: (listener) => {
      if (session.closed) {
        queueMicrotask(() => listener("closed"));
        return () => {};
      }
      session.closeListeners.add(listener);
      return () => {
        session.closeListeners.delete(listener);
      };
    },
  };
  resolve?.(duplex);
  const pending = session.pendingMessages.splice(0);
  for (const chunk of pending) {
    if (typeof chunk === "string") {
      for (const listener of session.messageListeners) listener(chunk);
    } else {
      for (const listener of session.messageListeners) listener(chunk);
    }
  }
}

function handleHostRecord(message: Record<string, unknown>): void {
  if (message.type === "ready") {
    markHybridTransportHostReady();
    return;
  }
  const id = message.id;
  if (typeof id !== "string") return;
  const session = peers.get(id);
  if (session === undefined || session.closed) return;

  if (message.type === "answer") {
    const sdp = message.sdp;
    if (typeof sdp !== "string" || sdp.length === 0 || sdp.length > MAX_SDP_CHARS) return;
    if (session.answered) return;
    void session.input.sendAnswer(sdp).then(
      () => {
        session.answered = true;
        maybeResolve(session);
      },
      () => closeSession(session, "answer_rejected", true),
    );
    return;
  }
  if (message.type === "open") {
    session.opened = true;
    maybeResolve(session);
    return;
  }
  if (message.type === "message") {
    const data = message.data;
    let chunk: string | Uint8Array | undefined;
    if (message.binary === true && typeof data === "string") {
      try {
        chunk = fromBase64(data);
      } catch {
        return;
      }
    } else if (typeof data === "string") {
      chunk = data;
    }
    if (chunk === undefined) return;
    if (!session.resolved) {
      if (session.pendingMessages.length < MAX_QUEUED_MESSAGES) session.pendingMessages.push(chunk);
      return;
    }
    for (const listener of session.messageListeners) listener(chunk);
    return;
  }
  if (message.type === "stats") {
    if (!session.resolved) return;
    const route = message.route;
    if (typeof route === "string" && route !== session.lastRoute) {
      session.lastRoute = route;
      session.input.reportRoute?.(route);
    }
    const rttMs = message.rttMs;
    if (session.lastRoute !== "P2P") {
      session.badSamples = 0;
      return;
    }
    if (typeof rttMs === "number") {
      session.badSamples = rttMs > STATS_BAD_RTT_MS ? session.badSamples + 1 : 0;
      if (session.badSamples >= STATS_BAD_SAMPLES) {
        session.closed = true;
        peers.delete(session.id);
        sendHostCommand({ type: "close", id: session.id });
        notifyClose(session, "poor_quality");
      }
    }
    return;
  }
  if (message.type === "closed") {
    const reason = typeof message.reason === "string" ? message.reason : "closed";
    if (session.resolved) {
      if (session.closed) return;
      session.closed = true;
      peers.delete(session.id);
      if (session.setupTimer !== undefined) clearTimeout(session.setupTimer);
      session.setupTimer = undefined;
      notifyClose(session, reason);
    } else {
      closeSession(session, reason, false);
    }
  }
}

export function attachHybridTransportSender(next: Sender): () => void {
  sender = next;
  hostReady = false;
  outbox.length = 0;
  return () => {
    if (sender === next) sender = undefined;
  };
}

export function markHybridTransportHostUnavailable(): void {
  hostReady = false;
  sender = undefined;
  outbox.length = 0;
  for (const waiter of hostWaiters) waiter();
  hostWaiters.clear();
  for (const session of peers.values()) {
    closeSession(session, "host_unavailable", true);
  }
}

export function handleHybridTransportHostMessage(raw: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return;
  }
  if (!isRecord(parsed)) return;
  handleHostRecord(parsed);
}

export const mobileHybridTransport: HybridTransportProvider = {
  create: async (input) => {
    await waitForHost();
    const id = `hybrid-${Date.now().toString(36)}-${(nextPeer += 1).toString(36)}`;
    return new Promise<HybridDuplex>((resolve, reject) => {
      const session: PeerSession = {
        id,
        input,
        messageListeners: new Set(),
        closeListeners: new Set(),
        pendingMessages: [],
        resolveSetup: resolve,
        rejectSetup: reject,
        setupTimer: undefined,
        resolved: false,
        closed: false,
        answered: false,
        opened: false,
        lastRoute: undefined,
        badSamples: 0,
      };
      peers.set(id, session);
      session.setupTimer = setTimeout(
        () => closeSession(session, "setup_timeout", true),
        SETUP_TIMEOUT_MS,
      );
      const ice: HybridTransportIce = input.ice;
      sendHostCommand({ type: "open", id, ice, offerSdp: input.offerSdp });
    });
  },
};
