import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { androidSdk, NativeClientError, runNativeCommand } from "./mobile-native-client.ts";

const adb = (...args: string[]) => runNativeCommand("adb", args);

const findEmulator = Effect.fn("mobile.findEmulator")(function* (avd: string) {
  const devices = yield* adb("devices");
  for (const [, serial] of devices.matchAll(/^(emulator-\d+)\s+device\b/gm)) {
    if (!serial) continue;
    const name = yield* adb("-s", serial, "emu", "avd", "name");
    if (name.split(/[\r\n]+/)[0] === avd) return serial;
  }
  return undefined;
});

export const startEmulator = Effect.fn("mobile.startEmulator")(function* (requested: string) {
  const sdk = yield* androidSdk;
  const path = yield* Path.Path;
  const executable = (yield* HostProcess.Platform) === "win32" ? "emulator.exe" : "emulator";
  const emulator = sdk ? path.join(sdk, "emulator", executable) : executable;
  const names = (yield* runNativeCommand(emulator, ["-list-avds"]))
    .split(/[\r\n]+/)
    .filter(Boolean);
  const phones = names.filter((name) => /phone/i.test(name));
  const avd =
    requested || (phones.length === 1 ? phones[0] : names.length === 1 ? names[0] : undefined);
  if (!avd || !names.includes(avd)) {
    return yield* new NativeClientError({
      message: names.length
        ? "Select an emulator with --avd. Available: " + names.join(", ")
        : "Create a phone in Android Studio Device Manager first.",
    });
  }

  const existing = yield* findEmulator(avd);
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  yield* Console.log(existing ? "Using " + existing : "Starting " + avd);
  const child = existing
    ? undefined
    : yield* spawner.spawn(
        ChildProcess.make(emulator, ["-avd", avd], {
          stdout: "ignore",
          stderr: "inherit",
        }),
      );
  const ready = Effect.gen(function* () {
    while (true) {
      const serial = existing ?? (yield* findEmulator(avd));
      if (serial && (yield* adb("-s", serial, "shell", "getprop", "sys.boot_completed")) === "1") {
        return serial;
      }
      yield* Effect.sleep("1 second");
    }
  }).pipe(Effect.timeout("3 minutes"));
  const serial = yield* child
    ? Effect.raceFirst(
        ready,
        child.exitCode.pipe(
          Effect.flatMap((code) =>
            Effect.fail(
              new NativeClientError({ message: "Emulator exited during startup: " + code }),
            ),
          ),
        ),
      )
    : ready;
  for (const port of ["tcp:8081", "tcp:8082", "tcp:9471"]) {
    yield* adb("-s", serial, "reverse", port, port);
  }
  yield* Console.log(
    avd + " (" + serial + ") ready.\n" + (yield* adb("-s", serial, "reverse", "--list")),
  );
  if (child) {
    yield* Console.log("Keep this terminal open while using the emulator.");
    yield* child.exitCode;
  }
});

const main = Command.make(
  "mobile:emulator",
  {
    avd: Flag.String("avd").pipe(Flag.withDefault("")),
  },
  ({ avd }) => startEmulator(avd),
);

if (import.meta.main) {
  Command.run(main, { version: "0.0.0" }).pipe(
    Effect.scoped,
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
