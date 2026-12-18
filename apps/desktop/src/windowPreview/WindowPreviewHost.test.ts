import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  AuthSessionId,
  ProjectId,
  ThreadId,
  WindowPreviewHostEvent,
  WindowPreviewSessionId,
  type WindowPreviewHostCommand,
} from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as WindowPreviewHost from "./WindowPreviewHost.ts";
import type {
  OpenWindowPreviewOptions,
  WindowPreviewCaptureAuthorization,
  WindowPreviewHostPort,
  WindowPreviewSource,
  WindowPreviewWindowPort,
} from "./WindowPreviewHostPort.ts";
import { WINDOW_PREVIEW_IPC, type WindowPreviewInit } from "./WindowPreviewIpc.ts";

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
      mediaSourceId: `window:t3-self-${state.windows.length + 1}`,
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

const makeHost = (port: WindowPreviewHostPort) =>
  WindowPreviewHost.makeWithPort(port, {
    preloadPath: "/desktop/window-preview-preload.cjs",
    pageHtml: () => "<!doctype html><title>window preview test</title>",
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
    expect(yield* nextEvent(collector.events)).toMatchObject({
      type: "hello",
      version: 1,
      modes: ["view"],
    });

    yield* host.handleCommandLine(JSON.stringify(requestCommand()));
    const window = state.windows[0]!;
    state.ownIds.add(window.mediaSourceId);
    state.sources.push({ id: window.mediaSourceId, name: "T3 Code" });
    expect(window.options.preloadPath).toBe("/desktop/window-preview-preload.cjs");
    expect(window.loadedHtml).toHaveLength(1);

    const init = yield* invokeIpc<WindowPreviewInit>(window, WINDOW_PREVIEW_IPC.ready);
    expect(init.request).toMatchObject({
      projectTitle: "hello-world-go",
      threadTitle: "Fix layout",
      viewerLabel: "Paired device",
      mode: "view",
    });
    expect(init.strings.brand).toBe("T3 Code");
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
