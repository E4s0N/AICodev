import { issueRelay } from "@aicodev/shared/windowPreviewIce";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ServerConfig } from "../config.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  AuthSessionId,
  ProjectId,
  ThreadId,
  WINDOW_PREVIEW_APPROVAL_TIMEOUT_MS,
  WINDOW_PREVIEW_CONTROL_LEASE_MS,
  WINDOW_PREVIEW_CONTROL_REQUEST_TIMEOUT_MS,
  WINDOW_PREVIEW_MAX_ICE_BYTES,
  WINDOW_PREVIEW_MAX_ICE_CANDIDATES_PER_EPOCH,
  WINDOW_PREVIEW_MAX_SDP_BYTES,
  WINDOW_PREVIEW_VIEW_TIMEOUT_MS,
  WindowPreviewHostCommand,
  WindowPreviewHostEvent,
  WindowPreviewHostInstanceId,
  WindowPreviewControlLeaseId,
  WindowPreviewRequestId,
  type WindowPreviewInput,
  type WindowPreviewSessionId,
  type WindowPreviewStreamEvent,
} from "@aicodev/contracts";
import { expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as WindowPreviewDevelopment from "./WindowPreviewDevelopment.ts";
import * as WindowPreviewHostChannel from "./WindowPreviewHostChannel.ts";
import * as WindowPreviewService from "./WindowPreviewService.ts";
import * as WindowPreviewTargets from "./WindowPreviewTargets.ts";

const projectId = ProjectId.make("project:window-preview");
const threadId = ThreadId.make("thread:window-preview");
const otherThreadId = ThreadId.make("thread:window-preview-other");
const viewer = AuthSessionId.make("session:window-preview-viewer");
const otherViewer = AuthSessionId.make("session:window-preview-other");
const hostInstanceId = WindowPreviewHostInstanceId.make("host-instance-1");

const encodeJson = (value: unknown) => new TextEncoder().encode(`${JSON.stringify(value)}\n`);
const decodeCommand = Schema.decodeUnknownSync(Schema.fromJsonString(WindowPreviewHostCommand));

const makeHarness = Effect.fn("windowPreviewTest.makeHarness")(function* (
  start: WindowPreviewDevelopment.WindowPreviewDevelopment["Service"]["start"] = () =>
    Effect.succeed(null),
) {
  const input = yield* Queue.unbounded<Uint8Array, Cause.Done>();
  const commands = yield* Queue.unbounded<string>();
  const failWrites = yield* Ref.make(false);
  const channel = yield* WindowPreviewHostChannel.makeFromInput(Stream.fromQueue(input), (line) =>
    Ref.get(failWrites).pipe(
      Effect.flatMap((failed) =>
        failed
          ? Effect.fail(
              new WindowPreviewHostChannel.WindowPreviewHostChannelError({
                reason: "write_failed",
              }),
            )
          : Queue.offer(commands, line).pipe(Effect.asVoid),
      ),
    ),
  );
  const targets = WindowPreviewTargets.WindowPreviewTargets.of({
    resolve: (input): Effect.Effect<WindowPreviewTargets.WindowPreviewTargetResolution> =>
      Effect.succeed(
        input.projectId !== projectId
          ? { _tag: "project_not_found" as const }
          : input.threadId === undefined
            ? {
                _tag: "found" as const,
                projectTitle: "Desktop Template",
                workspaceRoot: "D:\\workspace\\desktop-template",
              }
            : input.threadId === threadId
              ? {
                  _tag: "found" as const,
                  projectTitle: "Desktop Template",
                  threadTitle: "Preview task",
                  workspaceRoot: "D:\\workspace\\desktop-template",
                }
              : input.threadId === otherThreadId
                ? { _tag: "thread_not_in_project" as const }
                : { _tag: "thread_not_found" as const },
      ),
  });
  const layer = WindowPreviewService.layer.pipe(
    Layer.provide(Layer.succeed(WindowPreviewHostChannel.WindowPreviewHostChannel, channel)),
    Layer.provide(Layer.succeed(WindowPreviewTargets.WindowPreviewTargets, targets)),
    Layer.provide(
      Layer.succeed(WindowPreviewDevelopment.WindowPreviewDevelopment, {
        start,
      }),
    ),
    Layer.provide(NodeCrypto.layerSecureRandom),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "aicodev-preview-" })),
    Layer.provideMerge(NodeServices.layer),
  );
  return { input, commands, failWrites, layer };
});

const hello = (overrides?: {
  readonly version?: number;
  readonly hostInstanceId?: WindowPreviewHostInstanceId;
  readonly modes?: ReadonlyArray<"view" | "control">;
}): WindowPreviewHostEvent => ({
  type: "hello",
  version: overrides?.version ?? 1,
  hostInstanceId: overrides?.hostInstanceId ?? hostInstanceId,
  platform: "win32",
  modes: overrides?.modes ?? ["view"],
});

const emitHost = (input: Queue.Queue<Uint8Array, Cause.Done>, event: WindowPreviewHostEvent) =>
  Queue.offer(input, encodeJson(event)).pipe(Effect.asVoid);

const takeCommand = (commands: Queue.Queue<string>) =>
  Queue.take(commands).pipe(Effect.map(decodeCommand));

const takeEvent = (events: Queue.Queue<WindowPreviewStreamEvent>) => Queue.take(events);

const collectStream = (stream: Stream.Stream<WindowPreviewStreamEvent>) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<WindowPreviewStreamEvent>();
    const fiber = yield* Stream.runForEach(stream, (event) =>
      Queue.offer(events, event).pipe(Effect.asVoid),
    ).pipe(Effect.forkChild);
    return { events, fiber };
  });

it("inherits desktop routing and only sends TURN credentials when the selected policy permits it", () => {
  const config = {
    enabled: true,
    policy: "relay" as const,
    urls: ["stun:rtc.test", "turn:rtc.test"],
    sharedSecret: "test-only-secret-for-window-preview",
  };
  expect(issueRelay(config, undefined, "a", 123)?.iceTransportPolicy).toBe("relay");
  expect(issueRelay(config, "auto", "a", 123)?.iceTransportPolicy).toBe("all");
  expect(issueRelay(config, "direct", "a", 123)).toEqual({
    iceTransportPolicy: "all",
    iceServers: [{ urls: "stun:rtc.test" }],
  });
  expect(issueRelay({ ...config, enabled: false }, "relay", "a", 123)).toBeNull();
  expect(issueRelay({ ...config, enabled: false }, "auto", "a", 123)).toBeUndefined();
});

