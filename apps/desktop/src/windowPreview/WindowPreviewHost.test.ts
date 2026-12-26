import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  AuthSessionId,
  ProjectId,
  ThreadId,
  WindowPreviewHostEvent,
  WindowPreviewSessionId,
  type WindowPreviewInputEvent,
  type WindowPreviewHostCommand,
  type WindowPreviewHostRequestCommand,
} from "@aicodev/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as WindowPreviewHost from "./WindowPreviewHost.ts";
import {
  makeMemoryWindowPreviewGrantStore,
  type WindowPreviewGrantStore,
} from "./WindowPreviewGrants.ts";
import type {
  OpenWindowPreviewOptions,
  WindowPreviewCaptureAuthorization,
  WindowPreviewControlGeometry,
  WindowPreviewControlGate,
  WindowPreviewControlInputResult,
  WindowPreviewHostPort,
  WindowPreviewSource,
  WindowPreviewWindowVisibility,
  WindowPreviewWindowPort,
} from "./WindowPreviewHostPort.ts";
import { WINDOW_PREVIEW_IPC, type WindowPreviewInit } from "./WindowPreviewIpc.ts";
import type { WindowPreviewProcessIdentity } from "./WindowPreviewReplacement.ts";

interface FakeWindow extends WindowPreviewWindowPort {
  readonly options: OpenWindowPreviewOptions;
  readonly ipcHandlers: Map<string, (raw: unknown) => Promise<unknown>>;
  readonly ipcListeners: Map<string, Set<(raw: unknown) => void>>;
  readonly sent: Array<{ readonly channel: string; readonly payload: unknown }>;
  readonly shownTitles: Array<string>;
  readonly loadedHtml: Array<string>;
  destroyed: boolean;
  emitClosed: () => void;
  emitRenderGone: () => void;
}

interface FakeHostState {
  readonly windows: Array<FakeWindow>;
  sources: Array<WindowPreviewSource>;
  readonly ownIds: Set<string>;
  openWebPreviewHandler: ((url: string) => Promise<string | null>) | null;
  windowVisibility: WindowPreviewWindowVisibility | undefined;
  controlGate: WindowPreviewControlGate | undefined;
  readonly controlGateGeometries: Array<WindowPreviewControlGeometry | undefined>;
  readonly controlInputGeometries: Array<WindowPreviewControlGeometry | undefined>;
  readonly controlInputs: Array<{
    readonly sourceId: string;
    readonly event: WindowPreviewInputEvent;
  }>;
  controlInputResult: WindowPreviewControlInputResult;
  cancelControlInputCount: number;
  readonly processAncestry: Map<number, ReadonlyArray<WindowPreviewProcessIdentity>>;
}

const makeFakePort = (): {
  readonly port: WindowPreviewHostPort;
  readonly state: FakeHostState;
} => {
  const state: FakeHostState = {
    windows: [],
    sources: [
      { id: "window:target-1", name: "Desktop Template" },
      { id: "window:target-2", name: "Quarterly report - Notepad" },
    ],
    ownIds: new Set(),
    openWebPreviewHandler: null,
    windowVisibility: undefined,
    controlGate: undefined,
    controlGateGeometries: [],
    controlInputGeometries: [],
    controlInputs: [],
    controlInputResult: { accepted: true },
    cancelControlInputCount: 0,
    processAncestry: new Map(),
  };
  const makeWindow = (options: OpenWindowPreviewOptions): FakeWindow => {
    const ipcHandlers = new Map<string, (raw: unknown) => Promise<unknown>>();
    const ipcListeners = new Map<string, Set<(raw: unknown) => void>>();
    const sent: Array<{ readonly channel: string; readonly payload: unknown }> = [];
    const shownTitles: Array<string> = [];
    const loadedHtml: Array<string> = [];
    const closedListeners: Array<() => void> = [];
    const renderGoneListeners: Array<() => void> = [];
    const window: FakeWindow = {
      options,
      mediaSourceId: `window:aicodev-self-${state.windows.length + 1}`,
      ipcHandlers,
      ipcListeners,
      sent,
      shownTitles,
      loadedHtml,
      destroyed: false,
      ipc: {
        handle: (channel, handler) => {
          ipcHandlers.set(channel, handler);
        },
        on: (channel, listener) => {
          const listeners = ipcListeners.get(channel) ?? new Set();
          listeners.add(listener);
          ipcListeners.set(channel, listeners);
        },
      },
      send: (channel, payload) => {
        sent.push({ channel, payload });
      },
      loadHtml: (html) => {
        loadedHtml.push(html);
        return Promise.resolve();
      },
      onClosed: (listener) => {
        closedListeners.push(listener);
      },
      onRenderGone: (listener) => {
        renderGoneListeners.push(listener);
      },
      showSharing: (title) => {
        shownTitles.push(title);
      },
      destroy: () => {
        if (window.destroyed) return;
        window.destroyed = true;
        for (const listener of closedListeners) listener();
      },
      isDestroyed: () => window.destroyed,
      emitClosed: () => {
        window.destroyed = true;
        for (const listener of closedListeners) listener();
      },
      emitRenderGone: () => {
        for (const listener of renderGoneListeners) listener();
      },
    };
    return window;
  };

  return {
    state,
    port: {
      listSources: async () => state.sources,
      ownMediaSourceIds: () => state.ownIds,
      windowVisibility: async () => state.windowVisibility ?? "unknown",
      processAncestry: async (processId) => state.processAncestry.get(processId) ?? null,
      openWebPreviewWindow: async (url) => state.openWebPreviewHandler?.(url) ?? null,
      controlGate: async (_target, geometry) => {
        state.controlGateGeometries.push(geometry);
        return (
          state.controlGate ?? { supported: false, ready: false, reason: "unsupported_target" }
        );
      },
      injectControlInput: async ({ sourceId }, event, _expiresAtMs, _isCancelled, geometry) => {
        state.controlInputGeometries.push(geometry);
        state.controlInputs.push({ sourceId, event });
        return state.controlInputResult;
      },
      cancelControlInput: async () => {
        state.cancelControlInputCount += 1;
      },
      openWindow: (options) => {
        const window = makeWindow(options);
        state.windows.push(window);
        return window;
      },
    },
  };
};

const decodeEvent = Schema.decodeUnknownSync(Schema.fromJsonString(WindowPreviewHostEvent));
const lineDecoder = new TextDecoder();

const projectId = ProjectId.make("project:hello-world-go");
const threadId = ThreadId.make("thread:hello-world-go");
const sessionId = WindowPreviewSessionId.make("preview-session-1");
const viewerSessionId = AuthSessionId.make("viewer-session-1");

const requestCommand = (
  id: WindowPreviewSessionId = sessionId,
  viewerLabel?: string,
): WindowPreviewHostCommand => ({
  type: "request",
  sessionId: id,
  project: { id: projectId, title: "hello-world-go" },
  thread: { id: threadId, title: "Fix layout" },
  viewer: {
    sessionId: viewerSessionId,
    ...(viewerLabel === undefined ? {} : { label: viewerLabel }),
  },
});

const automaticRequestCommand = (
  overrides: {
    readonly id?: WindowPreviewSessionId;
    readonly workspaceRoot?: string;
    readonly previewUrls?: ReadonlyArray<string>;
    readonly worktreePath?: string;
  } = {},
): WindowPreviewHostRequestCommand => ({
  type: "request",
  sessionId: overrides.id ?? sessionId,
  project: {
    id: projectId,
    title: "hello-world-go",
    workspaceRoot: overrides.workspaceRoot ?? "D:\\Code\\demo\\hello-world-go",
    ...(overrides.previewUrls === undefined ? {} : { previewUrls: overrides.previewUrls }),
  },
  thread: {
    id: threadId,
    title: "Fix layout",
    ...(overrides.worktreePath === undefined ? {} : { worktreePath: overrides.worktreePath }),
  },
  viewer: { sessionId: viewerSessionId },
});

