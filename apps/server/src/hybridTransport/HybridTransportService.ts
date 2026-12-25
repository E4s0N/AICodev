// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-timers-in-effect, effecttsgo/global-date, effecttsgo/global-date-in-effect -- Native WebRTC callbacks and Coturn REST HMAC live outside Effect's clock and crypto.
import * as NodeCrypto from "node:crypto";
import type { DataChannel, IceServer } from "node-datachannel";
import { PeerConnection } from "node-datachannel";
import {
  HybridTransportAnswerInput,
  HybridTransportAnswerResult,
  HybridTransportCloseInput,
  HybridTransportCloseResult,
  HybridTransportIce,
  HybridTransportOpenResult,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@aicodev/contracts";
import {
  SOCKET_ACK_WINDOW_QUERY_PARAM,
  SOCKET_FRAME_PARTS_QUERY_PARAM,
} from "@aicodev/shared/socketFrameParts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";

interface IceConfig {
  readonly enabled: boolean;
  readonly urls: ReadonlyArray<string>;
  readonly sharedSecret?: string;
  readonly policy: "auto" | "direct" | "relay";
}

interface PeerRecord {
  readonly id: string;
  readonly session: AuthenticatedSession;
  readonly pc: PeerConnection;
  readonly dc: DataChannel;
  readonly createdAtMs: number;
  closed: boolean;
  bridgeWs: WebSocket | undefined;
  bridgeOpen: boolean;
  readonly queued: Array<string | Uint8Array>;
  expiryTimer: ReturnType<typeof setTimeout> | undefined;
}

interface BridgeTicket {
  readonly session: AuthenticatedSession;
  readonly transportId: string;
  readonly expiresAtMs: number;
}

const ICE_URL =
  /^(stun|turn|turns):([a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(?::(\d{1,5}))?(\?transport=(?:udp|tcp))?$/;
const HYBRID_TURN_TTL_SECONDS = 12 * 60 * 60;
const PEER_SETUP_TIMEOUT_MS = 25_000;
const BRIDGE_TICKET_TTL_MS = 15_000;
const OFFER_GATHER_TIMEOUT_MS = 3_000;
const MAX_QUEUED_BRIDGE_BYTES = 4 * 1024 * 1024;
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function validUrl(value: string): boolean {
  return ICE_URL.test(value);
}

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const parseConfig = Effect.fn("HybridTransportService.parseConfig")(function* (
  fs: FileSystem.FileSystem,
  file: string,
) {
  if (!(yield* fs.exists(file))) return undefined;
  const parsed = yield* fs.readFileString(file).pipe(Effect.flatMap(decodeJson));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const raw = parsed as Record<string, unknown>;
  const urls = Array.isArray(raw.urls)
    ? raw.urls.filter((value): value is string => typeof value === "string" && validUrl(value))
    : [];
  if (urls.length === 0 || urls.length > 8) return undefined;
  const sharedSecret =
    typeof raw.sharedSecret === "string" && raw.sharedSecret.length >= 32
      ? raw.sharedSecret
      : undefined;
  if (urls.some((url) => !url.startsWith("stun:")) && sharedSecret === undefined) return undefined;
  const policy =
    raw.policy === "direct" || raw.policy === "relay" || raw.policy === "auto"
      ? raw.policy
      : raw.relayOnly === true
        ? "relay"
        : "auto";
  return {
    enabled: raw.enabled !== false,
    urls,
    ...(sharedSecret === undefined ? {} : { sharedSecret }),
    policy,
  } satisfies IceConfig;
});

function turnPort(value: string | undefined): number {
  if (value === undefined) return 3478;
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 3478;
}

function issueIce(config: IceConfig, id: string): HybridTransportIce | undefined {
  const urls = config.urls.filter(validUrl);
  const hasTurn = urls.some((url) => url.startsWith("turn:") || url.startsWith("turns:"));
  if (config.policy === "relay" && (!hasTurn || config.sharedSecret === undefined))
    return undefined;
  const username = `${Math.floor(Date.now() / 1000) + HYBRID_TURN_TTL_SECONDS}:hybrid:${id}`;
  const credential =
    hasTurn && config.sharedSecret !== undefined
      ? NodeCrypto.createHmac("sha1", config.sharedSecret).update(username).digest("base64")
      : undefined;
  const iceServers = urls
    .filter((url) => url.startsWith("stun:") || config.policy !== "direct")
    .map((url) => {
      if (url.startsWith("stun:") || config.policy === "direct" || credential === undefined) {
        return { urls: url };
      }
      return { urls: url, username, credential };
    });
  return {
    iceTransportPolicy: config.policy === "relay" ? "relay" : "all",
    iceServers,
  };
}

function toNodeIceServers(ice: HybridTransportIce): Array<string | IceServer> {
  const servers: Array<string | IceServer> = [];
  for (const server of ice.iceServers) {
    if (server.urls.startsWith("stun:")) {
      servers.push(server.urls);
      continue;
    }
    if (server.username === undefined || server.credential === undefined) continue;
    const match = ICE_URL.exec(server.urls);
    if (match === null) continue;
    const scheme = match[1]!;
    const hostname = match[2]!;
    const port = turnPort(match[3]);
    const transport = match[4];
    const relayType =
      scheme === "turns" ? "TurnTls" : transport === "?transport=tcp" ? "TurnTcp" : "TurnUdp";
    servers.push({
      hostname,
      port,
      username: server.username,
      password: server.credential,
      relayType,
    });
  }
  return servers;
}

async function waitForOfferSdp(pc: PeerConnection, timeoutMs: number): Promise<string | undefined> {
  const startedAt = Date.now();
  let completeAt: number | undefined;
  for (;;) {
    const state = pc.gatheringState();
    const description = pc.localDescription();
    if (state === "complete") {
      completeAt ??= Date.now();
      if ((description?.sdp.includes("a=candidate") ?? false) || Date.now() - completeAt >= 150) {
        if (description?.sdp) return description.sdp;
      }
    }
    if (Date.now() - startedAt >= timeoutMs) {
      return description?.sdp;
    }
    await delay(20);
  }
}

function messageBytes(value: unknown): string | Uint8Array | undefined {
  if (typeof value === "string") return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return undefined;
}

function tryCreatePeer(
  id: string,
  iceServers: ReadonlyArray<string | IceServer>,
  iceTransportPolicy: "all" | "relay",
) {
  try {
    const pc = new PeerConnection(`aicodev-hybrid-${id}`, {
      iceServers: [...iceServers],
      iceTransportPolicy,
    });
    return { pc, dc: pc.createDataChannel("rpc") };
  } catch {
    return undefined;
  }
}

function trySetLocalDescription(pc: PeerConnection): boolean {
  try {
    pc.setLocalDescription();
    return true;
  } catch {
    return false;
  }
}

function trySetRemoteDescription(pc: PeerConnection, sdp: string): boolean {
  try {
    pc.setRemoteDescription(sdp, "answer");
    return true;
  } catch {
    return false;
  }
}

export class HybridTransportService extends Context.Service<
  HybridTransportService,
  {
    readonly open: (session: AuthenticatedSession) => Effect.Effect<HybridTransportOpenResult>;
    readonly answer: (
      session: AuthenticatedSession,
      input: HybridTransportAnswerInput,
    ) => Effect.Effect<HybridTransportAnswerResult>;
    readonly close: (
      session: AuthenticatedSession,
      input: HybridTransportCloseInput,
    ) => Effect.Effect<HybridTransportCloseResult>;
    readonly consumeBridgeTicket: (
      ticket: string,
    ) => Effect.Effect<AuthenticatedSession | undefined>;
  }
>()("@aicodev/cli/hybridTransport/HybridTransportService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const iceFile = path.join(config.secretsDir, "window-preview-ice.json");
  const context = yield* Effect.context<never>();
  const runFork = (effect: Effect.Effect<void>) => Effect.runForkWith(context)(effect);
  const peers = new Map<string, PeerRecord>();
  const bridgeTickets = new Map<string, BridgeTicket>();

  const logInfo = (message: string, fields: Record<string, unknown>) =>
    runFork(Effect.logInfo(message, fields));
  const logWarning = (message: string, fields: Record<string, unknown>) =>
    runFork(Effect.logWarning(message, fields));

  const dispose = (record: PeerRecord, reason: string) => {
    if (record.closed) return;
    record.closed = true;
    if (record.expiryTimer !== undefined) clearTimeout(record.expiryTimer);
    record.expiryTimer = undefined;
    peers.delete(record.id);
    for (const [ticket, entry] of bridgeTickets) {
      if (entry.transportId === record.id) bridgeTickets.delete(ticket);
    }
    const ws = record.bridgeWs;
    record.bridgeWs = undefined;
    record.bridgeOpen = false;
    try {
      ws?.close(1000, "hybrid transport closed");
    } catch {
      // The bridge already closed.
    }
    try {
      record.dc.close();
    } catch {
      // The data channel already closed.
    }
    try {
      record.pc.close();
    } catch {
      // The peer connection already closed.
    }
    logInfo("Hybrid transport peer closed.", {
      transportId: record.id,
      sessionId: record.session.sessionId,
      reason,
      lifetimeMs: Date.now() - record.createdAtMs,
    });
  };

  const startBridge = (record: PeerRecord) => {
    if (record.closed || record.bridgeWs !== undefined) return;
    const ticket = NodeCrypto.randomUUID();
    bridgeTickets.set(ticket, {
      session: record.session,
      transportId: record.id,
      expiresAtMs: Date.now() + BRIDGE_TICKET_TTL_MS,
    });
    const port = config.port;
    if (!Number.isInteger(port) || port <= 0) {
      logWarning("Hybrid transport cannot open its loopback RPC bridge without a bound port.", {
        transportId: record.id,
        port,
      });
      dispose(record, "missing_port");
      return;
    }
    let ws: WebSocket;
    try {
      const url = new URL(`ws://127.0.0.1:${port}/ws`);
      url.searchParams.set(
        ORCHESTRATION_PROTOCOL_QUERY_PARAM,
        String(ORCHESTRATION_PROTOCOL_VERSION),
      );
      url.searchParams.set("hybridBridge", ticket);
      url.searchParams.set(SOCKET_FRAME_PARTS_QUERY_PARAM, "1");
      url.searchParams.set(SOCKET_ACK_WINDOW_QUERY_PARAM, "4");
      ws = new WebSocket(url);
      ws.binaryType = "arraybuffer";
    } catch (cause) {
      logWarning("Hybrid transport could not create its loopback RPC bridge.", {
        transportId: record.id,
        cause: String(cause),
      });
      dispose(record, "bridge_create_failed");
      return;
    }
    record.bridgeWs = ws;
    ws.addEventListener("open", () => {
      if (record.closed || record.bridgeWs !== ws) return;
      record.bridgeOpen = true;
      logInfo("Hybrid transport bridge connected.", {
        transportId: record.id,
        sessionId: record.session.sessionId,
        queuedMessages: record.queued.length,
      });
      for (const item of record.queued.splice(0)) {
        ws.send(item);
      }
    });
    ws.addEventListener("message", (event) => {
      if (record.closed || !record.dc.isOpen()) return;
      const data = messageBytes(event.data);
      if (data === undefined) return;
      if (typeof data === "string") record.dc.sendMessage(data);
      else record.dc.sendMessageBinary(Buffer.from(data));
    });
    ws.addEventListener("close", () => {
      if (record.bridgeWs === ws) dispose(record, "bridge_closed");
    });
    ws.addEventListener("error", () => {
      if (record.bridgeWs === ws) dispose(record, "bridge_error");
    });
  };

  const open = Effect.fn("HybridTransportService.open")(function* (session: AuthenticatedSession) {
    const parsedConfig = yield* parseConfig(fs, iceFile).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Cannot load secrets/window-preview-ice.json for hybrid transport.", {
          cause,
        }).pipe(Effect.as(undefined)),
      ),
    );
    if (parsedConfig === undefined || !parsedConfig.enabled) {
      return { available: false } satisfies HybridTransportOpenResult;
    }
    const id = NodeCrypto.randomUUID();
    const ice = issueIce(parsedConfig, id);
    if (ice === undefined) return { available: false } satisfies HybridTransportOpenResult;
    const nodeIceServers = toNodeIceServers(ice);
    const created = tryCreatePeer(id, nodeIceServers, ice.iceTransportPolicy);
    if (created === undefined) {
      logWarning("Hybrid transport WebRTC peer could not be created.", {
        sessionId: session.sessionId,
      });
      return { available: false } satisfies HybridTransportOpenResult;
    }
    const { pc, dc } = created;
    const record: PeerRecord = {
      id,
      session,
      pc,
      dc,
      createdAtMs: Date.now(),
      closed: false,
      bridgeWs: undefined,
      bridgeOpen: false,
      queued: [],
      expiryTimer: undefined,
    };
    peers.set(id, record);
    record.expiryTimer = setTimeout(() => dispose(record, "setup_timeout"), PEER_SETUP_TIMEOUT_MS);
    record.expiryTimer.unref?.();
    dc.onOpen(() => {
      if (record.closed) return;
      if (record.expiryTimer !== undefined) clearTimeout(record.expiryTimer);
      record.expiryTimer = undefined;
      logInfo("Hybrid transport data channel opened.", {
        transportId: record.id,
        sessionId: session.sessionId,
        setupMs: Date.now() - record.createdAtMs,
      });
      startBridge(record);
    });
    dc.onClosed(() => dispose(record, "data_channel_closed"));
    dc.onError((error) => {
      logWarning("Hybrid transport data channel error.", {
        transportId: record.id,
        error,
      });
    });
    dc.onMessage((message) => {
      if (record.closed) return;
      const data = message instanceof ArrayBuffer ? new Uint8Array(message) : message;
      if (record.bridgeOpen && record.bridgeWs?.readyState === WebSocket.OPEN) {
        record.bridgeWs.send(data);
        return;
      }
      const size = typeof data === "string" ? Buffer.byteLength(data) : data.byteLength;
      const queuedBytes = record.queued.reduce(
        (total, item) =>
          total + (typeof item === "string" ? Buffer.byteLength(item) : item.byteLength),
        0,
      );
      if (queuedBytes + size > MAX_QUEUED_BRIDGE_BYTES) {
        dispose(record, "bridge_queue_overflow");
        return;
      }
      record.queued.push(typeof data === "string" ? data : new Uint8Array(data));
    });
    pc.onStateChange((state) => {
      if (state === "failed" || state === "closed") dispose(record, `peer_${state}`);
    });
    const sdp = trySetLocalDescription(pc)
      ? yield* Effect.promise(() => waitForOfferSdp(pc, OFFER_GATHER_TIMEOUT_MS))
      : undefined;
    if (sdp === undefined) {
      dispose(record, "offer_failed");
      logWarning("Hybrid transport offer could not be gathered.", {
        sessionId: session.sessionId,
      });
      return { available: false } satisfies HybridTransportOpenResult;
    }
    logInfo("Hybrid transport offer ready.", {
      transportId: id,
      sessionId: session.sessionId,
      icePolicy: ice.iceTransportPolicy,
      iceServerCount: ice.iceServers.length,
      candidateCount: sdp.split("a=candidate").length - 1,
      relayCandidateCount: sdp.split(" typ relay").length - 1,
    });
    return {
      available: true,
      transportId: id,
      sdp,
      ice,
    } satisfies HybridTransportOpenResult;
  });

  const answer = Effect.fn("HybridTransportService.answer")(function* (
    session: AuthenticatedSession,
    input: HybridTransportAnswerInput,
  ) {
    const record = peers.get(input.transportId);
    if (record === undefined || record.closed || record.session.sessionId !== session.sessionId) {
      return { ok: false } satisfies HybridTransportAnswerResult;
    }
    const accepted = yield* Effect.sync(() => trySetRemoteDescription(record.pc, input.sdp));
    if (!accepted) {
      logWarning("Hybrid transport answer was rejected.", {
        transportId: input.transportId,
      });
      dispose(record, "answer_rejected");
      return { ok: false } satisfies HybridTransportAnswerResult;
    }
    if (record.expiryTimer !== undefined) clearTimeout(record.expiryTimer);
    record.expiryTimer = setTimeout(
      () => dispose(record, "connect_timeout"),
      PEER_SETUP_TIMEOUT_MS,
    );
    record.expiryTimer.unref?.();
    return { ok: true } satisfies HybridTransportAnswerResult;
  });

  const close = Effect.fn("HybridTransportService.close")(function* (
    session: AuthenticatedSession,
    input: HybridTransportCloseInput,
  ) {
    yield* Effect.sync(() => {
      const record = peers.get(input.transportId);
      if (record !== undefined && record.session.sessionId === session.sessionId) {
        dispose(record, "client_closed");
      }
    });
    return {} satisfies HybridTransportCloseResult;
  });

  const consumeBridgeTicket = Effect.fn("HybridTransportService.consumeBridgeTicket")(function* (
    ticket: string,
  ) {
    return yield* Effect.sync(() => {
      const entry = bridgeTickets.get(ticket);
      if (entry === undefined) return undefined;
      bridgeTickets.delete(ticket);
      if (entry.expiresAtMs < Date.now()) return undefined;
      return entry.session;
    });
  });

  return HybridTransportService.of({ open, answer, close, consumeBridgeTicket });
});

export const layer = Layer.effect(HybridTransportService, make);