it.effect("issues scoped TURN credentials to both peers without forwarding the shared secret", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { secretsDir } = yield* ServerConfig;
      yield* fs.makeDirectory(secretsDir, { recursive: true });
      const file = path.join(secretsDir, "window-preview-ice.json");
      const urls = ["stun:rtc.test:3478", "turn:rtc.test:3478?transport=tcp"];
      yield* emitHost(harness.input, hello());
      yield* takeCommand(harness.commands);
      yield* fs.writeFileString(file, JSON.stringify({ urls, relayOnly: true }));
      expect((yield* Effect.flip(service.request(viewer, { projectId }))).reason).toBe(
        "internal_error",
      );
      const sharedSecret = "test-only-secret-for-window-preview";
      yield* fs.writeFileString(file, JSON.stringify({ urls, sharedSecret }));
      const session = yield* service.request(viewer, { projectId });
      const command = yield* takeCommand(harness.commands);
      expect(session.ice).toBeUndefined();
      if (command.type !== "request") throw new Error("Expected a preview request");
      const stream = yield* collectStream(
        yield* service.subscribe(viewer, { sessionId: session.sessionId }),
      );
      yield* takeEvent(stream.events);
      yield* emitHost(harness.input, {
        type: "decision",
        sessionId: session.sessionId,
        approved: true,
        target: { id: "target-1", label: "Desktop Template" },
        geometry: { widthPx: 1000, heightPx: 600 },
      });
      expect(yield* takeEvent(stream.events)).toMatchObject({
        type: "state",
        session: { state: "connecting", ice: command.ice },
      });
      expect(command.ice).toEqual({
        iceTransportPolicy: "all",
        iceServers: [
          { urls: urls[0] },
          {
            urls: urls[1],
            username: expect.stringContaining(":" + session.sessionId),
            credential: expect.stringMatching(/^[a-zA-Z0-9+/]{27}=$/),
          },
        ],
      });
      expect(JSON.stringify([command, session])).not.toContain(sharedSecret);
      yield* Fiber.interrupt(stream.fiber);
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("reports capability reasons without leaking host or window details", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;

      expect(yield* service.capabilities({ projectId })).toEqual({
        version: 1,
        available: false,
        modes: ["view"],
        reason: "host_unavailable",
      });
      expect(
        (yield* Effect.flip(service.capabilities({ projectId: ProjectId.make("project:missing") })))
          .reason,
      ).toBe("project_not_found");
      expect(
        (yield* Effect.flip(
          service.request(viewer, { projectId, threadId: ThreadId.make("thread:missing") }),
        )).reason,
      ).toBe("thread_not_found");
      expect(
        (yield* Effect.flip(service.request(viewer, { projectId, threadId: otherThreadId })))
          .reason,
      ).toBe("thread_not_in_project");
      expect((yield* Effect.flip(service.request(viewer, { projectId }))).reason).toBe(
        "host_unavailable",
      );

      yield* emitHost(harness.input, hello({ version: 2 }));
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "unsupported",
        supportedVersion: 1,
        reason: "version",
      });
      const unsupportedVersion = yield* service.capabilities({ projectId });
      expect(unsupportedVersion).toMatchObject({
        available: false,
        reason: "protocol_unsupported",
      });
      expect((yield* Effect.flip(service.request(viewer, { projectId }))).reason).toBe(
        "protocol_unsupported",
      );

      yield* emitHost(harness.input, hello({ modes: [] }));
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "unsupported",
        supportedVersion: 1,
        reason: "capabilities",
      });

      yield* emitHost(harness.input, hello());
      expect(yield* takeCommand(harness.commands)).toEqual({ type: "welcome", version: 1 });
      const available = yield* service.capabilities({ projectId });
      expect(available).toEqual({
        version: 1,
        available: true,
        modes: ["view"],
      });
      expect(Object.keys(available).sort()).toEqual(["available", "modes", "version"]);
    }).pipe(Effect.provide(harness.layer));
  }),
);

const startControlView = (
  harness: {
    readonly input: Queue.Queue<Uint8Array, Cause.Done>;
    readonly commands: Queue.Queue<string>;
  },
  service: WindowPreviewService.WindowPreviewService["Service"],
  options: {
    readonly resumable?: boolean;
    readonly controlModes?: boolean;
    readonly controlAllowed?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const modes: ReadonlyArray<"view" | "control"> =
      options.controlModes === false ? ["view"] : ["view", "control"];
    const flags = options.resumable ? { resumable: true } : {};
    yield* emitHost(harness.input, { ...hello({ modes }), ...flags });
    expect(yield* takeCommand(harness.commands)).toEqual({ type: "welcome", version: 1 });
    const pending = yield* service.request(viewer, { projectId, threadId, ...flags });
    expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "request" });
    const stream = yield* collectStream(
      yield* service.subscribe(viewer, { sessionId: pending.sessionId }),
    );
    expect(yield* takeEvent(stream.events)).toMatchObject({
      type: "state",
      session: { state: "waiting_for_approval" },
    });
    yield* emitHost(harness.input, {
      type: "decision",
      sessionId: pending.sessionId,
      approved: true,
      target: { id: "target-1", label: "Desktop Template" },
      geometry: { widthPx: 1000, heightPx: 600 },
      ...(options.controlAllowed === false ? {} : { controlAllowed: true }),
    });
    expect(yield* takeEvent(stream.events)).toMatchObject({
      type: "state",
      session: {
        state: "connecting",
        epoch: 1,
        revision: 1,
        controlAllowed: options.controlAllowed !== false && options.controlModes !== false,
      },
    });
    yield* emitHost(harness.input, {
      type: "state",
      sessionId: pending.sessionId,
      epoch: 1,
      state: "viewing",
      geometry: { widthPx: 1000, heightPx: 600 },
    });
    expect(yield* takeEvent(stream.events)).toMatchObject({
      type: "state",
      session: { state: "viewing", revision: 2, geometry: { version: 1 } },
    });
    return { sessionId: pending.sessionId, events: stream.events, fiber: stream.fiber };
  });

const grantControl = (
  harness: {
    readonly input: Queue.Queue<Uint8Array, Cause.Done>;
    readonly commands: Queue.Queue<string>;
  },
  service: WindowPreviewService.WindowPreviewService["Service"],
  sessionId: WindowPreviewSessionId,
  controlLeaseId: WindowPreviewControlLeaseId,
  geometryVersion = 1,
) =>
  Effect.gen(function* () {
    const requestFiber = yield* service
      .requestControl(viewer, { sessionId, epoch: 1 })
      .pipe(Effect.forkChild);
    expect(yield* takeCommand(harness.commands)).toEqual({
      type: "requestControl",
      sessionId,
      epoch: 1,
      geometryVersion,
    });
    const expiresAt = DateTime.add(yield* DateTime.now, {
      milliseconds: WINDOW_PREVIEW_CONTROL_LEASE_MS,
    });
    yield* emitHost(harness.input, {
      type: "control",
      sessionId,
      epoch: 1,
      controlLeaseId,
      expiresAt,
      geometryVersion,
    });
    const lease = yield* Fiber.join(requestFiber);
    return { lease, expiresAt };
  });

