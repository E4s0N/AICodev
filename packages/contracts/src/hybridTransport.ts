import * as Schema from "effect/Schema";

/** A WebRTC ICE server accepted by browser peers and the desktop/mobile bridge. */
export const HybridTransportIceServer = Schema.Struct({
  urls: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  username: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
  credential: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  ),
});
export type HybridTransportIceServer = typeof HybridTransportIceServer.Type;

export const HybridTransportIce = Schema.Struct({
  iceTransportPolicy: Schema.Literals(["all", "relay"]),
  iceServers: Schema.Array(HybridTransportIceServer).check(Schema.isMaxLength(8)),
});
export type HybridTransportIce = typeof HybridTransportIce.Type;

export const HybridTransportOpenInput = Schema.Struct({});
export type HybridTransportOpenInput = typeof HybridTransportOpenInput.Type;

export const HybridTransportOpenResult = Schema.Struct({
  available: Schema.Boolean,
  transportId: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  sdp: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  ice: Schema.optionalKey(HybridTransportIce),
});
export type HybridTransportOpenResult = typeof HybridTransportOpenResult.Type;

export const HybridTransportAnswerInput = Schema.Struct({
  transportId: Schema.String.check(Schema.isMinLength(1)),
  sdp: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1_000_000)),
});
export type HybridTransportAnswerInput = typeof HybridTransportAnswerInput.Type;

export const HybridTransportAnswerResult = Schema.Struct({
  ok: Schema.Boolean,
});
export type HybridTransportAnswerResult = typeof HybridTransportAnswerResult.Type;

export const HybridTransportCloseInput = Schema.Struct({
  transportId: Schema.String.check(Schema.isMinLength(1)),
});
export type HybridTransportCloseInput = typeof HybridTransportCloseInput.Type;

export const HybridTransportCloseResult = Schema.Struct({});
export type HybridTransportCloseResult = typeof HybridTransportCloseResult.Type;
