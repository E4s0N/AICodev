// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect Crypto does not expose Coturn REST HMAC.
import * as NodeCrypto from "node:crypto";
import {
  type WindowPreviewPolicy,
  WindowPreviewRelaySettings,
  type WindowPreviewIce,
} from "@aicodev/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as Schema from "effect/Schema";

const decode = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      urls: Schema.Array(Schema.String.check(Schema.isMaxLength(512))).check(Schema.isMaxLength(8)),
      sharedSecret: Schema.optionalKey(Schema.String.check(Schema.isMinLength(32))),
      enabled: Schema.optionalKey(Schema.Boolean),
      policy: Schema.optionalKey(WindowPreviewRelaySettings.fields.policy),
      relayOnly: Schema.optionalKey(Schema.Boolean),
    }),
  ),
);

function validUrl(url: string) {
  const match =
    /^(stun|turn|turns):(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(?::([0-9]{1,5}))?(\?transport=(?:udp|tcp))?$/.exec(
      url,
    );
  if (!match || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535))) return false;
  return (
    !(match[1] === "stun" && match[3]) && !(match[1] === "turns" && match[3] === "?transport=udp")
  );
}

export const readRelay = Effect.fn("WindowPreviewIce.read")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(file))) return undefined;
  const value = yield* decode(yield* fs.readFileString(file));
  return {
    urls: value.urls,
    sharedSecret: value.sharedSecret,
    enabled: value.enabled ?? true,
    policy: value.policy ?? (value.relayOnly ? ("relay" as const) : ("auto" as const)),
  };
});

export function issueRelay(
  config: (WindowPreviewRelaySettings & { sharedSecret: string | undefined }) | undefined,
  policy: WindowPreviewPolicy | undefined,
  id: string,
  expiry: number,
) {
  const selected = policy ?? config?.policy ?? "auto";
  if (!config?.enabled) {
    if (policy === "relay") return null;
    return undefined;
  }
  const { urls, sharedSecret } = config;
  const turn = urls.some((url) => !url.startsWith("stun:"));
  if (
    !urls.length ||
    !urls.every(validUrl) ||
    (selected === "relay" && !turn) ||
    (turn && (!sharedSecret || sharedSecret.length < 32))
  )
    return null;
  const username = String(expiry) + ":" + id;
  const auth =
    sharedSecret && turn && selected !== "direct"
      ? {
          username,
          credential: NodeCrypto.createHmac("sha1", sharedSecret).update(username).digest("base64"),
        }
      : undefined;
  return {
    iceTransportPolicy: selected === "relay" ? "relay" : "all",
    iceServers: urls
      .filter((url) => auth || url.startsWith("stun:"))
      .map((urls) => (urls.startsWith("stun:") ? { urls } : { urls, ...auth })),
  } satisfies WindowPreviewIce;
}