const makeHost = (port: WindowPreviewHostPort, grants?: WindowPreviewGrantStore) =>
  WindowPreviewHost.makeWithPort(port, {
    preloadPath: "/desktop/window-preview-preload.cjs",
    pageHtml: () => "<!doctype html><title>window preview test</title>",
    ...(grants === undefined ? {} : { grants }),
  }).pipe(Effect.provide(NodeCrypto.layerSecureRandom));

const collectEvents = (host: WindowPreviewHost.WindowPreviewHost["Service"]) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<WindowPreviewHostEvent>();
    const fiber = yield* Stream.runForEach(host.events, (bytes) =>
      Queue.offer(events, decodeEvent(lineDecoder.decode(bytes).trim())).pipe(Effect.asVoid),
    ).pipe(Effect.forkChild);
    return { events, fiber };
  });

const invokeIpc = <A>(window: FakeWindow, channel: string, raw?: unknown): Effect.Effect<A> =>
  Effect.promise(() => {
    const handler = window.ipcHandlers.get(channel);
    if (handler === undefined) throw new Error(`Missing IPC handler: ${channel}`);
    return handler(raw) as Promise<A>;
  });

const sendIpc = (window: FakeWindow, channel: string, raw?: unknown): Effect.Effect<void> =>
  Effect.sync(() => {
    for (const listener of window.ipcListeners.get(channel) ?? []) listener(raw);
  });

const nextEvent = (events: Queue.Queue<WindowPreviewHostEvent>) => Queue.take(events);

it("strips a window's document prefix for the remote-facing label", () => {
  expect(WindowPreviewHost.friendlyWindowLabel("Desktop Template", "Project")).toBe(
    "Desktop Template",
  );
  expect(WindowPreviewHost.friendlyWindowLabel("Quarterly report - Notepad", "Project")).toBe(
    "Notepad",
  );
  expect(WindowPreviewHost.friendlyWindowLabel("   ", "My project")).toBe("My project");
  expect(WindowPreviewHost.friendlyWindowLabel("x".repeat(300), "Project")).toHaveLength(120);
});

it.effect("shows only local windows and approves one exact source for capture", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    const hello = yield* nextEvent(collector.events);
    expect(hello).toMatchObject({ type: "hello", version: 1 });
    if (hello.type === "hello") {
      expect(hello.modes).toEqual(hello.platform === "win32" ? ["view", "control"] : ["view"]);
    }

    yield* host.handleCommandLine(JSON.stringify(requestCommand()));
    const window = state.windows[0]!;
    state.ownIds.add(window.mediaSourceId);
    state.sources.push({ id: window.mediaSourceId, name: "aicodev" });
    expect(window.options.preloadPath).toBe("/desktop/window-preview-preload.cjs");
    expect(window.loadedHtml).toHaveLength(1);

    const init = yield* invokeIpc<WindowPreviewInit>(window, WINDOW_PREVIEW_IPC.ready);
    expect(init.request).toMatchObject({
      projectTitle: "hello-world-go",
      threadTitle: "Fix layout",
      viewerLabel: "Paired device",
      mode: "view",
    });
    expect(init.strings.brand).toBe("AICodev");
    expect(init.candidates.map((candidate) => candidate.title)).toEqual([
      "Desktop Template",
      "Quarterly report - Notepad",
    ]);
    expect([...window.ipcHandlers.keys()].sort()).toEqual(
      [
        WINDOW_PREVIEW_IPC.captureReady,
        WINDOW_PREVIEW_IPC.listWindows,
        WINDOW_PREVIEW_IPC.ready,
      ].sort(),
    );
    expect([...window.ipcListeners.keys()].sort()).toEqual(
      [
        WINDOW_PREVIEW_IPC.answer,
        WINDOW_PREVIEW_IPC.captureEnded,
        WINDOW_PREVIEW_IPC.deny,
        WINDOW_PREVIEW_IPC.forget,
        WINDOW_PREVIEW_IPC.ice,
        WINDOW_PREVIEW_IPC.reject,
        WINDOW_PREVIEW_IPC.select,
        WINDOW_PREVIEW_IPC.state,
        WINDOW_PREVIEW_IPC.stop,
      ].sort(),
    );

    expect(yield* Effect.promise(() => window.options.authorizeCapture())).toBeNull();
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.select, init.candidates[1]!.token);
    // ready acquires the same host lock, so selection has settled before capture starts.
    yield* invokeIpc(window, WINDOW_PREVIEW_IPC.ready);

    const captured = yield* Effect.promise(() => window.options.authorizeCapture());
    expect(captured).toEqual({
      sourceId: "window:target-2",
      sourceName: "Quarterly report - Notepad",
    } satisfies WindowPreviewCaptureAuthorization);
    expect(yield* Effect.promise(() => window.options.authorizeCapture())).toBeNull();

    const captureReady = yield* invokeIpc<{ readonly epoch: number; readonly label: string }>(
      window,
      WINDOW_PREVIEW_IPC.captureReady,
      { widthPx: 1280, heightPx: 800 },
    );
    expect(captureReady).toEqual({ epoch: 1, label: "Notepad" });
    expect(window.shownTitles).toEqual(["Sharing Notepad"]);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "decision",
      sessionId,
      approved: true,
      target: { label: "Notepad" },
      geometry: { widthPx: 1280, heightPx: 800 },
    });

    yield* host.handleCommandLine(
      JSON.stringify({
        type: "signal",
        sessionId,
        epoch: 1,
        seq: 0,
        signal: { type: "offer", sdp: "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n" },
      }),
    );
    expect(window.sent).toContainEqual({
      channel: WINDOW_PREVIEW_IPC.offer,
      payload: {
        epoch: 1,
        seq: 0,
        sdp: "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n",
      },
    });

    yield* sendIpc(window, WINDOW_PREVIEW_IPC.answer, {
      epoch: 1,
      sdp: "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n",
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "signal",
      sessionId,
      epoch: 1,
      seq: 0,
      signal: { type: "answer" },
    });

    yield* sendIpc(window, WINDOW_PREVIEW_IPC.state, {
      epoch: 1,
      state: "viewing",
      geometry: { widthPx: 1280, heightPx: 800 },
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "state",
      sessionId,
      epoch: 1,
      state: "viewing",
      geometry: { widthPx: 1280, heightPx: 800 },
    });

    yield* sendIpc(window, WINDOW_PREVIEW_IPC.stop);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      sessionId,
      reason: "host_stopped",
    });
    expect(window.destroyed).toBe(true);
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect(
  "passes the requester's client label to the approval page and falls back for old requests",
  () =>
    Effect.gen(function* () {
      const { port, state } = makeFakePort();
      const host = yield* makeHost(port);
      const collector = yield* collectEvents(host);
      yield* nextEvent(collector.events);

      yield* host.handleCommandLine(JSON.stringify(requestCommand(sessionId, "  Pixel 9  ")));
      const labeledWindow = state.windows[0]!;
      const labeled = yield* invokeIpc<WindowPreviewInit>(labeledWindow, WINDOW_PREVIEW_IPC.ready);
      expect(labeled.request.viewerLabel).toBe("Pixel 9");
      yield* sendIpc(labeledWindow, WINDOW_PREVIEW_IPC.deny);
      yield* nextEvent(collector.events);

      const secondSession = WindowPreviewSessionId.make("preview-session-legacy");
      yield* host.handleCommandLine(JSON.stringify(requestCommand(secondSession)));
      const legacyWindow = state.windows[1]!;
      const legacy = yield* invokeIpc<WindowPreviewInit>(legacyWindow, WINDOW_PREVIEW_IPC.ready);
      expect(legacy.request.viewerLabel).toBe("Paired device");
      yield* Fiber.interrupt(collector.fiber);
    }),
);