it.effect("grants a control lease, validates ordered input, and releases idempotently", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      const { sessionId, events, fiber } = yield* startControlView(harness, service);
      const controlLeaseId = WindowPreviewControlLeaseId.make("lease-1");
      const { lease, expiresAt } = yield* grantControl(harness, service, sessionId, controlLeaseId);
      expect(lease.controlLeaseId).toBe(controlLeaseId);
      expect(lease.geometryVersion).toBe(1);
      expect(DateTime.toEpochMillis(lease.expiresAt)).toBe(DateTime.toEpochMillis(expiresAt));
      expect(yield* takeEvent(events)).toMatchObject({
        type: "state",
        session: {
          control: { controlLeaseId, geometryVersion: 1 },
          revision: 3,
        },
      });

      // A repeated request while the lease is live returns the same lease without re-prompting.
      expect(yield* service.requestControl(viewer, { sessionId, epoch: 1 })).toEqual(lease);

      const baseInput = {
        sessionId,
        epoch: 1,
        controlLeaseId,
        geometryVersion: 1,
        seq: 0,
        event: { kind: "pointer.tap", x: 0.5, y: 0.5, button: "primary" },
      } satisfies WindowPreviewInput;
      expect((yield* Effect.flip(service.input(otherViewer, baseInput))).reason).toBe(
        "session_not_found",
      );
      expect((yield* Effect.flip(service.input(viewer, { ...baseInput, epoch: 0 }))).reason).toBe(
        "stale_epoch",
      );
      expect(
        (yield* Effect.flip(service.input(viewer, { ...baseInput, geometryVersion: 2 }))).reason,
      ).toBe("stale_geometry");
      expect(
        (yield* Effect.flip(
          service.input(viewer, {
            ...baseInput,
            controlLeaseId: WindowPreviewControlLeaseId.make("other"),
          }),
        )).reason,
      ).toBe("stale_control_lease");

      expect(yield* service.input(viewer, baseInput)).toEqual({ accepted: true });
      expect(yield* takeCommand(harness.commands)).toEqual({ type: "input", input: baseInput });
      expect((yield* Effect.flip(service.input(viewer, baseInput))).reason).toBe("stale_input");
      const keyInput = {
        ...baseInput,
        seq: 1,
        event: { kind: "key", key: "enter" },
      } satisfies WindowPreviewInput;
      expect(yield* service.input(viewer, keyInput)).toEqual({ accepted: true });
      expect(yield* takeCommand(harness.commands)).toEqual({ type: "input", input: keyInput });

      expect(yield* service.releaseControl(viewer, { sessionId, controlLeaseId })).toEqual({
        released: true,
      });
      const released = yield* takeEvent(events);
      expect(released).toMatchObject({ type: "state", session: { revision: 4 } });
      if (released.type === "state") expect(released.session.control).toBeUndefined();
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "releaseControl",
        sessionId,
        epoch: 1,
        controlLeaseId,
        reason: "viewer_released",
      });
      expect(yield* service.releaseControl(viewer, { sessionId, controlLeaseId })).toEqual({
        released: true,
      });
      expect((yield* Effect.flip(service.input(viewer, keyInput))).reason).toBe(
        "stale_control_lease",
      );

      yield* service.stop(viewer, { sessionId });
      expect(yield* takeEvent(events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "viewer_stopped" },
      });
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "stop",
        sessionId,
        reason: "viewer_stopped",
      });
      yield* Fiber.interrupt(fiber);
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("handles control denial, timeout, geometry revocation, and lease expiry", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      const { sessionId, events, fiber } = yield* startControlView(harness, service);
      const controlLeaseId = WindowPreviewControlLeaseId.make("lease-1");

      const denied = yield* service
        .requestControl(viewer, { sessionId, epoch: 1 })
        .pipe(Effect.forkChild);
      expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "requestControl" });
      yield* emitHost(harness.input, {
        type: "controlEnded",
        sessionId,
        epoch: 1,
        reason: "control_denied",
      });
      expect((yield* Effect.flip(Fiber.join(denied))).reason).toBe("control_denied");

      const timedOut = yield* service
        .requestControl(viewer, { sessionId, epoch: 1 })
        .pipe(Effect.forkChild);
      expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "requestControl" });
      yield* TestClock.adjust(WINDOW_PREVIEW_CONTROL_REQUEST_TIMEOUT_MS);
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "releaseControl",
        sessionId,
        epoch: 1,
        reason: "control_timeout",
      });
      expect((yield* Effect.flip(Fiber.join(timedOut))).reason).toBe("control_timeout");

      const granted = yield* grantControl(harness, service, sessionId, controlLeaseId);
      expect(granted.lease.controlLeaseId).toBe(controlLeaseId);
      expect(yield* takeEvent(events)).toMatchObject({
        type: "state",
        session: { control: { controlLeaseId }, revision: 3 },
      });
      yield* emitHost(harness.input, {
        type: "state",
        sessionId,
        epoch: 1,
        state: "viewing",
        geometry: { widthPx: 1200, heightPx: 700 },
      });
      const resized = yield* takeEvent(events);
      expect(resized).toMatchObject({
        type: "state",
        session: { state: "viewing", geometry: { version: 2, widthPx: 1200, heightPx: 700 } },
      });
      if (resized.type === "state") expect(resized.session.control).toBeUndefined();
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "releaseControl",
        sessionId,
        epoch: 1,
        controlLeaseId,
        reason: "geometry_changed",
      });
      expect(
        (yield* Effect.flip(
          service.input(viewer, {
            sessionId,
            epoch: 1,
            controlLeaseId,
            geometryVersion: 1,
            seq: 0,
            event: { kind: "pointer.tap", x: 0.5, y: 0.5, button: "primary" },
          }),
        )).reason,
      ).toBe("stale_control_lease");

      const secondLeaseId = WindowPreviewControlLeaseId.make("lease-2");
      const second = yield* grantControl(harness, service, sessionId, secondLeaseId, 2);
      expect(second.lease.geometryVersion).toBe(2);
      expect(yield* takeEvent(events)).toMatchObject({
        type: "state",
        session: { control: { controlLeaseId: secondLeaseId, geometryVersion: 2 } },
      });
      yield* TestClock.adjust(WINDOW_PREVIEW_CONTROL_LEASE_MS);
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "releaseControl",
        sessionId,
        epoch: 1,
        controlLeaseId: secondLeaseId,
        reason: "control_expired",
      });
      const expired = yield* takeEvent(events);
      if (expired.type === "state") expect(expired.session.control).toBeUndefined();
      yield* Fiber.interrupt(fiber);
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect(
  "keeps control unavailable when the host mode or approved decision does not allow it",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const service = yield* WindowPreviewService.WindowPreviewService;
        const { sessionId, fiber } = yield* startControlView(harness, service, {
          controlModes: false,
        });
        expect(yield* service.capabilities({ projectId })).toEqual({
          version: 1,
          available: true,
          modes: ["view"],
        });
        expect(
          (yield* Effect.flip(service.requestControl(viewer, { sessionId, epoch: 1 }))).reason,
        ).toBe("control_not_allowed");
        yield* Fiber.interrupt(fiber);
      }).pipe(Effect.provide(harness.layer));

      const secondHarness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const service = yield* WindowPreviewService.WindowPreviewService;
        const { sessionId, fiber } = yield* startControlView(secondHarness, service, {
          controlAllowed: false,
        });
        expect(
          (yield* Effect.flip(service.requestControl(viewer, { sessionId, epoch: 1 }))).reason,
        ).toBe("control_not_allowed");
        yield* Fiber.interrupt(fiber);
      }).pipe(Effect.provide(secondHarness.layer));
    }),
);

