import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { EventId, ProjectId, ThreadId } from "@aicodev/contracts";
import { parseAICodevProjectFile } from "@aicodev/shared/aicodevProjectFile";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { makeThread, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as AICodevProjectFileLoader from "../project/AICodevProjectFileLoader.ts";
import * as PortScanner from "../preview/PortScanner.ts";
import { detectLaunch } from "./WindowPreviewDevelopment.ts";
import * as WindowPreviewTargets from "./WindowPreviewTargets.ts";

const webProjectId = ProjectId.make("project:window-preview-web");
const webProjectRoot = "/tmp/window-preview-web";
const webProjectFile = parseAICodevProjectFile(
  JSON.stringify({
    scripts: [
      {
        name: "Dev",
        command: "npm run dev",
        previewUrl: "http://127.0.0.1:5173/",
      },
    ],
  }),
);
if (webProjectFile === null) throw new Error("test aicodev.json fixture did not parse");

const layerStores = Layer.mergeAll(
  ProjectStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
).pipe(Layer.provideMerge(SqlitePersistence.layerMemory));

const layerTest = WindowPreviewTargets.layer.pipe(
  Layer.provideMerge(layerStores),
  Layer.provide(PortScanner.layerTest),
  Layer.provide(
    Layer.succeed(AICodevProjectFileLoader.AICodevProjectFileLoader, {
      load: (workspaceRoot) =>
        Effect.succeed(
          workspaceRoot === webProjectRoot ? Option.some(webProjectFile) : Option.none(),
        ),
    }),
  ),
);

it.layer(layerTest)("WindowPreviewTargets", (it) => {
  it.effect("resolves only projects and threads visible to the requesting project", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectStore.ProjectStoreV2;
      const threads = yield* ProjectionStore.ProjectionStoreV2;
      const targets = yield* WindowPreviewTargets.WindowPreviewTargets;
      const projectId = ProjectId.make("project:window-preview");
      const otherProjectId = ProjectId.make("project:window-preview-other");
      const threadId = ThreadId.make("thread:window-preview");
      const otherThreadId = ThreadId.make("thread:window-preview-other");
      const at = "2026-03-24T00:00:00.000Z";
      const meta = {
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
      };

      yield* projects.apply({
        ...meta,
        sequence: 1,
        eventId: EventId.make("event:window-preview:project"),
        aggregateKind: "project",
        aggregateId: projectId,
        occurredAt: at,
        type: "project.created",
        payload: {
          projectId,
          title: "Desktop Template",
          workspaceRoot: "/tmp/window-preview",
          defaultModelSelection: null,
          scripts: [],
          createdAt: at,
          updatedAt: at,
        },
      });
      yield* projects.apply({
        ...meta,
        sequence: 2,
        eventId: EventId.make("event:window-preview:other-project"),
        aggregateKind: "project",
        aggregateId: otherProjectId,
        occurredAt: at,
        type: "project.created",
        payload: {
          projectId: otherProjectId,
          title: "Other project",
          workspaceRoot: "/tmp/window-preview-other",
          defaultModelSelection: null,
          scripts: [],
          createdAt: at,
          updatedAt: at,
        },
      });
      yield* projects.apply({
        ...meta,
        sequence: 3,
        eventId: EventId.make("event:window-preview:web-project"),
        aggregateKind: "project",
        aggregateId: webProjectId,
        occurredAt: at,
        type: "project.created",
        payload: {
          projectId: webProjectId,
          title: "Web Preview",
          workspaceRoot: webProjectRoot,
          defaultModelSelection: null,
          scripts: [],
          createdAt: at,
          updatedAt: at,
        },
      });
      const threadAt = DateTime.makeUnsafe(at);
      yield* threads.apply(
        threadCreatedEvent(
          "event:window-preview:thread",
          makeThread(threadId, threadAt, { projectId, title: "Preview task" }),
        ),
      );
      yield* threads.apply(
        threadCreatedEvent(
          "event:window-preview:other-thread",
          makeThread(otherThreadId, threadAt, { projectId: otherProjectId, title: "Other task" }),
        ),
      );

      expect(yield* targets.resolve({ projectId })).toEqual({
        _tag: "found",
        projectTitle: "Desktop Template",
        workspaceRoot: "/tmp/window-preview",
      });
      expect(yield* targets.resolve({ projectId, threadId })).toEqual({
        _tag: "found",
        projectTitle: "Desktop Template",
        threadTitle: "Preview task",
        workspaceRoot: "/tmp/window-preview",
      });
      expect(yield* targets.resolve({ projectId: ProjectId.make("project:missing") })).toEqual({
        _tag: "project_not_found",
      });
      expect(yield* targets.resolve({ projectId: webProjectId })).toEqual({
        _tag: "found",
        projectTitle: "Web Preview",
        workspaceRoot: webProjectRoot,
        scripts: webProjectFile.scripts,
      });
      expect(
        yield* targets.resolve({ projectId, threadId: ThreadId.make("thread:missing") }),
      ).toEqual({ _tag: "thread_not_found" });
      expect(yield* targets.resolve({ projectId, threadId: otherThreadId })).toEqual({
        _tag: "thread_not_in_project",
      });
    }),
  );
});

it.effect(
  "prefers explicit remote scripts, then desktop frameworks over frontend scripts and respects the package manager",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      expect(yield* detectLaunch(root, [])).toBeNull();
      yield* fs.writeFileString(
        path.join(root, "package.json"),
        '{"packageManager":"pnpm@10","scripts":{"dev":"vite","start":"node server"}}',
      );
      expect(yield* detectLaunch(root, [])).toMatchObject({
        command: "pnpm run dev",
        desktop: false,
      });
      yield* fs.writeFileString(path.join(root, "Taskfile.yml"), "");
      yield* fs.writeFileString(
        path.join(root, "go.mod"),
        "require github.com/wailsapp/wails/v3 v3.0.0",
      );
      expect(yield* detectLaunch(root, [])).toMatchObject({
        command: "wails3 task dev",
        desktop: true,
      });
      expect(yield* detectLaunch(root, [{ name: "Remote", command: "custom dev" }])).toMatchObject({
        command: "custom dev",
      });
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("detects a Python GUI entrypoint and launches it with the project virtualenv", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(path.join(root, ".venv", "Scripts"), { recursive: true });
    yield* fs.makeDirectory(path.join(root, ".venv", "bin"), { recursive: true });
    yield* fs.writeFileString(path.join(root, ".venv", "Scripts", "python.exe"), "");
    yield* fs.writeFileString(path.join(root, ".venv", "bin", "python"), "");
    yield* fs.writeFileString(
      path.join(root, "medassist.py"),
      'import tkinter as tk\nif __name__ == "__main__":\n    tk.Tk().mainloop()\n',
    );
    yield* fs.writeFileString(path.join(root, "medassist - copy.py"), "import tkinter as tk\n");
    yield* fs.writeFileString(path.join(root, "server.py"), "print('hello')\n");
    expect(yield* detectLaunch(root, [])).toMatchObject({
      desktop: true,
    });
    const plan = yield* detectLaunch(root, []);
    expect(plan?.command).toMatch(/^\.(?:\\|\/)\.venv/);
    expect(plan?.command).toContain('"medassist.py"');
  }).pipe(Effect.provide(NodeServices.layer)),
);
