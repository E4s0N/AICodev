import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@aicodev/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import { FetchHttpClient, HttpClient } from "effect/http";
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

export const runMetro = Effect.fn("mobile.runMetro")(function* (app: string, port: number) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // runNativeCommand forces CI mode, which disables Metro file watching.
  const metro = yield* spawner.spawn(
    ChildProcess.make(
      yield* HostProcess.ExecutablePath,
      [
        "node_modules/expo/bin/cli",
        "start",
        "--dev-client",
        "--scheme",
        "aicodev-dev",
        "--localhost",
        "--port",
        String(port),
      ],
      {
        cwd: app,
        env: { APP_VARIANT: "development", REACT_NATIVE_PACKAGER_HOSTNAME: "127.0.0.1" },
        extendEnv: true,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      },
    ),
  );
  const code = yield* metro.exitCode;
  if (code !== 0)
    return yield* new NativeClientError({ message: "Metro exited with code " + code });
}, Effect.scoped);

const startMobileDev = Effect.fn("mobile.startDev")(function* (
  serial: string,
  backendPort: number,
) {
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL("../", import.meta.url));
  const app = path.join(root, "apps", "mobile");
  const node = yield* HostProcess.ExecutablePath;
  const client = yield* HttpClient.HttpClient;
  const metro = "http://127.0.0.1:8081";
  const status = yield* client
    .get(metro + "/status")
    .pipe(Effect.timeout("3 seconds"), Effect.option);
  if (status._tag === "Some") {
    const response = status.value;
    const project = response.headers["x-react-native-project-root"];
    if (
      response.status !== 200 ||
      project !== encodeURI(app) ||
      (yield* response.text) !== "packager-status:running"
    ) {
      return yield* new NativeClientError({
        message: "Port 8081 is already in use by another service or checkout.",
      });
    }
  }

  yield* Console.log("Checking aicodev Dev on " + serial);
  yield* runNativeCommand(
    node,
    [path.join(root, "scripts", "mobile-native-client.ts"), "ensure", "android", serial],
    true,
    root,
  );
  yield* adb("-s", serial, "reverse", "tcp:" + backendPort, "tcp:" + backendPort);
  // Older dev clients can restore a saved Metro URL on port 8085.
  yield* adb("-s", serial, "reverse", "tcp:8085", "tcp:8081");
  yield* Console.log(yield* adb("-s", serial, "reverse", "--list"));
  if (status._tag === "Some") {
    yield* Console.log("Using existing Metro at " + metro);
    return;
  }
  yield* Console.log("Starting Metro at " + metro + ". Keep this terminal open.");
  yield* runMetro(app, 8081);
});

export const startEmulator = Effect.fn("mobile.startEmulator")(function* (
  requested: string,
  devBackendPort?: number,
) {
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
  yield* Console.log(avd + " (" + serial + ") ready.");
  if (devBackendPort !== undefined) {
    const dev = startMobileDev(serial, devBackendPort);
    if (child) yield* Effect.raceFirst(dev, child.exitCode);
    else yield* dev;
  } else {
    yield* Console.log(yield* adb("-s", serial, "reverse", "--list"));
  }
  if (child) {
    yield* Console.log("Keep this terminal open while using the emulator.");
    yield* child.exitCode;
  }
});

const main = Command.make(
  "mobile:emulator",
  {
    avd: Flag.String("avd").pipe(Flag.withDefault("")),
    dev: Flag.Boolean("dev"),
    backendPort: Flag.Int("backend-port").pipe(
      Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }))),
      Flag.withDefault(13773),
    ),
  },
  ({ avd, dev, backendPort }) => startEmulator(avd, dev ? backendPort : undefined),
);

if (import.meta.main) {
  Command.run(main, { version: "0.0.0" }).pipe(
    Effect.scoped,
    Effect.provide([NodeServices.layer, FetchHttpClient.layer]),
    NodeRuntime.runMain,
  );
}
