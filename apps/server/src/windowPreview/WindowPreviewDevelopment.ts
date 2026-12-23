import type {
  AICodevProjectFileScript,
  ProjectScript,
  WindowPreviewSessionId,
} from "@aicodev/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import * as PortScanner from "../preview/PortScanner.ts";
import * as TerminalManager from "../terminal/Manager.ts";

interface LaunchInput {
  readonly cwd: string;
  readonly sessionId: WindowPreviewSessionId;
  readonly scripts: ReadonlyArray<AICodevProjectFileScript | ProjectScript>;
}

type Scan = Effect.Effect<ReadonlyArray<string>>;
export class WindowPreviewDevelopment extends Context.Service<
  WindowPreviewDevelopment,
  {
    readonly start: (input: LaunchInput) => Effect.Effect<Scan | null, never, Scope.Scope>;
  }
>()("@aicodev/cli/windowPreview/WindowPreviewDevelopment") {}

const decodePackage = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      packageManager: Schema.optionalKey(Schema.String),
      scripts: Schema.Record(Schema.String, Schema.String),
    }),
  ),
);

const desktopCommand = /\b(?:wails3?|tauri|electron(?:-vite|-forge)?)\b/i;
const pythonGuiImport =
  /^\s*(?:import|from)\s+(?:tkinter|PyQt[56]|PySide[26]|wx|kivy|pyglet|pygame)\b/m;
const pythonMainGuard = /if\s+__name__\s*==\s*["']__main__["']\s*:/;

export const detectLaunch = Effect.fn("WindowPreviewDevelopment.detectLaunch")(function* (
  cwd: string,
  scripts: ReadonlyArray<AICodevProjectFileScript | ProjectScript>,
) {
  const usable = scripts.filter((script) => !script.runOnSettle && !script.runOnWorktreeCreate);
  const explicit =
    usable.find((script) => /^remote$/i.test(script.name)) ??
    usable.find((script) => script.previewUrl) ??
    usable.find((script) => /^(dev|debug|serve|start|开发|调试|启动)$/i.test(script.name));
  if (explicit) {
    if (/[\x00-\x1f]/.test(explicit.command)) return null;
    return {
      command: explicit.command,
      desktop: !explicit.previewUrl && desktopCommand.test(explicit.command),
      url: explicit.previewUrl,
    };
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const exists = (name: string) =>
    fs.exists(path.join(cwd, name)).pipe(Effect.orElseSucceed(() => false));
  const read = (name: string) =>
    fs.readFileString(path.join(cwd, name)).pipe(Effect.orElseSucceed(() => ""));
  if (
    ((yield* exists("Taskfile.yml")) || (yield* exists("Taskfile.yaml"))) &&
    (yield* read("go.mod")).includes("github.com/wailsapp/wails/v3")
  ) {
    return { command: "wails3 task dev", desktop: true };
  }
  if (yield* exists("wails.json")) return { command: "wails dev", desktop: true };
  const tauri = yield* exists("src-tauri/tauri.conf.json");
  const packageJson = yield* read("package.json");
  const manifest = decodePackage(packageJson);
  if (manifest._tag === "Some") {
    const commands = manifest.value.scripts;
    const declared = /^(npm|pnpm|yarn|bun)@/.exec(manifest.value.packageManager ?? "")?.[1];
    const runner =
      declared ??
      ((yield* exists("pnpm-lock.yaml"))
        ? "pnpm"
        : (yield* exists("yarn.lock"))
          ? "yarn"
          : (yield* exists("bun.lock")) || (yield* exists("bun.lockb"))
            ? "bun"
            : "npm");
    if (tauri)
      return {
        command: commands.tauri ? runner + " run tauri dev" : "cargo tauri dev",
        desktop: true,
      };
    for (const name of [
      "dev",
      "serve",
      "dev:web",
      "web:dev",
      "start:web",
      "electron:dev",
      "start",
    ]) {
      const script = commands[name];
      if (typeof script !== "string" || !script.trim()) continue;
      return { command: runner + " run " + name, desktop: desktopCommand.test(script) };
    }
  }
  if (tauri) return { command: "cargo tauri dev", desktop: true };
  const rootEntries = yield* fs
    .readDirectory(cwd)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const pythonEntries = rootEntries
    .filter(
      (name) =>
        name.toLowerCase().endsWith(".py") &&
        !/\s/u.test(name) &&
        !/^(?:__init__|conftest|setup|test_)/i.test(name) &&
        !/[._-]test\.py$/i.test(name),
    )
    .sort((left, right) => left.length - right.length || left.localeCompare(right));
  for (const entry of pythonEntries) {
    const source = yield* read(entry);
    if (!pythonGuiImport.test(source) || !pythonMainGuard.test(source)) continue;
    for (const venv of [".venv", "venv"]) {
      if (yield* exists(`${venv}/Scripts/python.exe`)) {
        return { command: `.\\${venv}\\Scripts\\python.exe "${entry}"`, desktop: true };
      }
      if (yield* exists(`${venv}/bin/python`)) {
        return { command: `./${venv}/bin/python "${entry}"`, desktop: true };
      }
    }
    return { command: `python "${entry}"`, desktop: true };
  }
  if (yield* exists("manage.py")) return { command: "python manage.py runserver", desktop: false };
  if (yield* exists("artisan")) return { command: "php artisan serve", desktop: false };
  if (yield* exists("bin/rails")) return { command: "bundle exec rails server", desktop: false };
  return null;
});

const make = Effect.gen(function* () {
  const terminals = yield* TerminalManager.TerminalManager;
  const ports = yield* PortScanner.PortDiscovery;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const start: WindowPreviewDevelopment["Service"]["start"] = Effect.fn(
    "WindowPreviewDevelopment.start",
  )(
    function* (input) {
      const plan = yield* detectLaunch(input.cwd, input.scripts).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      );
      if (!plan) return null;
      // A private PTY keeps the command out of the viewer's active shell, including project-only requests.
      const key = { threadId: "preview-" + input.sessionId, terminalId: "dev" };
      const terminal = yield* Effect.acquireRelease(
        terminals.open({ ...key, cwd: input.cwd }, { closeOnInterrupt: true }),
        (snapshot) =>
          terminals
            .close({
              ...key,
              deleteHistory: true,
              ...(snapshot.pid === null ? {} : { expectedPid: snapshot.pid }),
            })
            .pipe(Effect.ignore),
      );
      if (terminal.pid === null || terminal.status !== "running") return null;
      yield* terminals.write({ ...key, expectedPid: terminal.pid, data: plan.command + "\r" });
      if (plan.desktop) return Effect.succeed([]);
      const configured = plan.url && URL.canParse(plan.url) ? [new URL(plan.url).href] : [];
      return ports.scan(configured).pipe(
        Effect.map((servers) =>
          servers
            .filter(
              (server) =>
                server.terminal?.threadId === key.threadId ||
                (server.terminal === null && !server.agent && configured.length > 0),
            )
            .map((server) => server.url)
            .slice(0, 8),
        ),
      );
    },
    Effect.catch((error) =>
      Effect.logWarning("Preview development terminal failed", { errorTag: error._tag }).pipe(
        Effect.as(null),
      ),
    ),
  );
  return WindowPreviewDevelopment.of({ start });
});

export const layer = Layer.effect(WindowPreviewDevelopment, make);