it.effect("denies, cancels, and closes the local prompt without approving capture", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);

    yield* host.handleCommandLine(JSON.stringify(requestCommand()));
    const deniedWindow = state.windows[0]!;
    yield* invokeIpc(deniedWindow, WINDOW_PREVIEW_IPC.ready);
    yield* sendIpc(deniedWindow, WINDOW_PREVIEW_IPC.deny);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "decision",
      sessionId,
      approved: false,
    });
    expect(deniedWindow.destroyed).toBe(true);

    const secondSession = WindowPreviewSessionId.make("preview-session-2");
    yield* host.handleCommandLine(JSON.stringify(requestCommand(secondSession)));
    const cancelledWindow = state.windows[1]!;
    yield* invokeIpc(cancelledWindow, WINDOW_PREVIEW_IPC.ready);
    yield* host.handleCommandLine(
      JSON.stringify({
        type: "cancelRequest",
        sessionId: secondSession,
        reason: "approval_timeout",
      }),
    );
    expect(cancelledWindow.destroyed).toBe(true);

    const thirdSession = WindowPreviewSessionId.make("preview-session-3");
    yield* host.handleCommandLine(JSON.stringify(requestCommand(thirdSession)));
    const closedWindow = state.windows[2]!;
    yield* invokeIpc(closedWindow, WINDOW_PREVIEW_IPC.ready);
    closedWindow.emitClosed();
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "decision",
      sessionId: thirdSession,
      approved: false,
    });
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect(
  "rejects a reused window handle before approval and ends a live share if its owner changes",
  () =>
    Effect.gen(function* () {
      const { port, state } = makeFakePort();
      const original = {
        id: "window:target-1",
        name: "Desktop Template",
        processId: 42,
        processStartTimeMs: 100,
      };
      const replacement = { ...original, processStartTimeMs: 200 };
      state.sources = [original];
      const host = yield* makeHost(port);
      const collector = yield* collectEvents(host);
      yield* nextEvent(collector.events);
      yield* host.handleCommandLine(JSON.stringify(requestCommand()));
      const window = state.windows[0]!;
      const init = yield* invokeIpc<WindowPreviewInit>(window, WINDOW_PREVIEW_IPC.ready);
      yield* sendIpc(window, WINDOW_PREVIEW_IPC.select, init.candidates[0]!.token);
      yield* invokeIpc(window, WINDOW_PREVIEW_IPC.ready);
      state.sources = [replacement];
      expect(yield* Effect.promise(() => window.options.authorizeCapture())).toBeNull();
      state.sources = [original];
      expect(yield* Effect.promise(() => window.options.authorizeCapture())).toMatchObject({
        processStartTimeMs: 100,
      });
      yield* invokeIpc(window, WINDOW_PREVIEW_IPC.captureReady, { widthPx: 800, heightPx: 600 });
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "decision",
        approved: true,
      });
      state.sources = [{ ...original, name: "Changed title" }];
      yield* TestClock.adjust("2 seconds");
      expect(window.destroyed).toBe(false);
      state.sources = [replacement];
      yield* TestClock.adjust("2 seconds");
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "ended",
        reason: "window_closed",
      });
      expect(window.destroyed).toBe(true);
      yield* Fiber.interrupt(collector.fiber);
    }),
);

it.effect("ends a share when its target window disappears", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);

    yield* host.handleCommandLine(JSON.stringify(requestCommand()));
    const window = state.windows[0]!;
    const init = yield* invokeIpc<WindowPreviewInit>(window, WINDOW_PREVIEW_IPC.ready);
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.select, init.candidates[0]!.token);
    yield* invokeIpc(window, WINDOW_PREVIEW_IPC.ready);
    expect(yield* Effect.promise(() => window.options.authorizeCapture())).toMatchObject({
      sourceId: "window:target-1",
    });
    yield* invokeIpc(window, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 800,
      heightPx: 600,
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({ type: "decision", approved: true });

    state.sources = state.sources.filter((source) => source.id !== "window:target-1");
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      sessionId,
      reason: "window_closed",
    });
    expect(window.destroyed).toBe(true);
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("pauses a share while its target window is minimized and resumes when restored", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);

    yield* host.handleCommandLine(JSON.stringify(requestCommand()));
    const window = state.windows[0]!;
    const init = yield* invokeIpc<WindowPreviewInit>(window, WINDOW_PREVIEW_IPC.ready);
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.select, init.candidates[0]!.token);
    yield* invokeIpc(window, WINDOW_PREVIEW_IPC.ready);
    expect(yield* Effect.promise(() => window.options.authorizeCapture())).toMatchObject({
      sourceId: "window:target-1",
    });
    yield* invokeIpc(window, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 800,
      heightPx: 600,
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({ type: "decision", approved: true });

    // Minimized windows drop out of the Windows capture enumerator while the HWND still exists.
    state.sources = state.sources.filter((source) => source.id !== "window:target-1");
    state.windowVisibility = "hidden";
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "state",
      sessionId,
      state: "paused",
      reason: "window_hidden",
      geometry: { widthPx: 800, heightPx: 600 },
    });
    expect(window.destroyed).toBe(false);

    state.sources = [{ id: "window:target-1", name: "Desktop Template" }];
    state.windowVisibility = "visible";
    yield* TestClock.adjust("2 seconds");
    expect(window.sent.at(-1)).toEqual({
      channel: WINDOW_PREVIEW_IPC.capturePaused,
      payload: false,
    });
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.state, { epoch: 1, state: "viewing" });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "state",
      sessionId,
      state: "viewing",
      geometry: { widthPx: 800, heightPx: 600 },
    });
    expect(window.destroyed).toBe(false);

    // A window that is still visible but briefly missing from the enumerator pauses instead of ending.
    state.sources = [];
    state.windowVisibility = "visible";
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "state",
      sessionId,
      state: "paused",
      reason: "window_hidden",
    });
    state.sources = [{ id: "window:target-1", name: "Desktop Template" }];
    yield* TestClock.adjust("2 seconds");
    expect(window.sent.at(-1)).toEqual({
      channel: WINDOW_PREVIEW_IPC.capturePaused,
      payload: false,
    });
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.state, { epoch: 1, state: "viewing" });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "state",
      sessionId,
      state: "viewing",
    });

    // Destroying the window (HWND gone) still ends the share.
    state.sources = [];
    state.windowVisibility = "gone";
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      sessionId,
      reason: "window_closed",
    });
    expect(window.destroyed).toBe(true);
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("reopens selection after an unused grant and ends on a malformed answer", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);

    yield* host.handleCommandLine(JSON.stringify(requestCommand()));
    const window = state.windows[0]!;
    const init = yield* invokeIpc<WindowPreviewInit>(window, WINDOW_PREVIEW_IPC.ready);
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.select, init.candidates[0]!.token);
    yield* invokeIpc(window, WINDOW_PREVIEW_IPC.ready);
    expect(yield* Effect.promise(() => window.options.authorizeCapture())).not.toBeNull();

    // If getDisplayMedia fails after authorization, refreshing must reopen selection.
    const refreshed = yield* invokeIpc<ReadonlyArray<{ readonly token: string }>>(
      window,
      WINDOW_PREVIEW_IPC.listWindows,
    );
    expect(refreshed).toHaveLength(2);
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.select, refreshed[1]!.token);
    yield* invokeIpc(window, WINDOW_PREVIEW_IPC.ready);
    expect(yield* Effect.promise(() => window.options.authorizeCapture())).toMatchObject({
      sourceId: "window:target-2",
    });
    yield* invokeIpc(window, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 1024,
      heightPx: 768,
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({ type: "decision", approved: true });

    yield* sendIpc(window, WINDOW_PREVIEW_IPC.answer, { epoch: 1, sdp: "" });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      sessionId,
      reason: "protocol_error",
    });
    expect(window.destroyed).toBe(true);
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("only auto-starts a new project window for a control-scoped viewer", () =>
  Effect.gen(function* () {
    for (const [canControl, ready, canRenderOffscreen] of [
      [false, true, false],
      [true, true, false],
      [false, false, true],
      [true, false, true],
      [true, false, false],
    ] as const) {
      const { port, state } = makeFakePort();
      state.controlGate = { supported: true, ready, canRenderOffscreen };
      state.sources = [
        {
          id: "window:artifact",
          name: "Desktop Template",
          processId: 42,
          processStartTimeMs: 1700000000001,
          processPath: "D:/Code/demo/hello-world-go/bin/app.exe",
        },
      ];
      const host = yield* makeHost(port);
      const command = automaticRequestCommand();
      yield* host.handleCommandLine(
        JSON.stringify({ ...command, viewer: { ...command.viewer, canControl } }),
      );
      const init = yield* invokeIpc<WindowPreviewInit>(state.windows[0]!, WINDOW_PREVIEW_IPC.ready);
      expect(init.autoApprove === true).toBe(canControl && (ready || canRenderOffscreen));
    }
  }),
);

