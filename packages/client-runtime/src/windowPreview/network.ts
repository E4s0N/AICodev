const routes = ["P2P", "TURN", "TURN UDP", "TURN TCP", "TURN TLS", "…"] as const;
export type PreviewRoute = (typeof routes)[number];
export interface NetworkSample {
  healthy?: boolean;
  width?: number;
  height?: number;
  route: PreviewRoute;
  rtt: number | null;
  kbps: number | null;
  fps: number | null;
  loss: number | null;
}

type Row = Record<string, unknown>;
const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export function readNetworkSample(input: unknown): NetworkSample | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Row;
  const route = routes.find((value) => value === row.route);
  if (!route) return null;
  return {
    route,
    ...(typeof row.healthy === "boolean"
      ? { healthy: row.healthy, width: number(row.width) ?? 0, height: number(row.height) ?? 0 }
      : {}),
    rtt: number(row.rtt),
    kbps: number(row.kbps),
    fps: number(row.fps),
    loss: number(row.loss),
  };
}

export function createNetworkSampler() {
  let previous: Row | undefined;
  return (rows: ReadonlyArray<Row>): NetworkSample => {
    const transport = rows.find(
      (row) => row.type === "transport" && typeof row.selectedCandidatePairId === "string",
    );
    const pair = rows.find(
      (row) =>
        row.type === "candidate-pair" &&
        (transport
          ? row.id === transport.selectedCandidatePairId
          : row.nominated === true && row.state === "succeeded"),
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
    const route: PreviewRoute = relay
      ? protocol === "udp"
        ? "TURN UDP"
        : protocol === "tcp"
          ? "TURN TCP"
          : protocol === "tls"
            ? "TURN TLS"
            : "TURN"
      : local?.candidateType && remote?.candidateType
        ? "P2P"
        : "…";
    const video = rows.find(
      (row) => row.type === "inbound-rtp" && (row.kind === "video" || row.mediaType === "video"),
    );
    const delta = (key: string) => {
      const before = number(previous?.[key]),
        after = number(video?.[key]);
      return before === null || after === null || previous?.id !== video?.id
        ? null
        : Math.max(0, after - before);
    };
    const ms = delta("timestamp"),
      bytes = delta("bytesReceived"),
      frames = delta("framesDecoded");
    const lost = delta("packetsLost"),
      received = delta("packetsReceived");
    previous = video;
    const seconds = number(pair?.currentRoundTripTime);
    return {
      route,
      rtt: seconds === null ? null : Math.round(seconds * 1000),
      kbps: ms && bytes !== null ? Math.round((bytes * 8) / ms) : null,
      fps:
        ms && frames !== null ? Math.round((frames * 1000) / ms) : number(video?.framesPerSecond),
      loss:
        lost !== null && received !== null && lost + received > 0
          ? Math.round((lost * 1000) / (lost + received)) / 10
          : null,
    };
  };
}