it.effect(
  "forwards a bounded viewer label to the host request and omits absent or blank labels",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const service = yield* WindowPreviewService.WindowPreviewService;
        yield* emitHost(harness.input, hello());
        yield* takeCommand(harness.commands);

        const labeled = yield* service.request(
          viewer,
          { projectId },
          { viewerLabel: "  Pixel 9  " },
        );
        expect(yield* takeCommand(harness.commands)).toEqual({
          type: "request",
          sessionId: labeled.sessionId,
          project: {
            id: projectId,
            title: "Desktop Template",
            workspaceRoot: "D:\\workspace\\desktop-template",
          },
          viewer: { sessionId: viewer, label: "Pixel 9" },
        });
        yield* service.stop(viewer, { sessionId: labeled.sessionId });
        expect(yield* takeCommand(harness.commands)).toEqual({
          type: "cancelRequest",
          sessionId: labeled.sessionId,
          reason: "viewer_stopped",
        });

        const blank = yield* service.request(viewer, { projectId }, { viewerLabel: "   " });
        expect(yield* takeCommand(harness.commands)).toEqual({
          type: "request",
          sessionId: blank.sessionId,
          project: {
            id: projectId,
            title: "Desktop Template",
            workspaceRoot: "D:\\workspace\\desktop-template",
          },
          viewer: { sessionId: viewer },
        });
        yield* service.stop(viewer, { sessionId: blank.sessionId });
        expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "cancelRequest" });

        const unlabelled = yield* service.request(viewer, { projectId });
        expect(yield* takeCommand(harness.commands)).toEqual({
          type: "request",
          sessionId: unlabelled.sessionId,
          project: {
            id: projectId,
            title: "Desktop Template",
            workspaceRoot: "D:\\workspace\\desktop-template",
          },
          viewer: { sessionId: viewer },
        });
        yield* service.stop(viewer, { sessionId: unlabelled.sessionId });
        expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "cancelRequest" });

        const long = yield* service.request(
          viewer,
          { projectId },
          { viewerLabel: "x".repeat(130) },
        );
        expect(yield* takeCommand(harness.commands)).toEqual({
          type: "request",
          sessionId: long.sessionId,
          project: {
            id: projectId,
            title: "Desktop Template",
            workspaceRoot: "D:\\workspace\\desktop-template",
          },
          viewer: { sessionId: viewer, label: "x".repeat(120) },
        });
        yield* service.stop(viewer, { sessionId: long.sessionId });
        expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "cancelRequest" });
      }).pipe(Effect.provide(harness.layer));
    }),
);