it.effect("auto-approves a launched project window without a Wails control gate", () =>
  Effect.gen(function* () {
    for (const [canControl, canLaunch, expected] of [
      [true, true, true],
      [true, false, false],
      [false, true, false],
    ] as const) {
      const { port, state } = makeFakePort();
      state.controlGate = { supported: false, ready: false };
      state.sources = [
        {
          id: "window:medassist",
          name: "MedAssist   ·   患者数据工作站",
          processId: 42,
          processStartTimeMs: 1700000000001,
          processPath:
            "C:\\Users\\demo\\AppData\\Roaming\\uv\\python\\cpython-3.8-windows-x86_64-none\\python.exe",
        },
      ];
      const host = yield* makeHost(port);
      const command = automaticRequestCommand({
        workspaceRoot: "D:\\Code\\Python\\medassist-info-sender-py",
      });
      yield* host.handleCommandLine(
        JSON.stringify({
          ...command,
          project: { ...command.project, title: "medassist-info-sender-py" },
          viewer: { ...command.viewer, canControl, canLaunch },
        }),
      );
      const init = yield* invokeIpc<WindowPreviewInit>(state.windows[0]!, WINDOW_PREVIEW_IPC.ready);
      expect(init.selectedToken).toBeDefined();
      expect(init.autoApprove).toBe(expected ? true : undefined);
      expect(state.windows[0]!.options.allowCaptureWithoutUserGesture?.()).toBe(expected);
    }
  }),
);

it.effect(
  "auto-selects the project's binary window and remembers its approval until forgotten",
  () =>
    Effect.gen(function* () {
      const { port, state } = makeFakePort();
      state.sources = [
        {
          id: "window:notepad",
          name: "Quarterly report - Notepad",
          processPath: "C:\\Windows\\System32\\notepad.exe",
        },
        {
          id: "window:artifact",
          name: "Desktop Template",
          processPath: "D:\\Code\\demo\\hello-world-go\\bin\\go-wails3-shadcn-template-dev.exe",
          processStartTimeMs: 1_700_000_000_001,
        },
        {
          id: "window:node-modules",
          name: "aicodev (Dev)",
          processPath: "D:\\Code\\demo\\hello-world-go\\node_modules\\electron\\electron.exe",
        },
      ];
      const grants = makeMemoryWindowPreviewGrantStore();
      const host = yield* makeHost(port, grants);
      const collector = yield* collectEvents(host);
      yield* nextEvent(collector.events);

      yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand()));
      const firstWindow = state.windows[0]!;
      const firstInit = yield* invokeIpc<WindowPreviewInit>(firstWindow, WINDOW_PREVIEW_IPC.ready);
      const artifactToken = firstInit.candidates.find(
        (candidate) => candidate.title === "Desktop Template",
      )!.token;
      expect(firstInit.selectedToken).toBe(artifactToken);
      expect(firstInit.autoApprove).toBeUndefined();
      expect(yield* Effect.promise(() => firstWindow.options.authorizeCapture())).toMatchObject({
        sourceId: "window:artifact",
        sourceName: "Desktop Template",
      });
      yield* invokeIpc(firstWindow, WINDOW_PREVIEW_IPC.captureReady, {
        widthPx: 1024,
        heightPx: 768,
      });
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "decision",
        sessionId,
        approved: true,
      });
      expect(
        (yield* Effect.promise(() => grants.list())).map((grant) => ({
          sourceId: grant.sourceId,
          processStartTimeMs: grant.processStartTimeMs,
        })),
      ).toEqual([{ sourceId: "window:artifact", processStartTimeMs: 1_700_000_000_001 }]);

      yield* sendIpc(firstWindow, WINDOW_PREVIEW_IPC.stop);
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "ended",
        sessionId,
        reason: "host_stopped",
      });

      const secondSession = WindowPreviewSessionId.make("preview-session-2");
      yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand({ id: secondSession })));
      const secondWindow = state.windows[1]!;
      const secondInit = yield* invokeIpc<WindowPreviewInit>(
        secondWindow,
        WINDOW_PREVIEW_IPC.ready,
      );
      expect(secondInit.autoApprove).toBe(true);
      expect(
        secondInit.candidates.find((candidate) => candidate.token === secondInit.selectedToken)
          ?.title,
      ).toBe("Desktop Template");
      expect(secondWindow.options.allowCaptureWithoutUserGesture?.()).toBe(true);
      expect(yield* Effect.promise(() => secondWindow.options.authorizeCapture())).toMatchObject({
        sourceId: "window:artifact",
      });
      yield* invokeIpc(secondWindow, WINDOW_PREVIEW_IPC.captureReady, {
        widthPx: 1024,
        heightPx: 768,
      });
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "decision",
        sessionId: secondSession,
        approved: true,
      });

      yield* sendIpc(secondWindow, WINDOW_PREVIEW_IPC.forget);
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "ended",
        sessionId: secondSession,
        reason: "host_stopped",
      });
      expect(yield* Effect.promise(() => grants.list())).toEqual([]);

      const thirdSession = WindowPreviewSessionId.make("preview-session-3");
      yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand({ id: thirdSession })));
      const thirdWindow = state.windows[2]!;
      const thirdInit = yield* invokeIpc<WindowPreviewInit>(thirdWindow, WINDOW_PREVIEW_IPC.ready);
      expect(thirdInit.autoApprove).toBeUndefined();
      expect(
        thirdInit.candidates.find((candidate) => candidate.token === thirdInit.selectedToken)
          ?.title,
      ).toBe("Desktop Template");
      yield* sendIpc(thirdWindow, WINDOW_PREVIEW_IPC.stop);
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "decision",
        sessionId: thirdSession,
        approved: false,
      });
      yield* Fiber.interrupt(collector.fiber);
    }),
);

it.effect(
  "ends with no_preview_surface when the project has no artifact window or web preview",
  () =>
    Effect.gen(function* () {
      const { port, state } = makeFakePort();
      state.sources = [
        {
          id: "window:notepad",
          name: "Quarterly report - Notepad",
          processPath: "C:\\Windows\\System32\\notepad.exe",
        },
      ];
      const host = yield* makeHost(port);
      const collector = yield* collectEvents(host);
      yield* nextEvent(collector.events);

      yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand()));
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "ended",
        sessionId,
        reason: "no_preview_surface",
        missingProjectWindow: true,
      });
      expect(state.windows).toHaveLength(0);
      yield* Fiber.interrupt(collector.fiber);
    }),
);

