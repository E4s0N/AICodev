import {
  readNetworkSample,
  type NetworkSample,
} from "@aicodev/client-runtime/windowPreview/network";
import type { WindowPreviewIce } from "@aicodev/contracts";

export const WINDOW_PREVIEW_STREAM_MAX_SDP_BYTES = 64 * 1024;
export const WINDOW_PREVIEW_STREAM_MAX_ICE_BYTES = 4 * 1024;
export const WINDOW_PREVIEW_STREAM_MAX_DETAIL_BYTES = 512;
export const WINDOW_PREVIEW_STREAM_MAX_REASON_BYTES = 256;

export const WINDOW_PREVIEW_STREAM_ERROR_CODES = [
  "unsupported",
  "offer_failed",
  "media_failed",
  "connection_failed",
] as const;

export type WindowPreviewStreamErrorCode = (typeof WINDOW_PREVIEW_STREAM_ERROR_CODES)[number];

export interface WindowPreviewStreamConfiguration {
  readonly ice?: WindowPreviewIce | undefined;
  readonly epoch: number;
}

export type WindowPreviewStreamMessage =
  | { readonly type: "network"; readonly epoch: number; readonly sample: NetworkSample }
  | {
      readonly type: "offer";
      readonly epoch: number;
      readonly sdp: string;
    }
  | {
      readonly type: "first-frame";
      readonly epoch?: number;
    }
  | {
      readonly type: "error";
      readonly code: WindowPreviewStreamErrorCode;
      readonly detail?: string;
    };

const WINDOW_PREVIEW_STREAM_CSP =
  "default-src 'none'; media-src blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const utf8ByteLength = (value: string): number => {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
};

export function isWindowPreviewStreamEpoch(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isWindowPreviewStreamSdp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    utf8ByteLength(value) <= WINDOW_PREVIEW_STREAM_MAX_SDP_BYTES
  );
}

export function isWindowPreviewStreamIceCandidate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    utf8ByteLength(value) <= WINDOW_PREVIEW_STREAM_MAX_ICE_BYTES
  );
}

export function isWindowPreviewStreamRejectReason(value: unknown): value is string {
  return (
    typeof value === "string" && utf8ByteLength(value) <= WINDOW_PREVIEW_STREAM_MAX_REASON_BYTES
  );
}

export function isWindowPreviewStreamErrorCode(
  value: unknown,
): value is WindowPreviewStreamErrorCode {
  return (
    typeof value === "string" &&
    (WINDOW_PREVIEW_STREAM_ERROR_CODES as readonly string[]).includes(value)
  );
}

/** Validates messages the WebView posts back to React Native. */
export function windowPreviewStreamMessage(data: string): WindowPreviewStreamMessage | null {
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isRecord(message)) return null;
  const type = message["type"];
  if (type === "network") {
    const epoch = message["epoch"];
    const sample = readNetworkSample(message["sample"]);
    return isWindowPreviewStreamEpoch(epoch) && sample ? { type, epoch, sample } : null;
  }
  if (type === "offer") {
    const epoch = message["epoch"];
    const sdp = message["sdp"];
    if (!isWindowPreviewStreamEpoch(epoch) || !isWindowPreviewStreamSdp(sdp)) return null;
    return { type: "offer", epoch, sdp };
  }
  if (type === "first-frame") {
    const epoch = message["epoch"];
    if (epoch === undefined) return { type: "first-frame" };
    if (!isWindowPreviewStreamEpoch(epoch)) return null;
    return { type: "first-frame", epoch };
  }
  if (type === "error") {
    const code = message["code"];
    if (!isWindowPreviewStreamErrorCode(code)) return null;
    const detail = message["detail"];
    if (detail === undefined) return { type: "error", code };
    if (
      typeof detail !== "string" ||
      utf8ByteLength(detail) > WINDOW_PREVIEW_STREAM_MAX_DETAIL_BYTES
    ) {
      return null;
    }
    return { type: "error", code, detail };
  }
  return null;
}