it.effect("runs the read-only approval, viewing, signaling and stop flow", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      yield* emitHost(harness.input, hello());
      yield* takeCommand(harness.commands);

      const pending = yield* service.request(viewer, {
        projectId,
        threadId,
        requestId: WindowPreviewRequestId.make("request-1"),
      });
      expect(pending).toMatchObject({
        version: 1,
        projectId,
        threadId,
        mode: "view",
        state: "waiting_for_approval",
        epoch: 0,
        revision: 0,
        controlAllowed: false,
      });
      expect(
        DateTime.toEpochMillis(pending.expiresAt) - DateTime.toEpochMillis(yield* DateTime.now),
      ).toBe(WINDOW_PREVIEW_APPROVAL_TIMEOUT_MS);
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "request",
        sessionId: pending.sessionId,
        project: {
          id: projectId,
          title: "Desktop Template",
          workspaceRoot: "D:\\workspace\\desktop-template",
        },
        thread: { id: threadId, title: "Preview task" },
        viewer: { sessionId: viewer },
      });

      const duplicate = yield* service.request(viewer, {
        projectId,
        threadId,
        requestId: WindowPreviewRequestId.make("request-1"),
      });
      expect(duplicate.sessionId).toBe(pending.sessionId);

      const stream = yield* service.subscribe(viewer, { sessionId: pending.sessionId });
      const subscribed = yield* collectStream(stream);
      expect(yield* takeEvent(subscribed.events)).toMatchObject({
        type: "state",
        session: { state: "waiting_for_approval", revision: 0 },
      });

      yield* emitHost(harness.input, {
        type: "decision",
        sessionId: pending.sessionId,
        approved: true,
        target: { id: "target-1", label: "Desktop Template" },
        geometry: { widthPx: 1280, heightPx: 800 },
      });
      const approved = yield* takeEvent(subscribed.events);
      expect(approved).toMatchObject({
        type: "state",
        session: {
          state: "connecting",
          epoch: 1,
          revision: 1,
          source: { label: "Desktop Template" },
          geometry: { version: 1, widthPx: 1280, heightPx: 800 },
          controlAllowed: false,
        },
      });
      if (approved.type !== "state") return yield* Effect.die("expected state");
      expect(
        DateTime.toEpochMillis(approved.session.expiresAt) -
          DateTime.toEpochMillis(yield* DateTime.now),
      ).toBe(WINDOW_PREVIEW_VIEW_TIMEOUT_MS);

      const offer = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n";
      expect(
        yield* service.signal(viewer, {
          sessionId: pending.sessionId,
          epoch: 1,
          seq: 0,
          signal: { type: "offer", sdp: offer },
        }),
      ).toEqual({ accepted: true });
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "signal",
        sessionId: pending.sessionId,
        epoch: 1,
        seq: 0,
        signal: { type: "offer", sdp: offer },
      });

      // Stale host signals are dropped; the valid answer is the first signal event.
      yield* emitHost(harness.input, {
        type: "signal",
        sessionId: pending.sessionId,
        epoch: 0,
        seq: 0,
        signal: { type: "answer", sdp: "stale" },
      });
      yield* emitHost(harness.input, {
        type: "signal",
        sessionId: pending.sessionId,
        epoch: 1,
        seq: 0,
        signal: { type: "answer", sdp: "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n" },
      });
      expect(yield* takeEvent(subscribed.events)).toMatchObject({
        type: "signal",
        sessionId: pending.sessionId,
        epoch: 1,
        seq: 0,
        signal: { type: "answer", sdp: "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n" },
      });

      yield* emitHost(harness.input, {
        type: "state",
        sessionId: pending.sessionId,
        epoch: 1,
        state: "viewing",
        geometry: { widthPx: 1280, heightPx: 800 },
      });
      expect(yield* takeEvent(subscribed.events)).toMatchObject({
        type: "state",
        session: { state: "viewing", revision: 2, geometry: { version: 1 } },
      });

      yield* emitHost(harness.input, {
        type: "state",
        sessionId: pending.sessionId,
        epoch: 1,
        state: "paused",
        reason: "window_hidden",
        geometry: { widthPx: 1280, heightPx: 720 },
      });
      expect(yield* takeEvent(subscribed.events)).toMatchObject({
        type: "state",
        session: {
          state: "paused",
          reason: "window_hidden",
          revision: 3,
          geometry: { version: 2, widthPx: 1280, heightPx: 720 },
        },
      });

      expect(yield* service.stop(viewer, { sessionId: pending.sessionId })).toEqual({
        closed: true,
      });
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "stop",
        sessionId: pending.sessionId,
        reason: "viewer_stopped",
      });
      expect(yield* takeEvent(subscribed.events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "viewer_stopped", revision: 4 },
      });
      expect(yield* Fiber.join(subscribed.fiber)).toBeUndefined();
      expect(yield* service.stop(viewer, { sessionId: pending.sessionId })).toEqual({
        closed: true,
      });
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("enforces ownership, single-viewer limits, sequence, size, and candidate limits", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      yield* emitHost(harness.input, hello());
      yield* takeCommand(harness.commands);

      const pending = yield* service.request(viewer, { projectId, threadId });
      expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "request" });

      expect((yield* Effect.flip(service.request(otherViewer, { projectId }))).reason).toBe("busy");
      expect(
        (yield* Effect.flip(service.subscribe(otherViewer, { sessionId: pending.sessionId })))
          .reason,
      ).toBe("session_not_found");
      expect(
        (yield* Effect.flip(
          service.signal(otherViewer, {
            sessionId: pending.sessionId,
            epoch: 0,
            seq: 0,
            signal: { type: "offer", sdp: "v=0" },
          }),
        )).reason,
      ).toBe("session_not_found");
      expect(
        (yield* Effect.flip(service.stop(otherViewer, { sessionId: pending.sessionId }))).reason,
      ).toBe("session_not_found");
      expect(
        (yield* Effect.flip(
          service.signal(viewer, {
            sessionId: pending.sessionId,
            epoch: 0,
            seq: 0,
            signal: { type: "offer", sdp: "v=0" },
          }),
        )).reason,
      ).toBe("invalid_state");
      expect((yield* Effect.flip(service.request(viewer, { projectId }))).reason).toBe(
        "already_active",
      );

      const stream = yield* collectStream(
        yield* service.subscribe(viewer, { sessionId: pending.sessionId }),
      );
      expect(yield* takeEvent(stream.events)).toMatchObject({
        type: "state",
        session: { state: "waiting_for_approval" },
      });
      yield* emitHost(harness.input, {
        type: "decision",
        sessionId: pending.sessionId,
        approved: true,
        target: { id: "target-1", label: "Desktop Template" },
        geometry: { widthPx: 1280, heightPx: 800 },
      });
      expect(yield* takeEvent(stream.events)).toMatchObject({
        type: "state",
        session: { state: "connecting", epoch: 1 },
      });
      yield* service.signal(viewer, {
        sessionId: pending.sessionId,
        epoch: 1,
        seq: 0,
        signal: { type: "offer", sdp: "v=0" },
      });
      yield* takeCommand(harness.commands);

      expect(
        (yield* Effect.flip(
          service.signal(viewer, {
            sessionId: pending.sessionId,
            epoch: 0,
            seq: 1,
            signal: { type: "ice", candidate: "candidate" },
          }),
        )).reason,
      ).toBe("stale_epoch");
      expect(
        (yield* Effect.flip(
          service.signal(viewer, {
            sessionId: pending.sessionId,
            epoch: 1,
            seq: 0,
            signal: { type: "ice", candidate: "candidate" },
          }),
        )).reason,
      ).toBe("stale_signal");
      expect(
        (yield* Effect.flip(
          service.signal(viewer, {
            sessionId: pending.sessionId,
            epoch: 1,
            seq: 1,
            signal: { type: "offer", sdp: "" },
          }),
        )).reason,
      ).toBe("invalid_signal");
      expect(
        (yield* Effect.flip(
          service.signal(viewer, {
            sessionId: pending.sessionId,
            epoch: 1,
            seq: 1,
            signal: { type: "offer", sdp: "x".repeat(WINDOW_PREVIEW_MAX_SDP_BYTES + 1) },
          }),
        )).reason,
      ).toBe("signal_too_large");
      expect(
        (yield* Effect.flip(
          service.signal(viewer, {
            sessionId: pending.sessionId,
            epoch: 1,
            seq: 1,
            signal: { type: "ice", candidate: "x".repeat(WINDOW_PREVIEW_MAX_ICE_BYTES + 1) },
          }),
        )).reason,
      ).toBe("signal_too_large");

      for (let index = 1; index <= WINDOW_PREVIEW_MAX_ICE_CANDIDATES_PER_EPOCH; index += 1) {
        yield* service.signal(viewer, {
          sessionId: pending.sessionId,
          epoch: 1,
          seq: index,
          signal: { type: "ice", candidate: "candidate" },
        });
      }
      for (let index = 0; index < WINDOW_PREVIEW_MAX_ICE_CANDIDATES_PER_EPOCH; index += 1) {
        yield* takeCommand(harness.commands);
      }
      expect(
        (yield* Effect.flip(
          service.signal(viewer, {
            sessionId: pending.sessionId,
            epoch: 1,
            seq: WINDOW_PREVIEW_MAX_ICE_CANDIDATES_PER_EPOCH + 1,
            signal: { type: "ice", candidate: "candidate" },
          }),
        )).reason,
      ).toBe("signal_limit_exceeded");

      yield* emitHost(harness.input, {
        type: "signal",
        sessionId: pending.sessionId,
        epoch: 1,
        seq: 0,
        signal: { type: "answer", sdp: "x".repeat(WINDOW_PREVIEW_MAX_SDP_BYTES + 1) },
      });
      expect(yield* takeCommand(harness.commands)).toMatchObject({
        type: "stop",
        sessionId: pending.sessionId,
        reason: "protocol_error",
      });
      const snapshot = yield* service.subscribe(viewer, { sessionId: pending.sessionId });
      const events = yield* collectStream(snapshot);
      expect(yield* takeEvent(events.events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "protocol_error" },
      });
      expect(yield* Fiber.join(events.fiber)).toBeUndefined();
      expect(yield* Fiber.join(stream.fiber)).toBeUndefined();
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("ends sessions and rejects new requests when the host disconnects", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      yield* emitHost(harness.input, hello());
      yield* takeCommand(harness.commands);

      const first = yield* service.request(viewer, { projectId });
      yield* takeCommand(harness.commands);
      const firstStream = yield* collectStream(
        yield* service.subscribe(viewer, { sessionId: first.sessionId }),
      );
      expect(yield* takeEvent(firstStream.events)).toMatchObject({
        session: { state: "waiting_for_approval" },
      });

      yield* Queue.end(harness.input);
      expect(yield* takeEvent(firstStream.events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "host_unavailable" },
      });
      expect(yield* Fiber.join(firstStream.fiber)).toBeUndefined();
      expect(yield* service.capabilities({ projectId })).toMatchObject({
        available: false,
        reason: "host_unavailable",
      });
      expect((yield* Effect.flip(service.request(viewer, { projectId }))).reason).toBe(
        "host_unavailable",
      );
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("ends sessions and rejects new requests when the host sends an invalid message", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      yield* emitHost(harness.input, hello());
      yield* takeCommand(harness.commands);

      const active = yield* service.request(viewer, { projectId });
      yield* takeCommand(harness.commands);
      const stream = yield* collectStream(
        yield* service.subscribe(viewer, { sessionId: active.sessionId }),
      );
      expect(yield* takeEvent(stream.events)).toMatchObject({
        session: { state: "waiting_for_approval" },
      });

      yield* Queue.offer(harness.input, new TextEncoder().encode("{not-json\n"));
      expect(yield* takeEvent(stream.events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "protocol_error" },
      });
      expect(yield* Fiber.join(stream.fiber)).toBeUndefined();
      expect(yield* service.capabilities({ projectId })).toMatchObject({
        available: false,
        reason: "protocol_error",
      });
      expect((yield* Effect.flip(service.request(viewer, { projectId }))).reason).toBe(
        "protocol_error",
      );
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("stops an active preview when its viewer connection closes", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      yield* emitHost(harness.input, hello());
      yield* takeCommand(harness.commands);

      const active = yield* service.request(viewer, { projectId });
      yield* takeCommand(harness.commands);
      const stream = yield* collectStream(
        yield* service.subscribe(viewer, { sessionId: active.sessionId }),
      );
      expect(yield* takeEvent(stream.events)).toMatchObject({
        session: { state: "waiting_for_approval" },
      });

      yield* service.disconnectViewer(otherViewer);
      yield* service.disconnectViewer(viewer);
      expect(yield* takeCommand(harness.commands)).toMatchObject({
        type: "cancelRequest",
        sessionId: active.sessionId,
        reason: "viewer_disconnected",
      });
      expect(yield* takeEvent(stream.events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "viewer_disconnected" },
      });
      expect(yield* Fiber.join(stream.fiber)).toBeUndefined();
      expect(yield* service.capabilities({ projectId })).toMatchObject({ available: true });
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("stops a controlling viewer on disconnect so the host can release held input", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      const { sessionId, events, fiber } = yield* startControlView(harness, service);
      const controlLeaseId = WindowPreviewControlLeaseId.make("lease-disconnect");
      yield* grantControl(harness, service, sessionId, controlLeaseId);
      expect(yield* takeEvent(events)).toMatchObject({
        type: "state",
        session: { control: { controlLeaseId } },
      });

      const down = {
        sessionId,
        epoch: 1,
        controlLeaseId,
        geometryVersion: 1,
        seq: 0,
        event: { kind: "pointer.down", x: 0.25, y: 0.25 },
      } satisfies WindowPreviewInput;
      expect(yield* service.input(viewer, down)).toEqual({ accepted: true });
      expect(yield* takeCommand(harness.commands)).toEqual({ type: "input", input: down });

      yield* service.disconnectViewer(viewer);
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "stop",
        sessionId,
        reason: "viewer_disconnected",
      });
      const ended = yield* takeEvent(events);
      expect(ended).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "viewer_disconnected" },
      });
      if (ended.type === "state") expect(ended.session.control).toBeUndefined();
      expect(yield* Fiber.join(fiber)).toBeUndefined();
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("treats a failed host write as host loss and ends the session", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      yield* emitHost(harness.input, hello());
      yield* takeCommand(harness.commands);

      const active = yield* service.request(viewer, { projectId });
      yield* takeCommand(harness.commands);
      const stream = yield* collectStream(
        yield* service.subscribe(viewer, { sessionId: active.sessionId }),
      );
      expect(yield* takeEvent(stream.events)).toMatchObject({
        session: { state: "waiting_for_approval" },
      });
      yield* emitHost(harness.input, {
        type: "decision",
        sessionId: active.sessionId,
        approved: true,
        target: { id: "target-1", label: "Desktop Template" },
        geometry: { widthPx: 1280, heightPx: 800 },
      });
      expect(yield* takeEvent(stream.events)).toMatchObject({
        session: { state: "connecting", epoch: 1 },
      });

      yield* Ref.set(harness.failWrites, true);
      expect(
        (yield* Effect.flip(
          service.signal(viewer, {
            sessionId: active.sessionId,
            epoch: 1,
            seq: 0,
            signal: { type: "offer", sdp: "v=0" },
          }),
        )).reason,
      ).toBe("host_unavailable");
      expect(yield* takeEvent(stream.events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "host_unavailable" },
      });
      expect(yield* Fiber.join(stream.fiber)).toBeUndefined();
      expect(yield* service.capabilities({ projectId })).toMatchObject({
        available: false,
        reason: "host_unavailable",
      });
      expect((yield* Effect.flip(service.request(viewer, { projectId }))).reason).toBe(
        "host_unavailable",
      );
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("expires approval after 60 seconds and viewing after 30 minutes", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      yield* emitHost(harness.input, hello());
      yield* takeCommand(harness.commands);

      const pending = yield* service.request(viewer, { projectId });
      yield* takeCommand(harness.commands);
      const pendingStream = yield* collectStream(
        yield* service.subscribe(viewer, { sessionId: pending.sessionId }),
      );
      expect(yield* takeEvent(pendingStream.events)).toMatchObject({
        session: { state: "waiting_for_approval" },
      });
      yield* TestClock.adjust(WINDOW_PREVIEW_APPROVAL_TIMEOUT_MS);
      expect(yield* takeEvent(pendingStream.events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "approval_timeout" },
      });
      expect(yield* takeCommand(harness.commands)).toMatchObject({
        type: "cancelRequest",
        sessionId: pending.sessionId,
        reason: "approval_timeout",
      });
      expect(yield* Fiber.join(pendingStream.fiber)).toBeUndefined();

      const next = yield* service.request(viewer, { projectId });
      yield* takeCommand(harness.commands);
      const nextStream = yield* collectStream(
        yield* service.subscribe(viewer, { sessionId: next.sessionId }),
      );
      expect(yield* takeEvent(nextStream.events)).toMatchObject({
        session: { state: "waiting_for_approval" },
      });
      yield* emitHost(harness.input, {
        type: "decision",
        sessionId: next.sessionId,
        approved: true,
        target: { id: "target-2", label: "Desktop Template" },
        geometry: { widthPx: 1280, heightPx: 800 },
      });
      expect(yield* takeEvent(nextStream.events)).toMatchObject({
        type: "state",
        session: { state: "connecting", epoch: 1 },
      });
      yield* TestClock.adjust(WINDOW_PREVIEW_VIEW_TIMEOUT_MS);
      expect(yield* takeEvent(nextStream.events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "view_timeout" },
      });
      expect(yield* takeCommand(harness.commands)).toMatchObject({
        type: "stop",
        sessionId: next.sessionId,
        reason: "view_timeout",
      });
      expect(yield* Fiber.join(nextStream.fiber)).toBeUndefined();
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("ends an active session when a different host instance reattaches", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      yield* emitHost(harness.input, hello());
      yield* takeCommand(harness.commands);

      const active = yield* service.request(viewer, { projectId });
      yield* takeCommand(harness.commands);
      const stream = yield* collectStream(
        yield* service.subscribe(viewer, { sessionId: active.sessionId }),
      );
      expect(yield* takeEvent(stream.events)).toMatchObject({
        session: { state: "waiting_for_approval" },
      });

      yield* emitHost(
        harness.input,
        hello({ hostInstanceId: WindowPreviewHostInstanceId.make("host-instance-2") }),
      );
      expect(yield* takeCommand(harness.commands)).toEqual({ type: "welcome", version: 1 });
      expect(yield* takeEvent(stream.events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "host_unavailable" },
      });
      expect(yield* Fiber.join(stream.fiber)).toBeUndefined();
      expect(yield* service.capabilities({ projectId })).toMatchObject({ available: true });
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("does not revive an ended session from a late host decision", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      yield* emitHost(harness.input, hello());
      yield* takeCommand(harness.commands);

      const pending = yield* service.request(viewer, { projectId });
      yield* takeCommand(harness.commands);
      yield* service.stop(viewer, { sessionId: pending.sessionId });
      yield* takeCommand(harness.commands);

      yield* emitHost(harness.input, {
        type: "decision",
        sessionId: pending.sessionId,
        approved: true,
        target: { id: "late-target", label: "Late" },
        geometry: { widthPx: 1280, heightPx: 800 },
      });
      const stream = yield* collectStream(
        yield* service.subscribe(viewer, { sessionId: pending.sessionId }),
      );
      expect(yield* takeEvent(stream.events)).toMatchObject({
        type: "state",
        session: { state: "ended", reason: "viewer_stopped" },
      });
      expect(yield* Fiber.join(stream.fiber)).toBeUndefined();
      // No second state change means the approval never reached the session.
      const events = yield* Stream.runCollect(
        yield* service.subscribe(viewer, { sessionId: pending.sessionId }),
      );
      expect(Array.from(events)).toHaveLength(1);
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect(
  "starts once on a confirmed missing surface, retries discovery and releases only the managed terminal",
  () =>
    Effect.gen(function* () {
      const lifecycle = yield* Queue.unbounded<string>();
      let scans = 0;
      const harness = yield* makeHarness(({ cwd }) =>
        Effect.acquireRelease(
          Queue.offer(lifecycle, cwd).pipe(
            Effect.as(Effect.sync(() => (++scans === 1 ? [] : ["http://localhost:4173/"]))),
          ),
          () => Queue.offer(lifecycle, "closed"),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* WindowPreviewService.WindowPreviewService;
        yield* emitHost(harness.input, hello());
        yield* takeCommand(harness.commands);
        for (const canLaunch of [false, true]) {
          const { sessionId } = yield* service.request(viewer, { projectId }, { canLaunch });
          const request = yield* takeCommand(harness.commands);
          const missing = {
            type: "ended",
            sessionId,
            reason: "no_preview_surface",
            missingProjectWindow: true,
          } as const;
          yield* emitHost(harness.input, missing);
          if (!canLaunch) {
            const events = yield* collectStream(yield* service.subscribe(viewer, { sessionId }));
            yield* Fiber.join(events.fiber);
            expect(yield* Queue.size(lifecycle)).toBe(0);
            continue;
          }
          expect(yield* Queue.take(lifecycle)).toBe("D:\\workspace\\desktop-template");
          yield* TestClock.adjust(2000);
          expect(yield* takeCommand(harness.commands)).toEqual(request);
          yield* emitHost(harness.input, missing);
          yield* TestClock.adjust(2000);
          expect(yield* takeCommand(harness.commands)).toMatchObject({
            sessionId,
            project: { previewUrls: ["http://localhost:4173/"] },
          });
          yield* service.stop(viewer, { sessionId });
          expect(yield* Queue.take(lifecycle)).toBe("closed");
        }
      }).pipe(Effect.provide(harness.layer));
    }),
);

it.effect("retains the target across ten path switches and rejects stale frames and leases", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      const { sessionId, events, fiber } = yield* startControlView(harness, service, {
        resumable: true,
      });
      for (let epoch = 1; epoch <= 10; epoch++) {
        expect(
          (yield* Effect.flip(service.requestControl(viewer, { sessionId, epoch }))).reason,
        ).toBe("control_not_allowed");
        const frame = {
          sessionId,
          epoch,
          seq: 0,
          signal: { type: "frame", geometryVersion: 1 },
        } as const;
        yield* service.signal(viewer, frame);
        expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "viewerStatus", epoch });
        if (epoch === 1) {
          yield* grantControl(
            harness,
            service,
            sessionId,
            WindowPreviewControlLeaseId.make("lease-before-switch"),
          );
          yield* takeEvent(events);
        }
        const restart = {
          sessionId,
          epoch,
          seq: 1,
          signal: { type: "restart", policy: "direct" },
        } as const;
        yield* service.signal(viewer, restart);
        yield* service.signal(viewer, restart);
        expect(yield* takeCommand(harness.commands)).toMatchObject({
          type: "resetMedia",
          sessionId,
          epoch: epoch + 1,
        });
        expect(yield* takeEvent(events)).toMatchObject({
          session: { sessionId, epoch: epoch + 1, state: "connecting" },
        });
        expect((yield* Effect.flip(service.signal(viewer, frame))).reason).toBe("stale_epoch");
        yield* emitHost(harness.input, {
          type: "state",
          sessionId,
          epoch: epoch + 1,
          state: "viewing",
          geometry: { widthPx: 1000, heightPx: 600 },
        });
        expect(yield* takeEvent(events)).toMatchObject({
          session: { state: "viewing", geometry: { version: 1 } },
        });
      }
      yield* service.disconnectViewer(viewer);
      expect(yield* takeEvent(events)).toMatchObject({ session: { disconnected: true } });
      yield* TestClock.adjust("21 seconds");
      expect(yield* takeEvent(events)).toMatchObject({
        session: { state: "ended", reason: "viewer_disconnected" },
      });
      yield* Fiber.interrupt(fiber);
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect(
  "keeps the last viewing frame through connection recovery and clears it on frame ack",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const service = yield* WindowPreviewService.WindowPreviewService;
        const { sessionId, events, fiber } = yield* startControlView(harness, service, {
          resumable: true,
        });
        expect(
          yield* service.signal(viewer, {
            sessionId,
            epoch: 1,
            seq: 0,
            signal: { type: "frame", geometryVersion: 1 },
          }),
        ).toEqual({ accepted: true });
        expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "viewerStatus" });

        expect(
          yield* service.signal(viewer, {
            sessionId,
            epoch: 1,
            seq: 1,
            signal: { type: "recovering" },
          }),
        ).toEqual({ accepted: true });
        const recovering = yield* takeEvent(events);
        expect(recovering).toMatchObject({
          type: "state",
          session: { state: "viewing", disconnected: true },
        });
        if (recovering.type === "state") {
          expect(recovering.session.recoveryDeadline).toBeGreaterThan(0);
        }
        // A late frame ack from the old path is rejected while control is gated off, and input
        // cannot reach the host until the viewer proves a new healthy frame.
        expect(
          (yield* Effect.flip(service.requestControl(viewer, { sessionId, epoch: 1 }))).reason,
        ).toBe("control_not_allowed");

        expect(
          yield* service.signal(viewer, {
            sessionId,
            epoch: 1,
            seq: 2,
            signal: { type: "frame", geometryVersion: 1 },
          }),
        ).toEqual({ accepted: true });
        // An acknowledgement already in flight from the interrupted stream is ignored while
        // the recovery budget is fresh, so it cannot cancel recovery before the epoch advances.
        expect(
          (yield* Effect.flip(service.requestControl(viewer, { sessionId, epoch: 1 }))).reason,
        ).toBe("control_not_allowed");
        yield* TestClock.adjust("650 millis");
        expect(
          yield* service.signal(viewer, {
            sessionId,
            epoch: 1,
            seq: 3,
            signal: { type: "frame", geometryVersion: 1 },
          }),
        ).toEqual({ accepted: true });
        const recovered = yield* takeEvent(events);
        expect(recovered).toMatchObject({
          type: "state",
          session: { state: "viewing" },
        });
        if (recovered.type === "state") {
          expect(recovered.session.disconnected).toBeUndefined();
          expect(recovered.session.recoveryDeadline).toBeUndefined();
        }
        yield* Fiber.interrupt(fiber);
      }).pipe(Effect.provide(harness.layer));
    }),
);