it.effect(
  "asks locally for ambiguous project windows and only reconnects the remembered process instance",
  () =>
    Effect.gen(function* () {
      const { port, state } = makeFakePort();
      const artifactPath = "D:\\Code\\demo\\hello-world-go\\bin\\go-wails3-shadcn-template-dev.exe";
      state.sources = [
        {
          id: "window:artifact-a",
          name: "Desktop Template",
          processPath: artifactPath,
          processStartTimeMs: 1111,
        },
        {
          id: "window:artifact-b",
          name: "Desktop Template",
          processPath: artifactPath,
          processStartTimeMs: 2222,
        },
        {
          id: "window:notepad",
          name: "Quarterly report - Notepad",
          processPath: "C:\\Windows\\System32\\notepad.exe",
        },
      ];
      const grants = makeMemoryWindowPreviewGrantStore();
      const host = yield* makeHost(port, grants);
      const collector = yield* collectEvents(host);
      yield* nextEvent(collector.events);

      // Two windows from the same project artifact are ambiguous: open the picker with no guess.
      yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand()));
      const firstWindow = state.windows[0]!;
      const firstInit = yield* invokeIpc<WindowPreviewInit>(firstWindow, WINDOW_PREVIEW_IPC.ready);
      expect(firstInit.selectedToken).toBeUndefined();
      expect(firstInit.autoApprove).toBeUndefined();
      expect(firstInit.candidates).toHaveLength(3);
      expect(yield* Effect.promise(() => firstWindow.options.authorizeCapture())).toBeNull();

      yield* sendIpc(firstWindow, WINDOW_PREVIEW_IPC.select, firstInit.candidates[1]!.token);
      expect(yield* Effect.promise(() => firstWindow.options.authorizeCapture())).toMatchObject({
        sourceId: "window:artifact-b",
      });
      yield* invokeIpc(firstWindow, WINDOW_PREVIEW_IPC.captureReady, {
        widthPx: 800,
        heightPx: 600,
      });
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "decision",
        approved: true,
      });
      expect(
        (yield* Effect.promise(() => grants.list())).map((grant) => ({
          sourceId: grant.sourceId,
          processStartTimeMs: grant.processStartTimeMs,
          kind: grant.kind,
        })),
      ).toEqual([{ sourceId: "window:artifact-b", processStartTimeMs: 2222, kind: "manual" }]);
      yield* sendIpc(firstWindow, WINDOW_PREVIEW_IPC.stop);
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "ended",
        reason: "host_stopped",
      });

      // The exact remembered instance reconnects without asking again.
      const secondSession = WindowPreviewSessionId.make("preview-session-2");
      yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand({ id: secondSession })));
      const secondWindow = state.windows[1]!;
      const secondInit = yield* invokeIpc<WindowPreviewInit>(
        secondWindow,
        WINDOW_PREVIEW_IPC.ready,
      );
      expect(secondInit.autoApprove).toBe(true);
      expect(secondInit.selectedToken).toBe(secondInit.candidates[1]!.token);
      expect(yield* Effect.promise(() => secondWindow.options.authorizeCapture())).toMatchObject({
        sourceId: "window:artifact-b",
      });
      yield* invokeIpc(secondWindow, WINDOW_PREVIEW_IPC.captureReady, {
        widthPx: 800,
        heightPx: 600,
      });
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "decision",
        sessionId: secondSession,
        approved: true,
      });
      yield* sendIpc(secondWindow, WINDOW_PREVIEW_IPC.stop);
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "ended",
        reason: "host_stopped",
      });

      // A new process reusing the same window handle/executable path is not the remembered instance.
      state.sources = [
        state.sources[0]!,
        {
          id: "window:artifact-b",
          name: "Desktop Template",
          processPath: artifactPath,
          processStartTimeMs: 3333,
        },
        state.sources[2]!,
      ];
      const thirdSession = WindowPreviewSessionId.make("preview-session-3");
      yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand({ id: thirdSession })));
      const thirdWindow = state.windows[2]!;
      const thirdInit = yield* invokeIpc<WindowPreviewInit>(thirdWindow, WINDOW_PREVIEW_IPC.ready);
      expect(thirdInit.autoApprove).toBeUndefined();
      expect(thirdInit.selectedToken).toBeUndefined();
      yield* sendIpc(thirdWindow, WINDOW_PREVIEW_IPC.stop);
      expect(yield* nextEvent(collector.events)).toMatchObject({
        type: "decision",
        sessionId: thirdSession,
        approved: false,
      });
      yield* Fiber.interrupt(collector.fiber);
    }),
);

it.effect("opens a web preview in the default browser, then reuses the approved window", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    state.sources = [
      {
        id: "window:editor",
        name: "Editor",
        processPath: "C:\\Program Files\\Code\\Code.exe",
      },
    ];
    let openCount = 0;
    state.openWebPreviewHandler = async () => {
      openCount += 1;
      state.sources.push({
        id: "window:browser",
        name: "Preview page - Google Chrome",
        processPath: "C:\\Program Files\\Chrome\\chrome.exe",
        processStartTimeMs: 1_700_000_000_002,
      });
      return "window:browser";
    };
    const host = yield* makeHost(port, makeMemoryWindowPreviewGrantStore());
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);

    const webRequest = automaticRequestCommand({ previewUrls: ["http://127.0.0.1:5173/"] });
    yield* host.handleCommandLine(JSON.stringify(webRequest));
    expect(openCount).toBe(1);
    const firstWindow = state.windows[0]!;
    const firstInit = yield* invokeIpc<WindowPreviewInit>(firstWindow, WINDOW_PREVIEW_IPC.ready);
    const browserToken = firstInit.candidates.find(
      (candidate) => candidate.title === "Preview page - Google Chrome",
    )!.token;
    expect(firstInit.selectedToken).toBe(browserToken);
    expect(firstInit.autoApprove).toBeUndefined();
    expect(yield* Effect.promise(() => firstWindow.options.authorizeCapture())).toMatchObject({
      sourceId: "window:browser",
    });
    yield* invokeIpc(firstWindow, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 1024,
      heightPx: 768,
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({ type: "decision", approved: true });
    yield* sendIpc(firstWindow, WINDOW_PREVIEW_IPC.stop);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      reason: "host_stopped",
    });

    const secondSession = WindowPreviewSessionId.make("preview-session-2");
    yield* host.handleCommandLine(
      JSON.stringify(
        automaticRequestCommand({
          id: secondSession,
          previewUrls: ["http://127.0.0.1:5173/"],
        }),
      ),
    );
    expect(openCount).toBe(1);
    const secondWindow = state.windows[1]!;
    const secondInit = yield* invokeIpc<WindowPreviewInit>(secondWindow, WINDOW_PREVIEW_IPC.ready);
    expect(secondInit.autoApprove).toBe(true);
    expect(
      secondInit.candidates.find((candidate) => candidate.token === secondInit.selectedToken)
        ?.title,
    ).toBe("Preview page - Google Chrome");
    expect(secondWindow.options.allowCaptureWithoutUserGesture?.()).toBe(true);
    expect(yield* Effect.promise(() => secondWindow.options.authorizeCapture())).toMatchObject({
      sourceId: "window:browser",
    });
    yield* invokeIpc(secondWindow, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 1024,
      heightPx: 768,
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "decision",
      sessionId: secondSession,
      approved: true,
    });
    yield* sendIpc(secondWindow, WINDOW_PREVIEW_IPC.stop);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      sessionId: secondSession,
      reason: "host_stopped",
    });
    yield* Fiber.interrupt(collector.fiber);
  }),
);

const startControlTarget = (
  host: WindowPreviewHost.WindowPreviewHost["Service"],
  state: FakeHostState,
  collector: {
    readonly events: Queue.Queue<WindowPreviewHostEvent>;
    readonly fiber: Fiber.Fiber<void>;
  },
): Effect.Effect<FakeWindow> =>
  Effect.gen(function* () {
    state.controlGate = { supported: true, ready: true };
    yield* host.handleCommandLine(JSON.stringify(requestCommand()));
    const window = state.windows[0]!;
    const init = yield* invokeIpc<WindowPreviewInit>(window, WINDOW_PREVIEW_IPC.ready);
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.select, init.candidates[0]!.token);
    yield* invokeIpc(window, WINDOW_PREVIEW_IPC.ready);
    expect(yield* Effect.promise(() => window.options.authorizeCapture())).toMatchObject({
      sourceId: "window:target-1",
    });
    yield* invokeIpc(window, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 1000,
      heightPx: 600,
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "decision",
      approved: true,
      controlAllowed: true,
    });
    return window;
  });