export function windowPreviewStreamDocument(
  configuration: WindowPreviewStreamConfiguration,
  script: string,
): string {
  const rawEpoch: unknown = isRecord(configuration) ? configuration["epoch"] : undefined;
  if (!isWindowPreviewStreamEpoch(rawEpoch)) {
    throw new RangeError("Window preview stream epoch must be a non-negative safe integer.");
  }
  const ice = configuration.ice;
  const safeConfiguration = JSON.stringify({
    epoch: rawEpoch,
    ice: ice && {
      iceTransportPolicy: ice.iceTransportPolicy,
      iceServers: ice.iceServers.map(({ urls, username, credential }) => ({
        urls,
        username,
        credential,
      })),
    },
  }).replace(/</g, "\\u003c");
  const safeScript = script.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta name="color-scheme" content="dark"><meta http-equiv="Content-Security-Policy" content="${WINDOW_PREVIEW_STREAM_CSP}"><style>html,body{margin:0;width:100%;height:100%;background:#000;overflow:hidden}video{position:fixed;inset:0;width:100%;height:100%;object-fit:contain;background:#000;display:block;pointer-events:none}</style></head><body><script>(function(){var failed=false;function fail(){if(failed)return;failed=true;try{if(window.AICodevWindowPreviewStream&&typeof window.AICodevWindowPreviewStream.stop==="function")window.AICodevWindowPreviewStream.stop()}catch(e){}try{window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify({type:"error",code:"offer_failed",detail:"page_error"}))}catch(e){}}window.addEventListener("error",fail);window.addEventListener("unhandledrejection",fail);window.__aicodevWindowPreviewFail=fail})();\n${safeScript}\ntry{if(window.AICodevWindowPreviewStream&&typeof window.AICodevWindowPreviewStream.start==="function"){window.AICodevWindowPreviewStream.start(${safeConfiguration})}else{window.__aicodevWindowPreviewFail()}}catch(e){window.__aicodevWindowPreviewFail()}</script></body></html>`;
}

/**
 * Builds the injectJavaScript body for a native bridge call, or null when the current epoch or
 * payload is invalid. Values are serialized with JSON.stringify and never interpolated raw.
 */
export function windowPreviewStreamInjection(
  currentEpoch: number,
  command: unknown,
): string | null {
  if (!isWindowPreviewStreamEpoch(currentEpoch) || !isRecord(command)) return null;
  const target = "window.AICodevWindowPreviewStream";
  const method = command["method"];
  if (method === "restartIce") return `${target}?.restartIce()`;
  if (method === "stop") return `${target}?.stop()`;
  if (method === "setPaused") {
    const paused = command["paused"];
    if (typeof paused !== "boolean") return null;
    return `${target}?.setPaused(${JSON.stringify(paused)})`;
  }
  if (method === "setViewTransform") {
    const scale = command["scale"];
    const offsetX = command["offsetX"];
    const offsetY = command["offsetY"];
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
      return null;
    }
    return `${target}?.setViewTransform(${JSON.stringify({ scale, offsetX, offsetY })})`;
  }
  const epoch = command["epoch"];
  if (!isWindowPreviewStreamEpoch(epoch) || epoch !== currentEpoch) return null;
  if (method === "answer") {
    const sdp = command["sdp"];
    if (!isWindowPreviewStreamSdp(sdp)) return null;
    return `${target}?.acceptAnswer(${JSON.stringify({ epoch: currentEpoch, sdp })})`;
  }
  if (method === "ice") {
    const candidate = command["candidate"];
    if (!isWindowPreviewStreamIceCandidate(candidate)) return null;
    return `${target}?.addIce(${JSON.stringify({ epoch: currentEpoch, candidate })})`;
  }
  if (method === "reject") {
    const reason = command["reason"];
    if (!isWindowPreviewStreamRejectReason(reason)) return null;
    return `${target}?.reject(${JSON.stringify({ epoch: currentEpoch, reason })})`;
  }
  return null;
}