it.effect(
  "pauses media only for a host pause and renegotiates a disconnected viewer in place",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const service = yield* WindowPreviewService.WindowPreviewService;
        const { sessionId, events, fiber } = yield* startControlView(harness, service, {
          resumable: true,
        });
        yield* service.disconnectViewer(viewer);
        const disconnected = yield* takeEvent(events);
        expect(disconnected).toMatchObject({
          type: "state",
          session: { state: "viewing", disconnected: true },
        });
        if (disconnected.type === "state") {
          expect(disconnected.session.recoveryDeadline).toBeGreaterThan(0);
        }
        // No releaseControl command is needed when no lease existed, and the host page must not
        // be told to suspend capture just because signaling dropped.
        expect(
          yield* service.signal(viewer, {
            sessionId,
            epoch: 1,
            seq: 0,
            signal: { type: "restart" },
          }),
        ).toEqual({ accepted: true });
        expect(yield* takeCommand(harness.commands)).toMatchObject({
          type: "resetMedia",
          epoch: 2,
        });
        expect(yield* takeEvent(events)).toMatchObject({
          type: "state",
          session: { state: "connecting", epoch: 2 },
        });
        yield* emitHost(harness.input, {
          type: "state",
          sessionId,
          epoch: 2,
          state: "viewing",
          geometry: { widthPx: 1000, heightPx: 600 },
        });
        expect(yield* takeEvent(events)).toMatchObject({
          type: "state",
          session: { state: "viewing", epoch: 2 },
        });
        expect(
          yield* service.signal(viewer, {
            sessionId,
            epoch: 2,
            seq: 0,
            signal: { type: "frame", geometryVersion: 1 },
          }),
        ).toEqual({ accepted: true });
        expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "viewerStatus" });
        yield* Fiber.interrupt(fiber);
      }).pipe(Effect.provide(harness.layer));
    }),
);

