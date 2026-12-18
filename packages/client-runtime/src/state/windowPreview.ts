import { WS_METHODS } from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createWindowPreviewEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const requestScheduler = createAtomCommandScheduler();
  const signalScheduler = createAtomCommandScheduler();
  const stopScheduler = createAtomCommandScheduler();
  const requestControlScheduler = createAtomCommandScheduler();
  const inputScheduler = createAtomCommandScheduler();
  const releaseControlScheduler = createAtomCommandScheduler();
  const sessionConcurrency = {
    mode: "serial" as const,
    key: ({ environmentId, input }: { environmentId: string; input: { sessionId: string } }) =>
      JSON.stringify([environmentId, input.sessionId]),
  };
  return {
    capabilities: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:window-preview:capabilities",
      tag: WS_METHODS.windowPreviewCapabilities,
      staleTimeMs: 5_000,
      idleTtlMs: 0,
    }),
    subscribe: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:window-preview:subscribe",
      tag: WS_METHODS.windowPreviewSubscribe,
      idleTtlMs: 0,
      // Every state and signal event matters; the stream atom only exposes the last chunk value.
      transform: (stream) => stream.pipe(Stream.rechunk(1)),
      completeWhen: (event) => event.type === "state" && event.session.state === "ended",
      completedTtlMs: 60_000,
    }),
    // A request starts or reuses one environment-wide session, so requests serialize per environment.
    request: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:window-preview:request",
      tag: WS_METHODS.windowPreviewRequest,
      scheduler: requestScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId }: { environmentId: string }) => environmentId,
      },
    }),
    // Offer order is the protocol sequence number. Each session keeps its own lane.
    signal: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:window-preview:signal",
      tag: WS_METHODS.windowPreviewSignal,
      scheduler: signalScheduler,
      concurrency: sessionConcurrency,
    }),
    requestControl: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:window-preview:request-control",
      tag: WS_METHODS.windowPreviewRequestControl,
      scheduler: requestControlScheduler,
      concurrency: sessionConcurrency,
    }),
    // Inputs carry strictly increasing sequence numbers and must reach the host in order.
    input: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:window-preview:input",
      tag: WS_METHODS.windowPreviewInput,
      scheduler: inputScheduler,
      concurrency: sessionConcurrency,
    }),
    // Releasing a lease must not wait behind a stalled input RPC.
    releaseControl: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:window-preview:release-control",
      tag: WS_METHODS.windowPreviewReleaseControl,
      scheduler: releaseControlScheduler,
      concurrency: sessionConcurrency,
    }),
    // Stopping must not queue behind a stalled signal, so it has its own per-session lane.
    stop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:window-preview:stop",
      tag: WS_METHODS.windowPreviewStop,
      scheduler: stopScheduler,
      concurrency: sessionConcurrency,
    }),
  };
}