it.effect("stops in-flight text before the local stop can acquire the input lock", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const sent: string[] = [];
    const host = yield* makeHost({
      ...port,
      injectControlInput: async (_, event, _expiresAt, isCancelled) => {
        if (event.kind !== "text") return { accepted: false, reason: "invalid_event" };
        for (const character of event.text) {
          if (isCancelled()) return { accepted: false, reason: "injection_failed" };
          sent.push(character);
          started.resolve();
          await resume.promise;
        }
        return { accepted: true };
      },
    });
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);
    const window = yield* startControlTarget(host, state, collector);
    yield* host.handleCommandLine(
      JSON.stringify({ type: "requestControl", sessionId, epoch: 1, geometryVersion: 1 }),
    );
    const granted = yield* nextEvent(collector.events);
    if (granted.type !== "control") return yield* Effect.die("expected control");
    const sending = yield* host
      .handleCommandLine(
        JSON.stringify({
          type: "input",
          input: {
            sessionId,
            epoch: 1,
            controlLeaseId: granted.controlLeaseId,
            geometryVersion: 1,
            seq: 0,
            event: { kind: "text", text: "a secret" },
          },
        }),
      )
      .pipe(Effect.forkChild);
    yield* Effect.promise(() => started.promise);
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.stop);
    resume.resolve();
    yield* Fiber.join(sending);
    expect(sent).toEqual(["a"]);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      reason: "host_stopped",
    });
    expect(state.cancelControlInputCount).toBe(1);
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("grants local control, forwards ordered input, and releases on command", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);
    const window = yield* startControlTarget(host, state, collector);
    yield* host.handleCommandLine(
      JSON.stringify({
        type: "requestControl",
        sessionId: "stale-session",
        epoch: 1,
        geometryVersion: 1,
      }),
    );
    yield* host.handleCommandLine(
      JSON.stringify({ type: "requestControl", sessionId, epoch: 1, geometryVersion: 1 }),
    );
    const granted = yield* nextEvent(collector.events);
    expect(granted).toMatchObject({ type: "control", sessionId, epoch: 1, geometryVersion: 1 });
    if (granted.type !== "control") return yield* Effect.die("expected control");
    expect(state.controlInputs).toEqual([]);

    const inputCommand = (seq: number, event: WindowPreviewInputEvent) =>
      JSON.stringify({
        type: "input",
        input: {
          sessionId,
          epoch: 1,
          controlLeaseId: granted.controlLeaseId,
          geometryVersion: 1,
          seq,
          event,
        },
      });
    const tap: WindowPreviewInputEvent = {
      kind: "pointer.tap",
      x: 0.25,
      y: 0.5,
      button: "primary",
    };
    yield* host.handleCommandLine(inputCommand(0, tap));
    yield* host.handleCommandLine(
      JSON.stringify({
        type: "releaseControl",
        sessionId: "stale-session",
        epoch: 1,
        reason: "viewer_released",
      }),
    );
    expect(state.cancelControlInputCount).toBe(0);
    expect(state.controlInputs).toEqual([{ sourceId: "window:target-1", event: tap }]);
    yield* host.handleCommandLine(inputCommand(0, { kind: "wheel", x: 0.5, y: 0.5, deltaY: -240 }));
    expect(state.controlInputs).toHaveLength(1);
    yield* host.handleCommandLine(inputCommand(1, { kind: "text", text: "hello" }));
    expect(state.controlInputs).toHaveLength(2);

    yield* host.handleCommandLine(
      JSON.stringify({
        type: "releaseControl",
        sessionId,
        epoch: 1,
        controlLeaseId: granted.controlLeaseId,
        reason: "viewer_released",
      }),
    );
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "controlEnded",
      controlLeaseId: granted.controlLeaseId,
      reason: "viewer_released",
    });
    expect(state.cancelControlInputCount).toBe(1);
    yield* host.handleCommandLine(inputCommand(2, { kind: "key", key: "enter" }));
    expect(state.controlInputs).toHaveLength(2);
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.stop);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      sessionId,
      reason: "host_stopped",
    });
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("rejects an unavailable target and revokes a lease when the adapter loses access", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);
    const window = yield* startControlTarget(host, state, collector);
    const requestControl = () =>
      host.handleCommandLine(
        JSON.stringify({ type: "requestControl", sessionId, epoch: 1, geometryVersion: 1 }),
      );

    state.controlGate = { supported: true, ready: false, reason: "not_foreground" };
    yield* requestControl();
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "controlEnded",
      reason: "focus_lost",
    });

    state.controlGate = { supported: true, ready: true };
    yield* requestControl();
    const granted = yield* nextEvent(collector.events);
    if (granted.type !== "control") return yield* Effect.die("expected control");

    state.controlGate = { supported: true, ready: false, reason: "not_foreground" };
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "controlEnded",
      controlLeaseId: granted.controlLeaseId,
      reason: "focus_lost",
    });
    expect(state.cancelControlInputCount).toBe(1);

    state.controlGate = { supported: true, ready: true };
    yield* requestControl();
    const second = yield* nextEvent(collector.events);
    if (second.type !== "control") return yield* Effect.die("expected control");
    yield* host.handleCommandLine(
      JSON.stringify({
        type: "input",
        input: {
          sessionId,
          epoch: 1,
          controlLeaseId: second.controlLeaseId,
          geometryVersion: 1,
          seq: 0,
          event: { kind: "pointer.down", x: 0.5, y: 0.5 },
        },
      }),
    );
    expect(state.controlInputs).toHaveLength(1);
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.stop);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      sessionId,
      reason: "host_stopped",
    });
    expect(state.cancelControlInputCount).toBe(2);
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("revokes control for input failures on foreground loss and geometry mismatch", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);
    const window = yield* startControlTarget(host, state, collector);
    const requestControl = () =>
      host.handleCommandLine(
        JSON.stringify({ type: "requestControl", sessionId, epoch: 1, geometryVersion: 1 }),
      );
    const sendInput = (controlLeaseId: string, seq: number, event: WindowPreviewInputEvent) =>
      host.handleCommandLine(
        JSON.stringify({
          type: "input",
          input: {
            sessionId,
            epoch: 1,
            controlLeaseId,
            geometryVersion: 1,
            seq,
            event,
          },
        }),
      );

    yield* requestControl();
    const first = yield* nextEvent(collector.events);
    if (first.type !== "control") return yield* Effect.die("expected control");
    expect(state.controlGateGeometries).toContainEqual({ widthPx: 1000, heightPx: 600 });

    state.controlInputResult = { accepted: false, reason: "not_foreground" };
    yield* sendInput(first.controlLeaseId, 0, { kind: "pointer.move", x: 0.5, y: 0.5 });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "controlEnded",
      controlLeaseId: first.controlLeaseId,
      reason: "focus_lost",
    });
    expect(state.controlInputGeometries).toEqual([{ widthPx: 1000, heightPx: 600 }]);
    expect(state.cancelControlInputCount).toBe(1);

    state.controlInputResult = { accepted: true };
    yield* requestControl();
    const second = yield* nextEvent(collector.events);
    if (second.type !== "control") return yield* Effect.die("expected control");
    state.controlInputResult = { accepted: false, reason: "geometry_changed" };
    yield* sendInput(second.controlLeaseId, 0, { kind: "pointer.move", x: 0.5, y: 0.5 });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "controlEnded",
      controlLeaseId: second.controlLeaseId,
      reason: "geometry_changed",
    });
    expect(state.controlInputGeometries).toEqual([
      { widthPx: 1000, heightPx: 600 },
      { widthPx: 1000, heightPx: 600 },
    ]);
    expect(state.cancelControlInputCount).toBe(2);

    state.controlGate = { supported: true, ready: true };
    yield* requestControl();
    const third = yield* nextEvent(collector.events);
    if (third.type !== "control") return yield* Effect.die("expected control");
    state.controlGate = { supported: true, ready: false, reason: "geometry_changed" };
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "controlEnded",
      controlLeaseId: third.controlLeaseId,
      reason: "geometry_changed",
    });
    expect(state.controlGateGeometries.at(-1)).toEqual({ widthPx: 1000, heightPx: 600 });
    expect(state.cancelControlInputCount).toBe(3);

    yield* sendIpc(window, WINDOW_PREVIEW_IPC.stop);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      reason: "host_stopped",
    });
    yield* Fiber.interrupt(collector.fiber);
  }),
);

const replacementWorkspace = "D:\\Code\\demo\\hello-world-go";
const replacementArtifactPath =
  "D:\\Code\\demo\\hello-world-go\\bin\\go-wails3-shadcn-template-dev.exe";

const launcherAncestry = (launcherStartMs = 1_700_000_000_100) => [
  {
    processId: 30316,
    processStartTimeMs: launcherStartMs,
    processPath: "C:\\Tools\\wails3.exe",
  },
  {
    processId: 8992,
    processStartTimeMs: launcherStartMs - 50,
    processPath: "C:\\Windows\\System32\\cmd.exe",
  },
];

