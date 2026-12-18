import * as NodeStream from "@effect/platform-node/NodeStream";
import { WindowPreviewHostCommand, WindowPreviewHostEvent } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Ndjson from "effect/encoding/Ndjson";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as NodeNet from "node:net";

import * as ServerConfig from "../config.ts";
import { writeAllToFileDescriptor } from "../resourceTelemetry/DesktopTelemetryReceiver.ts";

export class WindowPreviewHostChannelError extends Schema.TaggedError<WindowPreviewHostChannelError>()(
  "WindowPreviewHostChannelError",
  {
    reason: Schema.Literals(["unavailable", "protocol_error", "write_failed"]),
  },
) {
  override get message(): string {
    return this.reason === "unavailable"
      ? "No desktop window preview host channel is attached."
      : this.reason === "protocol_error"
        ? "The desktop window preview host sent an invalid message."
        : "Could not send a desktop window preview command.";
  }
}

/**
 * Local transport between the server and the desktop host. Only the desktop process holds the
 * inherited pipe; there is deliberately no viewer-callable host registration or approval RPC.
 */
export class WindowPreviewHostChannel extends Context.Service<
  WindowPreviewHostChannel,
  {
    readonly events: Stream.Stream<WindowPreviewHostEvent, WindowPreviewHostChannelError>;
    readonly send: (
      command: WindowPreviewHostCommand,
    ) => Effect.Effect<void, WindowPreviewHostChannelError>;
  }
>()("t3/windowPreview/WindowPreviewHostChannel") {}

const decodeEvent = Schema.decodeUnknownEffect(WindowPreviewHostEvent);
const encodeCommand = Schema.encodeEffect(Schema.fromJsonString(WindowPreviewHostCommand));
const isChannelError = Schema.is(WindowPreviewHostChannelError);

const protocolError = () => new WindowPreviewHostChannelError({ reason: "protocol_error" });
const writeError = () => new WindowPreviewHostChannelError({ reason: "write_failed" });
const unavailableError = () => new WindowPreviewHostChannelError({ reason: "unavailable" });

export const makeFromInput = Effect.fn("WindowPreviewHostChannel.makeFromInput")(function* (
  input: Stream.Stream<Uint8Array, Error>,
  writeLine: (line: string) => Effect.Effect<void, Error>,
) {
  const writeLock = yield* Semaphore.make(1);
  const events = input.pipe(
    Stream.mapError(() => new WindowPreviewHostChannelError({ reason: "unavailable" })),
    Stream.pipeThroughChannel(Ndjson.decode({ ignoreEmptyLines: true })),
    Stream.mapEffect((value) => decodeEvent(value).pipe(Effect.mapError(() => protocolError()))),
    Stream.mapError((cause) =>
      isChannelError(cause)
        ? cause
        : new WindowPreviewHostChannelError({ reason: "protocol_error" }),
    ),
  );
  const send: WindowPreviewHostChannel["Service"]["send"] = (command) =>
    writeLock.withPermits(1)(
      encodeCommand(command).pipe(
        Effect.mapError(() => writeError()),
        Effect.flatMap((line) => writeLine(`${line}\n`).pipe(Effect.mapError(() => writeError()))),
      ),
    );
  return WindowPreviewHostChannel.of({ events, send });
});

const unavailableChannel = WindowPreviewHostChannel.of({
  events: Stream.empty,
  send: Effect.fn("WindowPreviewHostChannel.sendUnavailable")(function* () {
    return yield* unavailableError();
  }),
});

export const layerUnavailable = Layer.succeed(WindowPreviewHostChannel, unavailableChannel);

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const inputFd = config.desktopWindowPreviewFd;
  const controlFd = config.desktopWindowPreviewControlFd;

  if (inputFd === undefined || controlFd === undefined) {
    return unavailableChannel;
  }

  // Use cancellable socket reads; filesystem pipe reads keep Node alive after scope shutdown.
  const readable = yield* Effect.acquireRelease(
    Effect.sync(() => new NodeNet.Socket({ fd: inputFd, readable: true, writable: false })),
    (stream) => Effect.sync(() => stream.destroy()),
  );
  return yield* makeFromInput(
    NodeStream.fromReadable<Uint8Array, Error>({
      evaluate: () => readable,
      closeOnDone: true,
      onError: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
    }),
    (line) => writeAllToFileDescriptor(controlFd, Buffer.from(line)),
  );
});

export const layer = Layer.effect(WindowPreviewHostChannel, make);