it.effect("ends a revoked viewer without a recovery grace period", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      const { sessionId, events, fiber } = yield* startControlView(harness, service, {
        resumable: true,
      });
      yield* service.revokeViewer(viewer);
      expect(yield* takeEvent(events)).toMatchObject({
        type: "state",
        session: { sessionId, state: "ended", reason: "viewer_stopped" },
      });
      expect(yield* takeCommand(harness.commands)).toEqual({
        type: "stop",
        sessionId,
        reason: "viewer_stopped",
      });
      // A late disconnect finalizer must not resurrect a recovery period for the ended session.
      yield* service.disconnectViewer(viewer);
      yield* TestClock.adjust("21 seconds");
      yield* Fiber.interrupt(fiber);
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("keeps viewing through a denied renewal and blocks control after host revocation", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness();
    yield* Effect.gen(function* () {
      const service = yield* WindowPreviewService.WindowPreviewService;
      const { sessionId, events, fiber } = yield* startControlView(harness, service, {
        resumable: true,
      });
      yield* TestClock.adjust(WINDOW_PREVIEW_VIEW_TIMEOUT_MS - 59000);
      yield* service.signal(viewer, { sessionId, epoch: 1, seq: 0, signal: { type: "renewView" } });
      expect(yield* takeCommand(harness.commands)).toMatchObject({ type: "renewView" });
      expect(yield* takeEvent(events)).toMatchObject({ session: { renewal: "pending" } });
      yield* emitHost(harness.input, { type: "renewal", sessionId, epoch: 1, approved: false });
      expect(yield* takeEvent(events)).toMatchObject({
        session: { state: "viewing", renewal: "denied" },
      });
      yield* emitHost(harness.input, { type: "revokeControl", sessionId, epoch: 1 });
      expect(yield* takeEvent(events)).toMatchObject({
        session: { state: "viewing", controlAllowed: false },
      });
      yield* service.signal(viewer, {
        sessionId,
        epoch: 1,
        seq: 1,
        signal: { type: "frame", geometryVersion: 1 },
      });
      expect(
        (yield* Effect.flip(service.requestControl(viewer, { sessionId, epoch: 1 }))).reason,
      ).toBe("control_not_allowed");
      yield* TestClock.adjust(60000);
      expect(yield* takeEvent(events)).toMatchObject({ session: { state: "ended" } });
      yield* Fiber.interrupt(fiber);
    }).pipe(Effect.provide(harness.layer));
  }),
);