it.effect("announces recompiling, waits, and auto-approves a verified replacement window", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    state.sources = [
      {
        id: "window:artifact-old",
        name: "Desktop Template",
        processId: 4001,
        processPath: replacementArtifactPath,
        processStartTimeMs: 1_700_000_000_001,
      },
    ];
    state.processAncestry.set(4001, launcherAncestry());
    const grants = makeMemoryWindowPreviewGrantStore();
    const host = yield* makeHost(port, grants);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);

    yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand()));
    const firstWindow = state.windows[0]!;
    const firstInit = yield* invokeIpc<WindowPreviewInit>(firstWindow, WINDOW_PREVIEW_IPC.ready);
    expect(firstInit.selectedToken).toBeDefined();
    expect(firstInit.autoApprove).toBeUndefined();
    expect(yield* Effect.promise(() => firstWindow.options.authorizeCapture())).toMatchObject({
      sourceId: "window:artifact-old",
    });
    yield* invokeIpc(firstWindow, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 1024,
      heightPx: 768,
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "decision",
      approved: true,
    });

    state.sources = [];
    state.windowVisibility = "gone";
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      reason: "recompiling",
    });
    expect(firstWindow.destroyed).toBe(true);

    // The app is still compiling: a retry does not surface a picker or launch another request
    // window; it reports that the app is restarting again and keeps the replacement hint alive.
    yield* host.handleCommandLine(
      JSON.stringify(
        automaticRequestCommand({ id: WindowPreviewSessionId.make("preview-session-too-early") }),
      ),
    );
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      sessionId: "preview-session-too-early",
      reason: "recompiling",
    });
    expect(state.windows).toHaveLength(1);

    state.sources = [
      {
        id: "window:artifact-new",
        name: "Desktop Template",
        processId: 4002,
        processPath: "d:/CODE/demo/hello-world-go/bin/GO-WAILS3-SHADCN-TEMPLATE-DEV.EXE",
        processStartTimeMs: 1_700_000_000_500,
      },
      {
        id: "window:notepad",
        name: "Quarterly report - Notepad",
        processPath: "C:\\Windows\\System32\\notepad.exe",
      },
    ];
    state.processAncestry.set(4002, launcherAncestry());
    const secondSession = WindowPreviewSessionId.make("preview-session-2");
    yield* host.handleCommandLine(
      JSON.stringify(
        automaticRequestCommand({ id: secondSession, workspaceRoot: replacementWorkspace }),
      ),
    );
    const secondWindow = state.windows[1]!;
    const secondInit = yield* invokeIpc<WindowPreviewInit>(secondWindow, WINDOW_PREVIEW_IPC.ready);
    expect(secondInit.autoApprove).toBe(true);
    expect(
      secondInit.candidates.find((candidate) => candidate.token === secondInit.selectedToken)
        ?.title,
    ).toBe("Desktop Template");
    expect(secondWindow.options.allowCaptureWithoutUserGesture?.()).toBe(true);
    expect(yield* Effect.promise(() => secondWindow.options.authorizeCapture())).toMatchObject({
      sourceId: "window:artifact-new",
    });
    yield* invokeIpc(secondWindow, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 1024,
      heightPx: 768,
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "decision",
      sessionId: secondSession,
      approved: true,
    });
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("does not auto-approve a replacement with an unrelated launcher", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    state.sources = [
      {
        id: "window:artifact-old",
        name: "Desktop Template",
        processId: 4001,
        processPath: replacementArtifactPath,
        processStartTimeMs: 1_700_000_000_001,
      },
    ];
    state.processAncestry.set(4001, launcherAncestry());
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);

    yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand()));
    const firstWindow = state.windows[0]!;
    yield* invokeIpc(firstWindow, WINDOW_PREVIEW_IPC.ready);
    yield* Effect.promise(() => firstWindow.options.authorizeCapture());
    yield* invokeIpc(firstWindow, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 1024,
      heightPx: 768,
    });
    yield* nextEvent(collector.events);
    state.sources = [];
    state.windowVisibility = "gone";
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      reason: "recompiling",
    });

    state.windowVisibility = undefined;
    state.sources = [
      {
        id: "window:artifact-new",
        name: "Desktop Template",
        processId: 4002,
        processPath: replacementArtifactPath,
        processStartTimeMs: 1_700_000_000_500,
      },
    ];
    // Same PID with a different creation time is a reused PID, not the same launcher.
    state.processAncestry.set(4002, launcherAncestry(1_700_000_000_900));
    yield* host.handleCommandLine(
      JSON.stringify(
        automaticRequestCommand({ id: WindowPreviewSessionId.make("preview-session-2") }),
      ),
    );
    const secondWindow = state.windows[1]!;
    const secondInit = yield* invokeIpc<WindowPreviewInit>(secondWindow, WINDOW_PREVIEW_IPC.ready);
    expect(secondInit.autoApprove).toBeUndefined();
    expect(secondWindow.options.allowCaptureWithoutUserGesture?.()).toBe(false);
    expect(secondInit.selectedToken).toBeDefined();
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("does not auto-approve ambiguous replacements and falls back to local selection", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    state.sources = [
      {
        id: "window:artifact-old",
        name: "Desktop Template",
        processId: 4001,
        processPath: replacementArtifactPath,
        processStartTimeMs: 1_700_000_000_001,
      },
    ];
    state.processAncestry.set(4001, launcherAncestry());
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);

    yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand()));
    const firstWindow = state.windows[0]!;
    yield* invokeIpc(firstWindow, WINDOW_PREVIEW_IPC.ready);
    yield* Effect.promise(() => firstWindow.options.authorizeCapture());
    yield* invokeIpc(firstWindow, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 1024,
      heightPx: 768,
    });
    yield* nextEvent(collector.events);
    state.sources = [];
    state.windowVisibility = "gone";
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      reason: "recompiling",
    });

    state.windowVisibility = undefined;
    state.sources = [
      {
        id: "window:artifact-new-a",
        name: "Desktop Template",
        processId: 4002,
        processPath: replacementArtifactPath,
        processStartTimeMs: 1_700_000_000_500,
      },
      {
        id: "window:artifact-new-b",
        name: "Desktop Template",
        processId: 4003,
        processPath: replacementArtifactPath,
        processStartTimeMs: 1_700_000_000_600,
      },
    ];
    state.processAncestry.set(4002, launcherAncestry());
    state.processAncestry.set(4003, launcherAncestry());
    yield* host.handleCommandLine(
      JSON.stringify(
        automaticRequestCommand({ id: WindowPreviewSessionId.make("preview-session-2") }),
      ),
    );
    const secondWindow = state.windows[1]!;
    const secondInit = yield* invokeIpc<WindowPreviewInit>(secondWindow, WINDOW_PREVIEW_IPC.ready);
    expect(secondInit.autoApprove).toBeUndefined();
    expect(secondInit.selectedToken).toBeUndefined();
    expect(secondInit.candidates).toHaveLength(2);
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("expires the replacement authorization after two minutes", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    state.sources = [
      {
        id: "window:artifact-old",
        name: "Desktop Template",
        processId: 4001,
        processPath: replacementArtifactPath,
        processStartTimeMs: 1_700_000_000_001,
      },
    ];
    state.processAncestry.set(4001, launcherAncestry());
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);

    yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand()));
    const firstWindow = state.windows[0]!;
    yield* invokeIpc(firstWindow, WINDOW_PREVIEW_IPC.ready);
    yield* Effect.promise(() => firstWindow.options.authorizeCapture());
    yield* invokeIpc(firstWindow, WINDOW_PREVIEW_IPC.captureReady, {
      widthPx: 1024,
      heightPx: 768,
    });
    yield* nextEvent(collector.events);
    state.sources = [];
    state.windowVisibility = "gone";
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      reason: "recompiling",
    });
    yield* TestClock.adjust("121 seconds");

    state.windowVisibility = undefined;
    state.sources = [
      {
        id: "window:artifact-new",
        name: "Desktop Template",
        processId: 4002,
        processPath: replacementArtifactPath,
        processStartTimeMs: 1_700_000_000_500,
      },
    ];
    state.processAncestry.set(4002, launcherAncestry());
    yield* host.handleCommandLine(
      JSON.stringify(
        automaticRequestCommand({ id: WindowPreviewSessionId.make("preview-session-2") }),
      ),
    );
    const secondWindow = state.windows[1]!;
    const secondInit = yield* invokeIpc<WindowPreviewInit>(secondWindow, WINDOW_PREVIEW_IPC.ready);
    expect(secondInit.autoApprove).toBeUndefined();
    expect(secondWindow.options.allowCaptureWithoutUserGesture?.()).toBe(false);
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("expires a control lease locally and rejects later input", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);
    yield* startControlTarget(host, state, collector);
    yield* host.handleCommandLine(
      JSON.stringify({ type: "requestControl", sessionId, epoch: 1, geometryVersion: 1 }),
    );
    const granted = yield* nextEvent(collector.events);
    if (granted.type !== "control") return yield* Effect.die("expected control");

    yield* TestClock.adjust("5 minutes");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "controlEnded",
      controlLeaseId: granted.controlLeaseId,
      reason: "control_expired",
    });
    expect(state.cancelControlInputCount).toBe(1);
    yield* host.handleCommandLine(
      JSON.stringify({
        type: "input",
        input: {
          sessionId,
          epoch: 1,
          controlLeaseId: granted.controlLeaseId,
          geometryVersion: 1,
          seq: 0,
          event: { kind: "pointer.tap", x: 0.5, y: 0.5, button: "primary" },
        },
      }),
    );
    expect(state.controlInputs).toEqual([]);
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("revokes control when the desktop locks or the capture geometry changes", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);
    const window = yield* startControlTarget(host, state, collector);
    const requestControl = () =>
      host.handleCommandLine(
        JSON.stringify({ type: "requestControl", sessionId, epoch: 1, geometryVersion: 1 }),
      );

    yield* requestControl();
    const first = yield* nextEvent(collector.events);
    if (first.type !== "control") return yield* Effect.die("expected control");
    window.options.onDesktopPause(true);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "controlEnded",
      controlLeaseId: first.controlLeaseId,
      reason: "target_hidden",
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "state",
      state: "paused",
      reason: "session_locked",
    });
    expect(state.cancelControlInputCount).toBe(1);
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.state, { epoch: 1, state: "viewing" });
    yield* TestClock.adjust("2 seconds");
    expect(window.sent.slice(-2)).toEqual([
      { channel: WINDOW_PREVIEW_IPC.capturePaused, payload: true },
      { channel: WINDOW_PREVIEW_IPC.controlActive, payload: false },
    ]);
    window.options.onDesktopPause(false);
    state.windowVisibility = "hidden";
    yield* TestClock.adjust("2 seconds");
    expect(window.sent.slice(-2)).toEqual([
      { channel: WINDOW_PREVIEW_IPC.capturePaused, payload: true },
      { channel: WINDOW_PREVIEW_IPC.controlActive, payload: false },
    ]);
    state.sources = [{ id: "window:target-1", name: "Desktop Template" }];
    state.windowVisibility = "visible";
    yield* TestClock.adjust("2 seconds");
    expect(window.sent.at(-1)).toEqual({
      channel: WINDOW_PREVIEW_IPC.capturePaused,
      payload: false,
    });
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.state, { epoch: 1, state: "viewing" });
    expect(yield* nextEvent(collector.events)).toMatchObject({ type: "state", state: "viewing" });
    yield* requestControl();
    const second = yield* nextEvent(collector.events);
    if (second.type !== "control") return yield* Effect.die("expected control");
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.state, {
      epoch: 1,
      state: "viewing",
      geometry: { widthPx: 800, heightPx: 600 },
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "controlEnded",
      controlLeaseId: second.controlLeaseId,
      reason: "geometry_changed",
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "state",
      state: "viewing",
      geometry: { widthPx: 800, heightPx: 600 },
    });
    expect(state.cancelControlInputCount).toBe(2);
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("keeps a desktop revoke when resetMedia advances the epoch", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const canceled = Promise.withResolvers<void>();
    const host = yield* makeHost({
      ...port,
      cancelControlInput: async () => {
        state.cancelControlInputCount += 1;
        await canceled.promise;
      },
    });
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);
    const window = yield* startControlTarget(host, state, collector);
    yield* host.handleCommandLine(
      JSON.stringify({ type: "requestControl", sessionId, epoch: 1, geometryVersion: 1 }),
    );
    const granted = yield* nextEvent(collector.events);
    if (granted.type !== "control") return yield* Effect.die("expected control");

    window.options.onRevoke?.();
    const resetting = yield* host
      .handleCommandLine(JSON.stringify({ type: "resetMedia", sessionId, epoch: 2 }))
      .pipe(Effect.forkChild);
    canceled.resolve();
    yield* Fiber.join(resetting);

    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "controlEnded",
      controlLeaseId: granted.controlLeaseId,
      reason: "host_released",
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "revokeControl",
      sessionId,
      epoch: 1,
    });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "revokeControl",
      sessionId,
      epoch: 2,
    });
    expect(
      window.sent.find((entry) => entry.channel === WINDOW_PREVIEW_IPC.resetMedia)?.payload,
    ).toMatchObject({ epoch: 2 });
    expect(window.sent).toContainEqual({
      channel: WINDOW_PREVIEW_IPC.capturePaused,
      payload: false,
    });
    expect(state.cancelControlInputCount).toBe(1);

    yield* sendIpc(window, WINDOW_PREVIEW_IPC.stop);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      reason: "host_stopped",
    });
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect("keeps a hidden capture paused across resetMedia", () =>
  Effect.gen(function* () {
    const { port, state } = makeFakePort();
    const host = yield* makeHost(port);
    const collector = yield* collectEvents(host);
    yield* nextEvent(collector.events);
    const window = yield* startControlTarget(host, state, collector);

    state.windowVisibility = "hidden";
    yield* TestClock.adjust("2 seconds");
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "state",
      sessionId,
      state: "paused",
      reason: "window_hidden",
    });
    expect(window.sent.at(-1)).toEqual({
      channel: WINDOW_PREVIEW_IPC.capturePaused,
      payload: true,
    });

    const sentBeforeReset = window.sent.length;
    yield* host.handleCommandLine(JSON.stringify({ type: "resetMedia", sessionId, epoch: 2 }));
    expect(window.sent.slice(sentBeforeReset)).toMatchObject([
      {
        channel: WINDOW_PREVIEW_IPC.resetMedia,
        payload: { epoch: 2 },
      },
    ]);

    state.windowVisibility = "visible";
    yield* TestClock.adjust("2 seconds");
    expect(window.sent.at(-1)).toEqual({
      channel: WINDOW_PREVIEW_IPC.capturePaused,
      payload: false,
    });
    yield* sendIpc(window, WINDOW_PREVIEW_IPC.state, { epoch: 2, state: "viewing" });
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "state",
      sessionId,
      epoch: 2,
      state: "viewing",
    });

    yield* sendIpc(window, WINDOW_PREVIEW_IPC.stop);
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "ended",
      reason: "host_stopped",
    });
    yield* Fiber.interrupt(collector.fiber);
  }),
);

it.effect(
  "requires a local choice for a project Electron runtime instead of launching a second instance",
  () =>
    Effect.gen(function* () {
      const { port, state } = makeFakePort();
      state.sources = [
        {
          id: "window:electron",
          name: "Dev",
          processPath: "D:/Code/demo/hello-world-go/node_modules/electron/dist/electron.exe",
        },
      ];
      const host = yield* makeHost(port);
      yield* host.handleCommandLine(JSON.stringify(automaticRequestCommand()));
      const init = yield* invokeIpc<WindowPreviewInit>(state.windows[0]!, WINDOW_PREVIEW_IPC.ready);
      expect(init.selectedToken).toBeDefined();
      expect(init.autoApprove).toBeUndefined();
    }),
);
