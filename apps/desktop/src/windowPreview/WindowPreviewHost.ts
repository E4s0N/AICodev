import {
  WINDOW_PREVIEW_CONTROL_LEASE_MS,
  WINDOW_PREVIEW_CONTROL_REQUEST_TIMEOUT_MS,
  WINDOW_PREVIEW_MAX_ICE_BYTES,
  WINDOW_PREVIEW_MAX_SDP_BYTES,
  WINDOW_PREVIEW_PROTOCOL_VERSION,
  WindowPreviewHostCommand,
  WindowPreviewHostEvent,
  WindowPreviewHostInstanceId,
  type WindowPreviewHostSignalRejectReason,
  type WindowPreviewControlEndReason,
  WindowPreviewControlLeaseId,
  type WindowPreviewMode,
  type WindowPreviewInput,
  type WindowPreviewSessionId,
  type ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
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
  windowPreviewControlPrompt,
  windowPreviewPageStrings,
  windowPreviewRequestTitle,
  windowPreviewSharingTitle,
} from "./WindowPreviewCopy.ts";
import {
  makeFileWindowPreviewGrantStore,
  makeMemoryWindowPreviewGrantStore,
  type WindowPreviewGrant,
  type WindowPreviewGrantKind,
  type WindowPreviewGrantStore,
} from "./WindowPreviewGrants.ts";
import { makeElectronWindowPreviewHostPort } from "./WindowPreviewHostElectron.ts";
import type {
  WindowPreviewCaptureAuthorization,
  WindowPreviewControlGate,
  WindowPreviewControlInputResult,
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
import {
  classifyWindowPreviewReplacements,
  normalizeWindowPreviewProcessPath,
  type WindowPreviewProcessLineage,
  type WindowPreviewReplacementCandidate,
} from "./WindowPreviewReplacement.ts";
import {
  findBinaryArtifactWindows,
  findRememberedSource,
  isBrowserWindowSource,
  matchesRememberedGrant,
  resolveCaptureVisibility,
} from "./WindowPreviewTargeting.ts";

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
const REPLACEMENT_HINT_TTL_MS = 2 * 60_000;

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
  readonly processId?: number;
  readonly processPath?: string;
  readonly processStartTimeMs?: number;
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
  hidden: boolean;
  controlAllowed: boolean;
  control: HostControlLease | null;
  pendingControl: PendingControlState | null;
  readonly replacementLineage?: WindowPreviewProcessLineage;
}

interface HostControlLease {
  readonly controlLeaseId: WindowPreviewControlLeaseId;
  readonly epoch: number;
  readonly geometryVersion: number;
  readonly expiresAt: DateTime.Utc;
  readonly expiresAtMs: number;
  expiry: Fiber.Fiber<void> | null;
  lastInputSeq: number;
}

interface PendingControlState {
  readonly token: string;
  readonly epoch: number;
  readonly geometryVersion: number;
}

interface HostSession {
  readonly sessionId: WindowPreviewSessionId;
  readonly projectId: string;
  readonly threadId?: ThreadId;
  readonly projectTitle: string;
  readonly threadTitle: string | undefined;
  readonly workspaceRoots: ReadonlyArray<string>;
  readonly previewUrls: ReadonlyArray<string>;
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
  autoApproved: boolean;
  targetKind: WindowPreviewGrantKind | undefined;
  targetPreviewUrl: string | undefined;
  closingByHost: boolean;
}

interface FinishOptions {
  readonly event?: WindowPreviewHostEvent;
  readonly closeWindow: boolean;
  readonly replacementHint?: ReplacementHint | null;
}

