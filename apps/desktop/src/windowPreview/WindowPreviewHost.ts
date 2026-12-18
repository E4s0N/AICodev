import {
  WINDOW_PREVIEW_MAX_ICE_BYTES,
  WINDOW_PREVIEW_MAX_SDP_BYTES,
  WINDOW_PREVIEW_PROTOCOL_VERSION,
  WindowPreviewHostCommand,
  WindowPreviewHostEvent,
  WindowPreviewHostInstanceId,
  type WindowPreviewHostSignalRejectReason,
  type WindowPreviewMode,
  type WindowPreviewSessionId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import {
  windowPreviewPageStrings,
  windowPreviewRequestTitle,
  windowPreviewSharingTitle,
} from "./WindowPreviewCopy.ts";
import { makeElectronWindowPreviewHostPort } from "./WindowPreviewHostElectron.ts";
import type {
  WindowPreviewCaptureAuthorization,
  WindowPreviewHostPort,
  WindowPreviewSource,
  WindowPreviewWindowPort,
} from "./WindowPreviewHostPort.ts";
import {
  WINDOW_PREVIEW_IPC,
  type WindowPreviewCaptureReady,
  type WindowPreviewCaptureSize,
  type WindowPreviewHostStateInput,
  type WindowPreviewInit,
  type WindowPreviewOffer,
  type WindowPreviewPageStrings,
  type WindowPreviewViewerIce,
  type WindowPreviewWindowCandidate,
} from "./WindowPreviewIpc.ts";
import { buildWindowPreviewPageHtml } from "./WindowPreviewPage.ts";

/** Desktop owner of local window approval, capture and host-channel events. */
export class WindowPreviewHost extends Context.Service<
  WindowPreviewHost,
  {
    readonly events: Stream.Stream<Uint8Array>;
    readonly handleCommandLine: (line: string) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/windowPreview/WindowPreviewHost") {}

const MAX_CANDIDATES = 40;
const LIVENESS_INTERVAL = Duration.seconds(2);
const MAX_GEOMETRY_PX = 16_384;
const MAX_LABEL_LENGTH = 120;
const CAPTURE_SESSION_PARTITION = "window-preview-host";

const encodeEvent = Schema.encodeSync(Schema.fromJsonString(WindowPreviewHostEvent));
const decodeCommand = Schema.decodeUnknownOption(Schema.fromJsonString(WindowPreviewHostCommand));
const lineEncoder = new TextEncoder();
const byteLength = (value: string) => lineEncoder.encode(value).byteLength;

const REJECT_REASONS: ReadonlyArray<WindowPreviewHostSignalRejectReason> = [
  "invalid_offer",
  "unsupported_codec",
  "internal_error",
];
const STATE_REASONS: ReadonlyArray<NonNullable<WindowPreviewHostStateInput["reason"]>> = [
  "window_hidden",
  "window_closed",
  "paused_by_host",
];
const hasLiteral = <T extends string>(values: ReadonlyArray<T>, value: unknown): value is T =>
  typeof value === "string" && (values as ReadonlyArray<string>).includes(value);

export const friendlyWindowLabel = (title: string, fallback: string): string => {
  const trimmed = title.replace(/\s+/g, " ").trim();
  const parts = trimmed.split(/\s+[-–—]\s+/).filter((part) => part.length > 0);
  const candidate = (parts.length > 1 ? parts[parts.length - 1] : trimmed) ?? "";
  const cleaned = candidate.slice(0, MAX_LABEL_LENGTH).trim();
  if (cleaned.length > 0) return cleaned;
  const fallbackLabel = fallback.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH).trim();
  return fallbackLabel.length > 0 ? fallbackLabel : "Window";
};

type HostSessionPhase = "approval" | "capturing";

interface CandidateBinding {
  readonly token: string;
  readonly sourceId: string;
  readonly title: string;
  readonly label: string;
  readonly thumbnailDataUrl?: string;
  readonly iconDataUrl?: string;
}

interface CaptureState {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly epoch: number;
  geometry: WindowPreviewCaptureSize;
  signalSeq: number;
  liveness: Fiber.Fiber<void> | null;
}

interface HostSession {
  readonly sessionId: WindowPreviewSessionId;
  readonly projectTitle: string;
  readonly threadTitle: string | undefined;
  readonly mode: WindowPreviewMode;
  readonly viewerLabel: string;
  readonly candidates: Map<string, CandidateBinding>;
  phase: HostSessionPhase;
  window: WindowPreviewWindowPort | null;
  selectedToken: string | undefined;
  capturePending: boolean;
  captureGranted: boolean;
  grantedSource: WindowPreviewCaptureAuthorization | null;
  capture: CaptureState | null;
  closingByHost: boolean;
}

interface FinishOptions {
  readonly event?: WindowPreviewHostEvent;
  readonly closeWindow: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const readNonNegativeInt = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

const readPositiveInt = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

const readCaptureSize = (value: unknown): WindowPreviewCaptureSize | undefined => {
  if (!isRecord(value)) return undefined;
  const widthPx = readPositiveInt(value["widthPx"]);
  const heightPx = readPositiveInt(value["heightPx"]);
  if (
    widthPx === undefined ||
    heightPx === undefined ||
    widthPx > MAX_GEOMETRY_PX ||
    heightPx > MAX_GEOMETRY_PX
  ) {
    return undefined;
  }
  return { widthPx, heightPx };
};

const readStateInput = (value: unknown): WindowPreviewHostStateInput | undefined => {
  if (!isRecord(value)) return undefined;
  const epoch = readNonNegativeInt(value["epoch"]);
  const state = value["state"];
  if (epoch === undefined || (state !== "viewing" && state !== "paused")) return undefined;
  const rawReason = value["reason"];
  const reason =
    rawReason === undefined ? undefined : hasLiteral(STATE_REASONS, rawReason) ? rawReason : null;
  if (reason === null) return undefined;
  const rawGeometry = value["geometry"];
  const geometry = rawGeometry === undefined ? undefined : readCaptureSize(rawGeometry);
  if (rawGeometry !== undefined && geometry === undefined) return undefined;
  return {
    epoch,
    state,
    ...(reason === undefined ? {} : { reason }),
    ...(geometry === undefined ? {} : { geometry }),
  };
};

const toPublicCandidate = (binding: CandidateBinding): WindowPreviewWindowCandidate => ({
  token: binding.token,
  title: binding.title,
  ...(binding.thumbnailDataUrl === undefined ? {} : { thumbnailDataUrl: binding.thumbnailDataUrl }),
  ...(binding.iconDataUrl === undefined ? {} : { iconDataUrl: binding.iconDataUrl }),
});

export interface WindowPreviewHostOptions {
  readonly preloadPath: string;
  readonly pageHtml: () => string;
}

export const makeWithPort = Effect.fn("WindowPreviewHost.makeWithPort")(function* (
  port: WindowPreviewHostPort,
  options: WindowPreviewHostOptions,
) {
  const platform = yield* HostProcess.Platform;
  const secureRandom = yield* SecureRandom.SecureRandom;
  const context = yield* Effect.context<never>();
  const runFork = Effect.runForkWith(context);
  const runPromise = Effect.runPromiseWith(context);
  const mutex = yield* Semaphore.make(1);
  const outbox = yield* PubSub.unbounded<WindowPreviewHostEvent>();
  const hostInstanceId = WindowPreviewHostInstanceId.make(yield* secureRandom.uuidV4());
  let active: HostSession | null = null;
  let protocolRejected = false;

  const emit = (event: WindowPreviewHostEvent): Effect.Effect<void> =>
    PubSub.publish(outbox, event).pipe(Effect.asVoid);

  const runSafe = (effect: Effect.Effect<void>): void => {
    runFork(
      effect.pipe(
        Effect.catchCause(() => Effect.logWarning("Window preview host operation failed.")),
      ),
    );
  };

  const helloEvent = (): WindowPreviewHostEvent => ({
    type: "hello",
    version: WINDOW_PREVIEW_PROTOCOL_VERSION,
    hostInstanceId,
    platform,
    modes: ["view"],
  });

  const listSources = (
    thumbnails: boolean,
  ): Effect.Effect<ReadonlyArray<WindowPreviewSource> | null> =>
    Effect.promise(() => port.listSources({ thumbnails }));

  const buildCandidates = Effect.fn("WindowPreviewHost.buildCandidates")(function* (
    session: HostSession,
  ) {
    const sources = yield* listSources(true);
    if (sources === null) return [];
    const ownIds = port.ownMediaSourceIds();
    session.candidates.clear();
    session.selectedToken = undefined;
    const candidates: Array<WindowPreviewWindowCandidate> = [];
    for (const source of sources) {
      if (
        !source.id.startsWith("window:") ||
        ownIds.has(source.id) ||
        source.name.trim().length === 0
      ) {
        continue;
      }
      const token = yield* secureRandom.uuidV4();
      const binding: CandidateBinding = {
        token,
        sourceId: source.id,
        title: source.name,
        label: friendlyWindowLabel(source.name, session.projectTitle),
        ...(source.thumbnailDataUrl === undefined
          ? {}
          : { thumbnailDataUrl: source.thumbnailDataUrl }),
        ...(source.iconDataUrl === undefined ? {} : { iconDataUrl: source.iconDataUrl }),
      };
      session.candidates.set(token, binding);
      candidates.push(toPublicCandidate(binding));
      if (candidates.length >= MAX_CANDIDATES) break;
    }
    return candidates;
  });

  const currentCandidates = (session: HostSession): ReadonlyArray<WindowPreviewWindowCandidate> =>
    [...session.candidates.values()].map(toPublicCandidate);

  const pageStrings = (): WindowPreviewPageStrings => windowPreviewPageStrings();

  const captureStateFor = (session: HostSession): CaptureState | null =>
    active === session ? session.capture : null;

  const finishSessionLocked = Effect.fn("WindowPreviewHost.finishSession")(function* (
    session: HostSession,
    finishOptions: FinishOptions,
  ) {
    if (active !== session) return;
    active = null;
    session.closingByHost = true;
    const capture = session.capture;
    if (capture?.liveness !== null && capture?.liveness !== undefined) {
      yield* Fiber.interrupt(capture.liveness).pipe(Effect.ignore);
    }
    session.capture = null;
    session.grantedSource = null;
    session.candidates.clear();
    if (finishOptions.event !== undefined) yield* emit(finishOptions.event);
    const window = session.window;
    session.window = null;
    if (finishOptions.closeWindow && window !== null) window.destroy();
  });

  const finishSession = (session: HostSession, finishOptions: FinishOptions): Effect.Effect<void> =>
    mutex.withPermits(1)(finishSessionLocked(session, finishOptions));

  const finishWithProtocolErrorLocked = (session: HostSession): Effect.Effect<void> =>
    finishSessionLocked(session, {
      event: { type: "ended", sessionId: session.sessionId, reason: "protocol_error" },
      closeWindow: true,
    });

  const keepBackendLossCleanup = (): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        const session = active;
        if (session === null) return;
        active = null;
        session.closingByHost = true;
        const capture = session.capture;
        if (capture?.liveness !== null && capture?.liveness !== undefined) {
          yield* Fiber.interrupt(capture.liveness).pipe(Effect.ignore);
        }
        session.capture = null;
        session.grantedSource = null;
        session.candidates.clear();
        const window = session.window;
        session.window = null;
        if (window !== null) window.destroy();
      }),
    );

  const handleWindowClosed = (session: HostSession): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session) return;
        active = null;
        session.closingByHost = true;
        const capture = session.capture;
        if (capture?.liveness !== null && capture?.liveness !== undefined) {
          yield* Fiber.interrupt(capture.liveness).pipe(Effect.ignore);
        }
        session.window = null;
        session.capture = null;
        session.grantedSource = null;
        session.candidates.clear();
        yield* emit(
          capture !== null
            ? { type: "ended", sessionId: session.sessionId, reason: "host_stopped" }
            : { type: "decision", sessionId: session.sessionId, approved: false },
        );
      }),
    );

  const startLiveness = (session: HostSession): Fiber.Fiber<void> =>
    runFork(
      Effect.gen(function* () {
        while (true) {
          yield* Effect.sleep(LIVENESS_INTERVAL);
          const currentCapture = yield* mutex.withPermits(1)(
            Effect.sync(() => captureStateFor(session)),
          );
          if (currentCapture === null) return;
          const sources = yield* listSources(false);
          if (sources === null) continue;
          if (sources.some((source) => source.id === currentCapture.sourceId)) continue;
          // A window that disappears from the enumerator is gone; clear the page and end the
          // session instead of leaving the viewer on a stale last frame.
          if (session.capture !== null) session.capture.liveness = null;
          yield* finishSession(session, {
            event: { type: "ended", sessionId: session.sessionId, reason: "window_closed" },
            closeWindow: true,
          }).pipe(Effect.ignoreCause);
          return;
        }
      }),
    );

  const authorizeCapture = (
    session: HostSession,
    window: WindowPreviewWindowPort,
  ): Effect.Effect<WindowPreviewCaptureAuthorization | null> =>
    mutex
      .withPermits(1)(
        Effect.gen(function* () {
          if (
            active !== session ||
            session.window !== window ||
            session.phase !== "approval" ||
            session.capturePending ||
            session.captureGranted ||
            session.selectedToken === undefined
          ) {
            return null;
          }
          const binding = session.candidates.get(session.selectedToken);
          if (binding === undefined) return null;
          session.capturePending = true;
          const sources = yield* listSources(false);
          if (sources === null) {
            session.capturePending = false;
            return null;
          }
          if (
            active !== session ||
            session.window !== window ||
            session.phase !== "approval" ||
            session.captureGranted ||
            session.selectedToken !== binding.token
          ) {
            session.capturePending = false;
            return null;
          }
          const source = sources.find(
            (candidate) =>
              candidate.id === binding.sourceId &&
              candidate.name === binding.title &&
              candidate.id.startsWith("window:"),
          );
          if (source === undefined) {
            session.capturePending = false;
            return null;
          }
          session.capturePending = false;
          session.captureGranted = true;
          session.grantedSource = { sourceId: source.id, sourceName: source.name };
          return session.grantedSource;
        }),
      )
      .pipe(
        Effect.catchCause(() =>
          Effect.sync(() => {
            if (active === session) session.capturePending = false;
            return null;
          }),
        ),
      );

  const handleReady = (
    session: HostSession,
    window: WindowPreviewWindowPort,
  ): Effect.Effect<WindowPreviewInit> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window) {
          return yield* Effect.die("The window preview request is no longer active.");
        }
        const strings = pageStrings();
        const candidates =
          session.capture !== null ||
          session.capturePending ||
          session.captureGranted ||
          session.candidates.size > 0
            ? currentCandidates(session)
            : yield* buildCandidates(session);
        const projectTitle =
          session.projectTitle.trim().length > 0 ? session.projectTitle : strings.unknownProject;
        return {
          request: {
            sessionId: session.sessionId,
            projectTitle,
            ...(session.threadTitle === undefined || session.threadTitle.trim().length === 0
              ? {}
              : { threadTitle: session.threadTitle }),
            viewerLabel: session.viewerLabel,
            mode: session.mode,
          },
          candidates,
          strings,
        } satisfies WindowPreviewInit;
      }),
    );

  const handleListWindows = (
    session: HostSession,
    window: WindowPreviewWindowPort,
  ): Effect.Effect<ReadonlyArray<WindowPreviewWindowCandidate>> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window) return [];
        if (session.capture !== null || session.capturePending) {
          return currentCandidates(session);
        }
        // A failed getDisplayMedia leaves the grant unused; refreshing reopens selection.
        if (session.captureGranted) {
          session.captureGranted = false;
          session.grantedSource = null;
        }
        return yield* buildCandidates(session);
      }),
    );

  const handleSelect = (
    session: HostSession,
    window: WindowPreviewWindowPort,
    raw: unknown,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.sync(() => {
        if (
          active !== session ||
          session.window !== window ||
          session.capture !== null ||
          session.capturePending ||
          session.captureGranted ||
          typeof raw !== "string"
        ) {
          return;
        }
        session.selectedToken = session.candidates.has(raw) ? raw : undefined;
      }),
    );

  const handleCaptureReady = (
    session: HostSession,
    window: WindowPreviewWindowPort,
    raw: unknown,
  ): Effect.Effect<WindowPreviewCaptureReady> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window || session.capture !== null) {
          return yield* Effect.die("The window preview is not waiting for capture.");
        }
        if (!session.captureGranted || session.grantedSource === null) {
          return yield* Effect.die("No capture source was approved for this window.");
        }
        const size = readCaptureSize(raw);
        if (size === undefined || session.phase !== "approval") {
          return yield* Effect.die("The captured window reported an invalid size.");
        }
        const label = friendlyWindowLabel(session.grantedSource.sourceName, session.projectTitle);
        const capture: CaptureState = {
          sourceId: session.grantedSource.sourceId,
          sourceName: session.grantedSource.sourceName,
          epoch: WINDOW_PREVIEW_PROTOCOL_VERSION,
          geometry: size,
          signalSeq: -1,
          liveness: null,
        };
        session.phase = "capturing";
        session.capture = capture;
        capture.liveness = startLiveness(session);
        yield* emit({
          type: "decision",
          sessionId: session.sessionId,
          approved: true,
          target: { id: yield* secureRandom.uuidV4(), label },
          geometry: size,
        });
        window.showSharing(windowPreviewSharingTitle(label));
        return { epoch: capture.epoch, label } satisfies WindowPreviewCaptureReady;
      }),
    );

  const handleAnswer = (
    session: HostSession,
    window: WindowPreviewWindowPort,
    raw: unknown,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window || session.capture === null) return;
        if (!isRecord(raw)) return yield* finishWithProtocolErrorLocked(session);
        const epoch = readNonNegativeInt(raw["epoch"]);
        const sdp = typeof raw["sdp"] === "string" ? raw["sdp"] : undefined;
        if (
          epoch === undefined ||
          epoch !== session.capture.epoch ||
          sdp === undefined ||
          sdp.trim().length === 0 ||
          byteLength(sdp) > WINDOW_PREVIEW_MAX_SDP_BYTES
        ) {
          return yield* finishWithProtocolErrorLocked(session);
        }
        session.capture.signalSeq += 1;
        yield* emit({
          type: "signal",
          sessionId: session.sessionId,
          epoch,
          seq: session.capture.signalSeq,
          signal: { type: "answer", sdp },
        });
      }),
    );

  const handleIce = (
    session: HostSession,
    window: WindowPreviewWindowPort,
    raw: unknown,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window || session.capture === null) return;
        if (!isRecord(raw)) return;
        const epoch = readNonNegativeInt(raw["epoch"]);
        const candidate = typeof raw["candidate"] === "string" ? raw["candidate"] : undefined;
        if (
          epoch === undefined ||
          epoch !== session.capture.epoch ||
          candidate === undefined ||
          candidate.trim().length === 0 ||
          byteLength(candidate) > WINDOW_PREVIEW_MAX_ICE_BYTES
        ) {
          return;
        }
        session.capture.signalSeq += 1;
        yield* emit({
          type: "signal",
          sessionId: session.sessionId,
          epoch,
          seq: session.capture.signalSeq,
          signal: { type: "ice", candidate },
        });
      }),
    );

  const handleReject = (
    session: HostSession,
    window: WindowPreviewWindowPort,
    raw: unknown,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window || session.capture === null) return;
        if (!isRecord(raw)) return;
        const epoch = readNonNegativeInt(raw["epoch"]);
        const reason = raw["reason"];
        if (
          epoch === undefined ||
          epoch !== session.capture.epoch ||
          !hasLiteral(REJECT_REASONS, reason)
        ) {
          return;
        }
        session.capture.signalSeq += 1;
        yield* emit({
          type: "signal",
          sessionId: session.sessionId,
          epoch,
          seq: session.capture.signalSeq,
          signal: { type: "reject", reason },
        });
      }),
    );

  const handleState = (
    session: HostSession,
    window: WindowPreviewWindowPort,
    raw: unknown,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window || session.capture === null) return;
        const input = readStateInput(raw);
        if (input === undefined || input.epoch !== session.capture.epoch) return;
        if (input.geometry !== undefined) session.capture.geometry = input.geometry;
        yield* emit({
          type: "state",
          sessionId: session.sessionId,
          epoch: input.epoch,
          state: input.state,
          ...(input.reason === undefined ? {} : { reason: input.reason }),
          geometry: session.capture.geometry,
        });
      }),
    );

  const handleStop = (session: HostSession, window: WindowPreviewWindowPort): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window) return;
        if (session.capture !== null) {
          return yield* finishSessionLocked(session, {
            event: { type: "ended", sessionId: session.sessionId, reason: "host_stopped" },
            closeWindow: true,
          });
        }
        return yield* finishSessionLocked(session, {
          event: { type: "decision", sessionId: session.sessionId, approved: false },
          closeWindow: true,
        });
      }),
    );

  const handleCaptureEnded = (
    session: HostSession,
    window: WindowPreviewWindowPort,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window) return;
        if (session.capture !== null) {
          return yield* finishSessionLocked(session, {
            event: { type: "ended", sessionId: session.sessionId, reason: "window_closed" },
            closeWindow: true,
          });
        }
        return yield* finishSessionLocked(session, {
          event: { type: "decision", sessionId: session.sessionId, approved: false },
          closeWindow: true,
        });
      }),
    );

  const handleDeny = (session: HostSession, window: WindowPreviewWindowPort): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window) return;
        if (session.capture !== null) {
          return yield* finishSessionLocked(session, {
            event: { type: "ended", sessionId: session.sessionId, reason: "host_stopped" },
            closeWindow: true,
          });
        }
        return yield* finishSessionLocked(session, {
          event: { type: "decision", sessionId: session.sessionId, approved: false },
          closeWindow: true,
        });
      }),
    );

  const registerIpc = (session: HostSession, window: WindowPreviewWindowPort): void => {
    const invoke = (channel: string, handler: (raw: unknown) => Promise<unknown>) => {
      window.ipc.handle(channel, handler);
    };
    const listen = (channel: string, handler: (raw: unknown) => void) => {
      window.ipc.on(channel, handler);
    };

    invoke(WINDOW_PREVIEW_IPC.ready, () => runPromise(handleReady(session, window)));
    invoke(WINDOW_PREVIEW_IPC.listWindows, () => runPromise(handleListWindows(session, window)));
    invoke(WINDOW_PREVIEW_IPC.captureReady, (raw) =>
      runPromise(handleCaptureReady(session, window, raw)),
    );
    listen(WINDOW_PREVIEW_IPC.select, (raw) => {
      runSafe(handleSelect(session, window, raw));
    });
    listen(WINDOW_PREVIEW_IPC.deny, () => {
      runSafe(handleDeny(session, window));
    });
    listen(WINDOW_PREVIEW_IPC.answer, (raw) => {
      runSafe(handleAnswer(session, window, raw));
    });
    listen(WINDOW_PREVIEW_IPC.ice, (raw) => {
      runSafe(handleIce(session, window, raw));
    });
    listen(WINDOW_PREVIEW_IPC.reject, (raw) => {
      runSafe(handleReject(session, window, raw));
    });
    listen(WINDOW_PREVIEW_IPC.state, (raw) => {
      runSafe(handleState(session, window, raw));
    });
    listen(WINDOW_PREVIEW_IPC.stop, () => {
      runSafe(handleStop(session, window));
    });
    listen(WINDOW_PREVIEW_IPC.captureEnded, () => {
      runSafe(handleCaptureEnded(session, window));
    });
  };

  const openApprovalWindow = (session: HostSession): void => {
    let window: WindowPreviewWindowPort | undefined;
    window = port.openWindow({
      title: windowPreviewRequestTitle(),
      preloadPath: options.preloadPath,
      partition: CAPTURE_SESSION_PARTITION,
      authorizeCapture: () =>
        window === undefined
          ? Promise.resolve(null)
          : runPromise(authorizeCapture(session, window)),
    });
    session.window = window;
    window.onRenderGone(() => {
      runSafe(handleWindowClosed(session));
    });
    window.onClosed(() => {
      runSafe(handleWindowClosed(session));
    });
    registerIpc(session, window);
    void window.loadHtml(options.pageHtml()).catch((error) => {
      runSafe(
        Effect.logWarning("Window preview page failed to load.", error).pipe(
          Effect.andThen(
            finishSession(session, {
              event: { type: "ended", sessionId: session.sessionId, reason: "host_stopped" },
              closeWindow: true,
            }),
          ),
        ),
      );
    });
  };

  const startRequest = (
    command: Extract<WindowPreviewHostCommand, { readonly type: "request" }>,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (protocolRejected) return;
        if (active !== null) {
          if (active.sessionId !== command.sessionId) {
            yield* emit({
              type: "decision",
              sessionId: command.sessionId,
              approved: false,
            });
          }
          return;
        }
        const strings = pageStrings();
        const viewerLabel = command.viewer.label?.trim().slice(0, MAX_LABEL_LENGTH) ?? "";
        const session: HostSession = {
          sessionId: command.sessionId,
          projectTitle: command.project.title,
          threadTitle: command.thread?.title,
          mode: "view",
          viewerLabel: viewerLabel.length > 0 ? viewerLabel : strings.viewerFallback,
          candidates: new Map(),
          phase: "approval",
          window: null,
          selectedToken: undefined,
          capturePending: false,
          captureGranted: false,
          grantedSource: null,
          capture: null,
          closingByHost: false,
        };
        active = session;
        yield* Effect.sync(() => openApprovalWindow(session)).pipe(
          Effect.catchCause(() =>
            finishSessionLocked(session, {
              event: { type: "ended", sessionId: session.sessionId, reason: "host_stopped" },
              closeWindow: true,
            }).pipe(Effect.ignoreCause),
          ),
        );
      }),
    );

  const closeForServerStop = (sessionId: WindowPreviewSessionId): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active === null || active.sessionId !== sessionId) return;
        return yield* finishSessionLocked(active, { closeWindow: true });
      }),
    );

  const forwardSignal = (
    sessionId: WindowPreviewSessionId,
    signal: Extract<WindowPreviewHostCommand, { readonly type: "signal" }>,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.sync(() => {
        const session = active;
        if (session === null || session.window === null || session.sessionId !== sessionId) return;
        if (session.capture === null || session.capture.epoch !== signal.epoch) return;
        if (signal.signal.type === "offer") {
          const offer: WindowPreviewOffer = {
            epoch: signal.epoch,
            seq: signal.seq,
            sdp: signal.signal.sdp,
          };
          session.window.send(WINDOW_PREVIEW_IPC.offer, offer);
        } else {
          const ice: WindowPreviewViewerIce = {
            epoch: signal.epoch,
            seq: signal.seq,
            candidate: signal.signal.candidate,
          };
          session.window.send(WINDOW_PREVIEW_IPC.viewerIce, ice);
        }
      }),
    );

  const handleCommand = Effect.fn("WindowPreviewHost.handleCommand")(function* (
    command: WindowPreviewHostCommand,
  ) {
    switch (command.type) {
      case "welcome":
        return;
      case "unsupported":
        protocolRejected = true;
        if (active !== null) yield* closeForServerStop(active.sessionId);
        return;
      case "request":
        yield* startRequest(command);
        return;
      case "cancelRequest":
      case "stop":
        yield* closeForServerStop(command.sessionId);
        return;
      case "signal":
        yield* forwardSignal(command.sessionId, command);
        return;
    }
  });

  const events = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(outbox);
      protocolRejected = false;
      return Stream.concat(Stream.make(helloEvent()), Stream.fromSubscription(subscription));
    }),
  ).pipe(
    Stream.map((event) => lineEncoder.encode(`${encodeEvent(event)}\n`)),
    Stream.ensuring(keepBackendLossCleanup().pipe(Effect.ignore)),
  );

  const handleCommandLine = (line: string): Effect.Effect<void> =>
    Effect.suspend(() => {
      const decoded = decodeCommand(line);
      if (Option.isNone(decoded)) {
        return Effect.logWarning("Window preview host ignored an invalid command.");
      }
      return handleCommand(decoded.value).pipe(
        Effect.catchCause(() => Effect.logWarning("Window preview host command failed.")),
      );
    });

  return WindowPreviewHost.of({ events, handleCommandLine });
});

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  return yield* makeWithPort(makeElectronWindowPreviewHostPort(), {
    preloadPath: environment.windowPreviewPreloadPath,
    pageHtml: buildWindowPreviewPageHtml,
  });
});

export const layer = Layer.effect(WindowPreviewHost, make);
