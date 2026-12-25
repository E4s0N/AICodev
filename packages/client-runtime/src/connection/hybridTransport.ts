import type { HybridTransportIce } from "@aicodev/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

export class HybridTransportSetupError extends Schema.TaggedError<HybridTransportSetupError>()(
  "HybridTransportSetupError",
  {
    message: Schema.String,
  },
) {}

export interface HybridTransportCreateInput {
  readonly ice: HybridTransportIce;
  readonly offerSdp: string;
  /** Sends the local SDP answer over the authenticated bootstrap RPC connection. */
  readonly sendAnswer: (sdp: string) => Promise<void>;
  /** Reports the selected ICE route, e.g. P2P or a TURN transport. */
  readonly reportRoute?: (route: string) => void;
}

/**
 * A platform WebRTC peer that has opened the server's ordered, reliable RPC data channel.
 * Messages are whole JSON RPC frames; binary frames are passed through when present.
 */
export interface HybridDuplex {
  readonly send: (chunk: string | Uint8Array) => void;
  readonly close: () => void;
  readonly onMessage: (listener: (chunk: string | Uint8Array) => void) => () => void;
  readonly onClose: (listener: (reason: string) => void) => () => void;
}

export interface HybridTransportProvider {
  readonly create: (input: HybridTransportCreateInput) => Promise<HybridDuplex>;
}

/**
 * Adapts a WebRTC data channel to Effect's Socket contract. Closing the owning scope closes the
 * channel; a remote close or the provider's quality guard fails the reader with a transport error.
 */
export function makeHybridSocket(duplex: HybridDuplex): Socket.Socket {
  const closedError = (reason: string) =>
    new Socket.SocketError({
      reason: new Socket.SocketCloseError({ code: 1006, closeReason: reason }),
    });
  return Socket.make({
    reader: Effect.gen(function* () {
      const queue = yield* Queue.unbounded<string | Uint8Array, Socket.SocketError>();
      const offMessage = duplex.onMessage((chunk) => {
        Queue.offerUnsafe(queue, chunk);
      });
      const offClose = duplex.onClose((reason) => {
        Queue.failCauseUnsafe(queue, Cause.fail(closedError(reason)));
      });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          offMessage();
          offClose();
          duplex.close();
        }),
      );
      return {
        pull: Queue.take(queue).pipe(Effect.map((chunk) => [chunk] as const)),
        upgrade: Socket.SocketUpgradeError.unsupported,
      };
    }),
    writer: Effect.succeed({
      write: (chunk) => {
        if (chunk instanceof Socket.CloseEvent) {
          duplex.close();
          return Effect.void;
        }
        return Effect.try({
          try: () => duplex.send(chunk),
          catch: (cause) =>
            new Socket.SocketError({
              reason: new Socket.SocketWriteError({ cause }),
            }),
        });
      },
      writeAll: (chunks) =>
        Effect.forEach(chunks, (chunk) => {
          if (chunk instanceof Socket.CloseEvent) {
            duplex.close();
            return Effect.void;
          }
          return Effect.try({
            try: () => duplex.send(chunk),
            catch: (cause) =>
              new Socket.SocketError({
                reason: new Socket.SocketWriteError({ cause }),
              }),
          });
        }).pipe(Effect.asVoid),
    }),
  });
}