interface ReplacementHint {
  readonly projectId: string;
  readonly threadId?: ThreadId;
  readonly lineage: WindowPreviewProcessLineage;
  readonly expiresAtMs: number;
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
  readonly grants?: WindowPreviewGrantStore;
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
  const grants = options.grants ?? makeMemoryWindowPreviewGrantStore();
  const hostInstanceId = WindowPreviewHostInstanceId.make(yield* secureRandom.uuidV4());
  let active: HostSession | null = null;
  let protocolRejected = false;
  let replacementHint: ReplacementHint | null = null;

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
    modes: platform === "win32" ? ["view", "control"] : ["view"],
  });

  const listSources = (
    thumbnails: boolean,
  ): Effect.Effect<ReadonlyArray<WindowPreviewSource> | null> =>
    Effect.promise(() => port.listSources({ thumbnails }));

  const buildCandidates = Effect.fn("WindowPreviewHost.buildCandidates")(function* (
    session: HostSession,
    providedSources?: ReadonlyArray<WindowPreviewSource>,
  ) {
    const sources = providedSources ?? (yield* listSources(true));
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
        ...(source.processId === undefined ? {} : { processId: source.processId }),
        ...(source.processPath === undefined ? {} : { processPath: source.processPath }),
        ...(source.processStartTimeMs === undefined
          ? {}
          : { processStartTimeMs: source.processStartTimeMs }),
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

  const bindingForSourceId = (
    session: HostSession,
    sourceId: string,
  ): CandidateBinding | undefined =>
    [...session.candidates.values()].find((binding) => binding.sourceId === sourceId);

  const loadGrants = (): Effect.Effect<ReadonlyArray<WindowPreviewGrant>> =>
    Effect.promise(() => grants.list()).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Remembered window preview grants could not be read.", cause).pipe(
          Effect.as([]),
        ),
      ),
    );

  const rememberSelectedGrant = Effect.fn("WindowPreviewHost.rememberSelectedGrant")(function* (
    session: HostSession,
  ) {
    if (session.selectedToken === undefined) return;
    const binding = session.candidates.get(session.selectedToken);
    if (binding === undefined) return;
    const now = yield* DateTime.now;
    yield* Effect.promise(() =>
      grants.remember({
        version: 1,
        projectId: session.projectId,
        sourceId: binding.sourceId,
        windowTitle: binding.title,
        ...(binding.processPath === undefined ? {} : { processPath: binding.processPath }),
        ...(binding.processStartTimeMs === undefined
          ? {}
          : { processStartTimeMs: binding.processStartTimeMs }),
        kind: session.targetKind ?? "manual",
        ...(session.targetPreviewUrl === undefined ? {} : { previewUrl: session.targetPreviewUrl }),
        approvedAt: DateTime.formatIso(now),
      }),
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Remembered window preview grant could not be saved.", cause),
      ),
    );
  });

  const forgetSourceGrant = (
    session: HostSession,
    sourceId: string | undefined,
  ): Effect.Effect<void> =>
    sourceId === undefined
      ? Effect.void
      : Effect.promise(() => grants.forget({ projectId: session.projectId, sourceId })).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Remembered window preview grant could not be removed.", cause),
          ),
        );

  const pageStrings = (): WindowPreviewPageStrings => windowPreviewPageStrings();

  const captureStateFor = (session: HostSession): CaptureState | null =>
    active === session ? session.capture : null;

  const cancelHeldControlInput = (capture: CaptureState): Effect.Effect<void> => {
    const cancel = port.cancelControlInput;
    if (cancel === undefined) return Effect.void;
    return Effect.promise(() => cancel(capture.sourceId)).pipe(Effect.ignore);
  };

  const revokeControlLocked = Effect.fn("WindowPreviewHost.revokeControl")(function* (
    session: HostSession,
    capture: CaptureState,
    reason: WindowPreviewControlEndReason,
    interruptExpiry: boolean,
  ) {
    const lease = capture.control;
    if (lease === null) return;
    capture.control = null;
    const expiry = lease.expiry;
    lease.expiry = null;
    if (interruptExpiry && expiry !== null) yield* Fiber.interrupt(expiry).pipe(Effect.ignore);
    yield* cancelHeldControlInput(capture);
    yield* emit({
      type: "controlEnded",
      sessionId: session.sessionId,
      epoch: lease.epoch,
      controlLeaseId: lease.controlLeaseId,
      reason,
    });
  });

  const denyPendingControlLocked = Effect.fn("WindowPreviewHost.denyPendingControl")(function* (
    session: HostSession,
    capture: CaptureState,
    reason: WindowPreviewControlEndReason,
  ) {
    if (capture.pendingControl === null) return;
    capture.pendingControl = null;
    yield* emit({
      type: "controlEnded",
      sessionId: session.sessionId,
      epoch: capture.epoch,
      reason,
    });
  });

  const startControlExpiry = (session: HostSession, capture: CaptureState): Fiber.Fiber<void> =>
    runFork(
      Effect.gen(function* () {
        const lease = capture.control;
        if (lease === null) return;
        const nowMillis = DateTime.toEpochMillis(yield* DateTime.now);
        yield* Effect.sleep(Duration.millis(Math.max(0, lease.expiresAtMs - nowMillis)));
        yield* mutex.withPermits(1)(
          Effect.gen(function* () {
            if (active !== session || session.capture !== capture) return;
            const current = capture.control;
            if (current === null || current.controlLeaseId !== lease.controlLeaseId) return;
            yield* revokeControlLocked(session, capture, "control_expired", false);
          }),
        );
      }),
    );

  const finishSessionLocked = Effect.fn("WindowPreviewHost.finishSession")(function* (
    session: HostSession,
    finishOptions: FinishOptions,
  ) {
    if (active !== session) return;
    replacementHint = finishOptions.replacementHint ?? null;
    active = null;
    session.closingByHost = true;
    const capture = session.capture;
    if (capture?.liveness !== null && capture?.liveness !== undefined) {
      yield* Fiber.interrupt(capture.liveness).pipe(Effect.ignore);
    }
    if (capture !== null) {
      if (capture.control?.expiry !== null && capture.control?.expiry !== undefined) {
        yield* Fiber.interrupt(capture.control.expiry).pipe(Effect.ignore);
      }
      if (capture.control !== null) yield* cancelHeldControlInput(capture);
      capture.control = null;
      capture.pendingControl = null;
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

  const replacementHintFor = Effect.fn("WindowPreviewHost.replacementHintFor")(function* (
    session: HostSession,
    capture: CaptureState,
  ) {
    const lineage = capture.replacementLineage;
    if (
      session.targetKind !== "binary" ||
      lineage === undefined ||
      lineage.ancestors.length === 0
    ) {
      return null;
    }
    const expiresAtMs = DateTime.toEpochMillis(
      DateTime.add(yield* DateTime.now, { milliseconds: REPLACEMENT_HINT_TTL_MS }),
    );
    return {
      projectId: session.projectId,
      ...(session.threadId === undefined ? {} : { threadId: session.threadId }),
      lineage,
      expiresAtMs,
    } satisfies ReplacementHint;
  });

  const validReplacementHintFor = Effect.fn("WindowPreviewHost.validReplacementHintFor")(function* (
    session: HostSession,
  ) {
    const hint = replacementHint;
    if (hint === null) return null;
    if (DateTime.toEpochMillis(yield* DateTime.now) > hint.expiresAtMs) {
      replacementHint = null;
      return null;
    }
    if (hint.projectId !== session.projectId || hint.threadId !== session.threadId) return null;
    return hint;
  });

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
        if (capture !== null) {
          if (capture.control?.expiry !== null && capture.control?.expiry !== undefined) {
            yield* Fiber.interrupt(capture.control.expiry).pipe(Effect.ignore);
          }
          if (capture.control !== null) yield* cancelHeldControlInput(capture);
          capture.control = null;
          capture.pendingControl = null;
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
        if (capture !== null) {
          if (capture.control?.expiry !== null && capture.control?.expiry !== undefined) {
            yield* Fiber.interrupt(capture.control.expiry).pipe(Effect.ignore);
          }
          if (capture.control !== null) yield* cancelHeldControlInput(capture);
          capture.control = null;
          capture.pendingControl = null;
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
          const sourcePresent = sources.some((source) => source.id === currentCapture.sourceId);
          const windowVisibility = yield* Effect.promise(() =>
            port.windowVisibility === undefined
              ? Promise.resolve(undefined)
              : port.windowVisibility(currentCapture.sourceId),
          ).pipe(
            Effect.catchCause(() =>
              Effect.logWarning("Window preview target visibility could not be read.").pipe(
                Effect.as(undefined),
              ),
            ),
          );
          const visibility = resolveCaptureVisibility(sourcePresent, windowVisibility);
          const activeControl = currentCapture.control !== null;
          const readControlGate = port.controlGate;
          const controlGate =
            activeControl && readControlGate !== undefined
              ? yield* Effect.promise(() => readControlGate(currentCapture.sourceId)).pipe(
                  Effect.catchCause(() =>
                    Effect.logWarning("Window preview control gate could not be read.").pipe(
                      Effect.as(undefined),
                    ),
                  ),
                )
              : undefined;
          const finished = yield* mutex.withPermits(1)(
            Effect.gen(function* () {
              if (active !== session || session.capture !== currentCapture) return false;
              if (visibility === "gone") {
                // A window that disappears from the enumerator and no longer exists is gone; clear
                // the page and end the session instead of leaving the viewer on a stale last frame.
                const nextReplacementHint = yield* replacementHintFor(session, currentCapture);
                currentCapture.liveness = null;
                yield* finishSessionLocked(session, {
                  event: {
                    type: "ended",
                    sessionId: session.sessionId,
                    reason: nextReplacementHint === null ? "window_closed" : "recompiling",
                  },
                  closeWindow: true,
                  replacementHint: nextReplacementHint,
                }).pipe(Effect.ignoreCause);
                return true;
              }
              if (visibility === "hidden") {
                yield* denyPendingControlLocked(session, currentCapture, "target_hidden");
                yield* revokeControlLocked(session, currentCapture, "target_hidden", true);
                if (currentCapture.hidden) return false;
                currentCapture.hidden = true;
                yield* emit({
                  type: "state",
                  sessionId: session.sessionId,
                  epoch: currentCapture.epoch,
                  state: "paused",
                  reason: "window_hidden",
                  geometry: currentCapture.geometry,
                });
                return false;
              }
              if (
                currentCapture.control !== null &&
                controlGate !== undefined &&
                !controlGate.ready
              ) {
                const reason: WindowPreviewControlEndReason =
                  controlGate.reason === "not_foreground"
                    ? "focus_lost"
                    : controlGate.reason === "target_hidden"
                      ? "target_hidden"
                      : controlGate.reason === "target_closed"
                        ? "target_closed"
                        : "control_unavailable";
                yield* revokeControlLocked(session, currentCapture, reason, true);
              }
              if (!currentCapture.hidden) return false;
              currentCapture.hidden = false;
              yield* emit({
                type: "state",
                sessionId: session.sessionId,
                epoch: currentCapture.epoch,
                state: "viewing",
                geometry: currentCapture.geometry,
              });
              return false;
            }),
          );
          if (finished) return;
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
          ...(session.selectedToken === undefined ? {} : { selectedToken: session.selectedToken }),
          ...(session.autoApproved ? { autoApprove: true } : {}),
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
        const next = session.candidates.has(raw) ? raw : undefined;
        if (next !== session.selectedToken) {
          session.targetKind = "manual";
          session.targetPreviewUrl = undefined;
        }
        session.selectedToken = next;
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
        const sourceId = session.grantedSource.sourceId;
        yield* rememberSelectedGrant(session);
        const readControlGate = port.controlGate;
        const controlGate =
          readControlGate === undefined
            ? undefined
            : yield* Effect.promise(() => readControlGate(sourceId)).pipe(
                Effect.catchCause(() =>
                  Effect.logWarning("Window preview control capability could not be read.").pipe(
                    Effect.as(undefined),
                  ),
                ),
              );
        const controlAllowed = controlGate?.supported === true && session.targetKind !== "web";
        const selectedBinding =
          session.selectedToken === undefined
            ? undefined
            : session.candidates.get(session.selectedToken);
        let replacementLineage: WindowPreviewProcessLineage | undefined;
        const readAncestry = port.processAncestry;
        const processId = selectedBinding?.processId;
        const processPath = selectedBinding?.processPath;
        const processStartTimeMs = selectedBinding?.processStartTimeMs;
        if (
          session.targetKind === "binary" &&
          readAncestry !== undefined &&
          processId !== undefined &&
          processPath !== undefined
        ) {
          const ancestors = yield* Effect.promise(() => readAncestry(processId)).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Window preview process ancestry could not be read.", cause).pipe(
                Effect.as(null),
              ),
            ),
          );
          if (ancestors !== null && ancestors.length > 0) {
            replacementLineage = {
              processPath,
              ...(processStartTimeMs === undefined ? {} : { processStartTimeMs }),
              ancestors,
            };
          }
        }
        const capture: CaptureState = {
          sourceId,
          sourceName: session.grantedSource.sourceName,
          epoch: WINDOW_PREVIEW_PROTOCOL_VERSION,
          geometry: size,
          signalSeq: -1,
          liveness: null,
          hidden: false,
          controlAllowed,
          control: null,
          pendingControl: null,
          ...(replacementLineage === undefined ? {} : { replacementLineage }),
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
          controlAllowed,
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
        let geometryChanged = false;
        if (input.geometry !== undefined) {
          const current = session.capture.geometry;
          geometryChanged =
            current.widthPx !== input.geometry.widthPx ||
            current.heightPx !== input.geometry.heightPx;
          session.capture.geometry = input.geometry;
        }
        if (input.state === "paused" || geometryChanged) {
          const reason: WindowPreviewControlEndReason = geometryChanged
            ? "geometry_changed"
            : "target_hidden";
          yield* denyPendingControlLocked(session, session.capture, reason);
          yield* revokeControlLocked(session, session.capture, reason, true);
        }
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

  const controlEndReasonForGate = (
    gate: WindowPreviewControlGate | undefined,
  ): WindowPreviewControlEndReason => {
    switch (gate?.reason) {
      case "not_foreground":
        return "focus_lost";
      case "target_hidden":
        return "target_hidden";
      case "target_closed":
        return "target_closed";
      default:
        return "control_unavailable";
    }
  };

  const readControlGateSafe = (
    sourceId: string,
  ): Effect.Effect<WindowPreviewControlGate | undefined> => {
    const read = port.controlGate;
    if (read === undefined) return Effect.undefined;
    return Effect.promise(() => read(sourceId)).pipe(
      Effect.catchCause(() =>
        Effect.logWarning("Window preview control gate could not be read.").pipe(
          Effect.as(undefined),
        ),
      ),
    );
  };

  const promptForControl = Effect.fn("WindowPreviewHost.promptForControl")(function* (
    session: HostSession,
    window: WindowPreviewWindowPort,
    capture: CaptureState,
    pending: PendingControlState,
  ) {
    const confirm = window.confirmControl;
    const decision:
      | { readonly kind: "answer"; readonly approved: boolean }
      | {
          readonly kind: "timeout";
        } =
      confirm === undefined
        ? { kind: "answer", approved: false }
        : yield* Effect.raceFirst(
            Effect.promise(() => confirm(windowPreviewControlPrompt(session.viewerLabel))).pipe(
              Effect.catchCause(() => Effect.succeed(false)),
              Effect.map((approved) => ({ kind: "answer" as const, approved })),
            ),
            Effect.sleep(Duration.millis(WINDOW_PREVIEW_CONTROL_REQUEST_TIMEOUT_MS)).pipe(
              Effect.as({ kind: "timeout" as const }),
            ),
          );
    let gate =
      decision.kind === "answer" && decision.approved
        ? yield* readControlGateSafe(capture.sourceId)
        : undefined;
    if (
      decision.kind === "answer" &&
      decision.approved &&
      gate !== undefined &&
      gate.supported &&
      !gate.ready &&
      gate.reason === "not_foreground"
    ) {
      const activate = port.activateControlTarget;
      if (activate !== undefined) {
        const activated = yield* Effect.promise(() => activate(capture.sourceId)).pipe(
          Effect.catchCause(() =>
            Effect.logWarning("Window preview control target could not be activated.").pipe(
              Effect.as(false),
            ),
          ),
        );
        if (activated) {
          gate = yield* readControlGateSafe(capture.sourceId);
        }
      }
    }
    yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.capture !== capture) return;
        if (capture.pendingControl?.token !== pending.token) return;
        if (decision.kind === "timeout") {
          yield* denyPendingControlLocked(session, capture, "control_timeout");
          return;
        }
        if (!decision.approved) {
          yield* denyPendingControlLocked(session, capture, "control_denied");
          return;
        }
        if (gate === undefined || !gate.supported || !gate.ready) {
          yield* denyPendingControlLocked(session, capture, controlEndReasonForGate(gate));
          return;
        }
        capture.pendingControl = null;
        const now = yield* DateTime.now;
        const expiresAt = DateTime.add(now, { milliseconds: WINDOW_PREVIEW_CONTROL_LEASE_MS });
        const leaseUuid = yield* secureRandom.uuidV4();
        const lease: HostControlLease = {
          controlLeaseId: WindowPreviewControlLeaseId.make(leaseUuid),
          epoch: capture.epoch,
          geometryVersion: pending.geometryVersion,
          expiresAt,
          expiresAtMs: DateTime.toEpochMillis(expiresAt),
          expiry: null,
          lastInputSeq: -1,
        };
        capture.control = lease;
        yield* emit({
          type: "control",
          sessionId: session.sessionId,
          epoch: lease.epoch,
          controlLeaseId: lease.controlLeaseId,
          expiresAt: lease.expiresAt,
          geometryVersion: lease.geometryVersion,
        });
        lease.expiry = startControlExpiry(session, capture);
      }),
    );
  });

  const handleRequestControl = Effect.fn("WindowPreviewHost.handleRequestControl")(function* (
    session: HostSession,
    command: Extract<WindowPreviewHostCommand, { readonly type: "requestControl" }>,
  ) {
    const pending = yield* mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window === null || session.capture === null) {
          return undefined;
        }
        const capture = session.capture;
        if (command.epoch !== capture.epoch) return undefined;
        if (capture.control !== null || capture.pendingControl !== null) return undefined;
        if (!capture.controlAllowed) {
          yield* emit({
            type: "controlEnded",
            sessionId: session.sessionId,
            epoch: capture.epoch,
            reason: "control_unavailable",
          });
          return undefined;
        }
        const pendingControl: PendingControlState = {
          token: yield* secureRandom.uuidV4(),
          epoch: command.epoch,
          geometryVersion: command.geometryVersion,
        };
        capture.pendingControl = pendingControl;
        return { window: session.window, capture, pendingControl };
      }),
    );
    if (pending === undefined) return;
    runSafe(promptForControl(session, pending.window, pending.capture, pending.pendingControl));
  });

  const handleReleaseControl = (
    session: HostSession,
    command: Extract<WindowPreviewHostCommand, { readonly type: "releaseControl" }>,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.capture === null) return;
        const capture = session.capture;
        if (command.epoch !== capture.epoch) return;
        yield* denyPendingControlLocked(session, capture, command.reason);
        const lease = capture.control;
        if (lease === null) return;
        if (
          command.controlLeaseId !== undefined &&
          command.controlLeaseId !== lease.controlLeaseId
        ) {
          return;
        }
        yield* revokeControlLocked(session, capture, command.reason, true);
      }),
    );

  const handleInput = (
    session: HostSession,
    command: Extract<WindowPreviewHostCommand, { readonly type: "input" }>,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.capture === null) return;
        const capture = session.capture;
        const lease = capture.control;
        const input: WindowPreviewInput = command.input;
        if (
          lease === null ||
          input.sessionId !== session.sessionId ||
          input.epoch !== lease.epoch ||
          input.controlLeaseId !== lease.controlLeaseId ||
          input.geometryVersion !== lease.geometryVersion ||
          input.seq <= lease.lastInputSeq
        ) {
          return;
        }
        const nowMillis = DateTime.toEpochMillis(yield* DateTime.now);
        if (nowMillis >= lease.expiresAtMs) {
          yield* revokeControlLocked(session, capture, "control_expired", true);
          return;
        }
        lease.lastInputSeq = input.seq;
        const deliver = port.injectControlInput;
        const result: WindowPreviewControlInputResult =
          deliver === undefined
            ? { accepted: false, reason: "unsupported_target" }
            : yield* Effect.promise(() => deliver(capture.sourceId, input.event)).pipe(
                Effect.catchCause(() =>
                  Effect.succeed({ accepted: false, reason: "injection_failed" } as const),
                ),
              );
        if (result.accepted) return;
        const reason: WindowPreviewControlEndReason =
          result.reason === "not_foreground"
            ? "focus_lost"
            : result.reason === "target_hidden"
              ? "target_hidden"
              : result.reason === "target_closed"
                ? "target_closed"
                : "control_unavailable";
        yield* revokeControlLocked(session, capture, reason, true);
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

  const handleForget = (
    session: HostSession,
    window: WindowPreviewWindowPort,
  ): Effect.Effect<void> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (active !== session || session.window !== window) return;
        const selected =
          session.selectedToken === undefined
            ? undefined
            : session.candidates.get(session.selectedToken);
        yield* forgetSourceGrant(session, session.grantedSource?.sourceId ?? selected?.sourceId);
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
          const nextReplacementHint = yield* replacementHintFor(session, session.capture);
          return yield* finishSessionLocked(session, {
            event: {
              type: "ended",
              sessionId: session.sessionId,
              reason: nextReplacementHint === null ? "window_closed" : "recompiling",
            },
            closeWindow: true,
            replacementHint: nextReplacementHint,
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
    listen(WINDOW_PREVIEW_IPC.forget, () => {
      runSafe(handleForget(session, window));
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
      allowCaptureWithoutUserGesture: () => session.autoApproved,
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
        const workspaceRoots = [command.project.workspaceRoot, command.thread?.worktreePath].filter(
          (root): root is string => root !== undefined && root.trim().length > 0,
        );
        const previewUrls = [
          ...new Set((command.project.previewUrls ?? []).filter((url) => url.trim().length > 0)),
        ];
        const session: HostSession = {
          sessionId: command.sessionId,
          projectId: command.project.id,
          ...(command.thread?.id === undefined ? {} : { threadId: command.thread.id }),
          projectTitle: command.project.title,
          threadTitle: command.thread?.title,
          workspaceRoots,
          previewUrls,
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
          autoApproved: false,
          targetKind: undefined,
          targetPreviewUrl: undefined,
          closingByHost: false,
        };
        active = session;
        const failNoSurface = Effect.gen(function* () {
          const retainedHint = yield* validReplacementHintFor(session);
          yield* Effect.logInfo("Window preview found no project window or web preview surface.", {
            projectId: session.projectId,
            workspaceRoots: session.workspaceRoots,
            previewUrlCount: session.previewUrls.length,
          });
          yield* finishSessionLocked(session, {
            event: {
              type: "ended",
              sessionId: session.sessionId,
              reason: retainedHint === null ? "no_preview_surface" : "recompiling",
            },
            closeWindow: true,
            replacementHint: retainedHint,
          });
        });
        const launch = () =>
          Effect.sync(() => openApprovalWindow(session)).pipe(
            Effect.catchCause(() =>
              finishSessionLocked(session, {
                event: { type: "ended", sessionId: session.sessionId, reason: "host_stopped" },
                closeWindow: true,
              }).pipe(Effect.ignoreCause),
            ),
          );
        const sources = yield* listSources(true);
        if (sources === null) {
          yield* failNoSurface;
          return;
        }
        yield* buildCandidates(session, sources);
        const ownIds = port.ownMediaSourceIds();
        const shareableSources = (items: ReadonlyArray<WindowPreviewSource>) =>
          items.filter(
            (source) =>
              source.id.startsWith("window:") &&
              !ownIds.has(source.id) &&
              source.name.trim().length > 0,
          );
        const choose = (
          source: WindowPreviewSource,
          kind: WindowPreviewGrantKind,
          previewUrl: string | undefined,
          remembered: boolean,
        ): boolean => {
          const binding = bindingForSourceId(session, source.id);
          if (binding === undefined) return false;
          session.selectedToken = binding.token;
          session.targetKind = kind;
          session.targetPreviewUrl = previewUrl;
          session.autoApproved = remembered;
          return true;
        };
        const rememberedGrants = yield* loadGrants();
        const rememberMatches = (source: WindowPreviewSource): boolean =>
          rememberedGrants.some((grant) =>
            matchesRememberedGrant(grant, session.projectId, source),
          );

        const retainedReplacementHint = yield* validReplacementHintFor(session);
        if (retainedReplacementHint !== null) {
          const readAncestry = port.processAncestry;
          const previousPath = normalizeWindowPreviewProcessPath(
            retainedReplacementHint.lineage.processPath,
          );
          const replacementCandidates: Array<WindowPreviewReplacementCandidate> = [];
          if (readAncestry !== undefined && previousPath.length > 0) {
            for (const source of shareableSources(sources)) {
              if (
                source.processId === undefined ||
                source.processPath === undefined ||
                normalizeWindowPreviewProcessPath(source.processPath) !== previousPath
              ) {
                continue;
              }
              const processId = source.processId;
              const ancestors = yield* Effect.promise(() => readAncestry(processId)).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning(
                    "Window preview replacement ancestry could not be read.",
                    cause,
                  ).pipe(Effect.as(null)),
                ),
              );
              if (ancestors === null || ancestors.length === 0) continue;
              replacementCandidates.push({
                key: source.id,
                processPath: source.processPath,
                ...(source.processStartTimeMs === undefined
                  ? {}
                  : { processStartTimeMs: source.processStartTimeMs }),
                ancestors,
              });
            }
          }
          const replacementMatch = classifyWindowPreviewReplacements(
            retainedReplacementHint.lineage,
            replacementCandidates,
          );
          if (replacementMatch._tag === "match") {
            const replacement = shareableSources(sources).find(
              (source) => source.id === replacementMatch.key,
            );
            if (replacement === undefined || !choose(replacement, "binary", undefined, true)) {
              yield* failNoSurface;
              return;
            }
            replacementHint = null;
            yield* Effect.logInfo("Window preview resumed a verified replacement window.", {
              projectId: session.projectId,
              processPath: retainedReplacementHint.lineage.processPath,
            });
            yield* launch();
            return;
          }
          if (replacementMatch._tag === "none") {
            // If a project window exists but its launcher relationship cannot be verified (or its
            // path changed), fall through to the normal local approval flow instead of holding the
            // user on "recompiling" until the hint expires. Only a rebuild with no replacement
            // surface yet stays in the waiting state.
            const artifactWindows =
              session.workspaceRoots.length === 0
                ? []
                : findBinaryArtifactWindows(shareableSources(sources), session.workspaceRoots);
            if (artifactWindows.length === 0) {
              yield* failNoSurface;
              return;
            }
          }
          if (replacementMatch._tag === "ambiguous") {
            yield* Effect.logInfo(
              "Window preview found ambiguous replacement windows; asking locally.",
              {
                projectId: session.projectId,
                replacementCount: replacementMatch.keys.length,
              },
            );
          }
        }

        if (session.workspaceRoots.length > 0) {
          const artifactWindows = findBinaryArtifactWindows(
            shareableSources(sources),
            session.workspaceRoots,
          );
          const rememberedArtifact =
            artifactWindows.length > 1
              ? artifactWindows.find((source) => rememberMatches(source))
              : undefined;
          if (artifactWindows.length > 1 && rememberedArtifact === undefined) {
            // More than one project artifact window: never guess between them. Fall through to
            // the local picker unless the user already approved one exact window instance.
            yield* Effect.logInfo(
              "Window preview found multiple project windows; asking locally.",
              {
                projectId: session.projectId,
                artifactWindowCount: artifactWindows.length,
              },
            );
          }
          if (rememberedArtifact !== undefined) {
            if (!choose(rememberedArtifact, "binary", undefined, true)) {
              yield* failNoSurface;
              return;
            }
          } else if (artifactWindows.length === 1) {
            const binaryWindow = artifactWindows[0];
            if (
              binaryWindow === undefined ||
              !choose(binaryWindow, "binary", undefined, rememberMatches(binaryWindow))
            ) {
              yield* failNoSurface;
              return;
            }
          } else if (artifactWindows.length === 0 && session.previewUrls.length > 0) {
            const browserSources = shareableSources(sources);
            const rememberedWebSource =
              browserSources.find(
                (source) => isBrowserWindowSource(source) && rememberMatches(source),
              ) ??
              findRememberedSource(
                browserSources,
                rememberedGrants.filter((grant) => grant.kind === "web"),
                session.projectId,
              );
            if (
              rememberedWebSource !== undefined &&
              choose(rememberedWebSource, "web", undefined, true)
            ) {
              // Reuse the browser window the user already approved instead of opening another tab.
            } else {
              const openWebPreview = port.openWebPreviewWindow;
              let openedTarget = false;
              if (openWebPreview !== undefined) {
                for (const url of session.previewUrls) {
                  const openedSourceId = yield* Effect.promise(() => openWebPreview(url)).pipe(
                    Effect.catchCause((cause) =>
                      Effect.logWarning(
                        "Opening the default browser for window preview failed.",
                        cause,
                      ).pipe(Effect.as(null)),
                    ),
                  );
                  if (openedSourceId === null) continue;
                  const afterSources = yield* listSources(true);
                  if (afterSources === null) continue;
                  yield* buildCandidates(session, afterSources);
                  const openedSource = afterSources.find((source) => source.id === openedSourceId);
                  if (openedSource !== undefined && choose(openedSource, "web", url, false)) {
                    openedTarget = true;
                    break;
                  }
                }
              }
              if (!openedTarget) {
                yield* failNoSurface;
                return;
              }
            }
          } else if (artifactWindows.length === 0) {
            yield* failNoSurface;
            return;
          }
        } else {
          // Older servers do not send target hints; keep the manual picker. A previously
          // approved window in this project still connects without another prompt.
          const rememberedSource = findRememberedSource(
            shareableSources(sources),
            rememberedGrants,
            session.projectId,
          );
          if (rememberedSource !== undefined) {
            choose(rememberedSource, "manual", undefined, true);
          }
        }
        yield* launch();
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
      case "requestControl": {
        const session = active;
        if (session !== null) yield* handleRequestControl(session, command);
        return;
      }
      case "releaseControl": {
        const session = active;
        if (session !== null) yield* handleReleaseControl(session, command);
        return;
      }
      case "input": {
        const session = active;
        if (session !== null) yield* handleInput(session, command);
        return;
      }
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
  const platform = yield* HostProcess.Platform;
  return yield* makeWithPort(makeElectronWindowPreviewHostPort(platform), {
    preloadPath: environment.windowPreviewPreloadPath,
    pageHtml: buildWindowPreviewPageHtml,
    grants: makeFileWindowPreviewGrantStore(
      environment.path.join(environment.stateDir, "window-preview-grants.json"),
    ),
  });
});

export const layer = Layer.effect(WindowPreviewHost, make);
