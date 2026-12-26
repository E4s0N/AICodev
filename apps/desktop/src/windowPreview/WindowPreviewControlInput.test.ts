import { describe, expect, it, vi } from "vite-plus/test";

import type { WindowsForegroundApi } from "../electron/WindowsForeground.ts";
import {
  deliverWindowPreviewControlInput,
  readWindowPreviewControlGate,
  releaseHeldPointer,
  type ControlInputState,
} from "./WindowPreviewControlInput.ts";

const target = {
  sourceId: "window:100:0",
  sourceName: "Desktop Template",
  processId: 42,
  processStartTimeMs: 1000,
  processPath: "D:\\Code\\demo\\app.exe",
};
const geometry = { widthPx: 1000, heightPx: 600 };
const expiresAtMs = Number.POSITIVE_INFINITY;

const makeApi = (
  options: {
    readonly foreground?: bigint;
    readonly liveSize?: { readonly width: number; readonly height: number };
    readonly processStartTimeMs?: number;
    readonly visible?: boolean;
    readonly minimized?: boolean;
    readonly hasChild?: boolean;
  } = {},
) => {
  let foreground = options.foreground ?? 100n;
  let liveSize = options.liveSize ?? { width: 1000, height: 600 };
  const api = {
    getCurrentThreadId: vi.fn(() => 1),
    getForegroundWindow: vi.fn(() => foreground),
    getWindowClassName: vi.fn((handle: bigint) =>
      handle === 100n ? "WailsWebviewWindow" : handle === 200n ? "Chrome_WidgetWin_1" : "",
    ),
    getWindowThreadId: vi.fn(() => 1),
    getWindowThreadAndProcessId: vi.fn((handle: bigint) => ({
      threadId: handle === 100n ? 1 : 0,
      processId: handle === 100n ? 42 : 0,
    })),
    getWindowText: vi.fn(() => "Desktop Template"),
    getWindowRect: vi.fn(() => undefined),
    isWindow: vi.fn((handle: bigint) => handle === 100n),
    isWindowVisible: vi.fn(() => options.visible ?? true),
    isWindowMinimized: vi.fn(() => options.minimized ?? false),
    getWindowPlacement: vi.fn(() => undefined),
    restorePlacement: vi.fn(() => true),
    moveOffscreen: vi.fn(() => undefined),
    isWindowCloaked: vi.fn(() => false),
    getTopWindow: vi.fn(() => 0n),
    getNextWindow: vi.fn(() => 0n),
    findTopLevelWindow: vi.fn(() => 0n),
    firstChildWindow: vi.fn((parent: bigint, after: bigint) =>
      parent === 100n && after === 0n && (options.hasChild ?? true) ? 200n : 0n,
    ),
    getClientSize: vi.fn((handle: bigint) =>
      handle === 200n ? liveSize : handle === 100n ? { width: 1000, height: 600 } : undefined,
    ),
    clientToScreen: vi.fn((_handle: bigint, x: number, y: number) => ({
      x: 50 + x,
      y: 70 + y,
    })),
    postMessage: vi.fn(() => true),
    getProcessImagePath: vi.fn(() => "D:\\Code\\demo\\app.exe"),
    getProcessCreationTimeMs: vi.fn((processId: number) =>
      processId === 42 ? (options.processStartTimeMs ?? 1000) : undefined,
    ),
    isKeyDown: vi.fn(() => false),
    attachThreadInput: vi.fn(() => true),
    setForegroundWindow: vi.fn(() => true),
  } satisfies WindowsForegroundApi;
  return Object.assign(api, {
    setForeground: (value: bigint) => {
      foreground = value;
    },
    setLiveSize: (value: { readonly width: number; readonly height: number }) => {
      liveSize = value;
    },
  });
};

describe("window preview control gate", () => {
  it("requires the recorded foreground window and the approved live client size", () => {
    const api = makeApi();
    expect(readWindowPreviewControlGate(target, api, { geometry })).toEqual({
      supported: true,
      ready: true,
      clientSize: { width: 1000, height: 600 },
    });

    api.setForeground(999n);
    expect(readWindowPreviewControlGate(target, api, { geometry })).toMatchObject({
      supported: true,
      ready: false,
      reason: "not_foreground",
    });

    api.setForeground(100n);
    api.setLiveSize({ width: 1100, height: 600 });
    expect(readWindowPreviewControlGate(target, api, { geometry })).toMatchObject({
      supported: true,
      ready: false,
      reason: "geometry_changed",
    });

    api.setLiveSize({ width: 1000, height: 600 });
    expect(readWindowPreviewControlGate(target, api, { geometry })).toEqual({
      supported: true,
      ready: true,
      clientSize: { width: 1000, height: 600 },
    });
  });

  it("treats a geometry-less probe as capability-only so background targets can still auto-start", () => {
    const api = makeApi({ foreground: 999n });
    expect(readWindowPreviewControlGate(target, api, { capabilityOnly: true })).toEqual({
      supported: true,
      ready: true,
      clientSize: { width: 1000, height: 600 },
    });
    expect(readWindowPreviewControlGate(target, api, { geometry })).toMatchObject({
      supported: true,
      ready: false,
      reason: "not_foreground",
    });
  });

  it("normalizes a uniformly scaled capture stream while still rejecting a real resize", () => {
    const api = makeApi({ liveSize: { width: 1080, height: 720 } });
    const capture = { widthPx: 752, heightPx: 502 };
    const captureScale = { x: 752 / 1080, y: 502 / 720 };
    expect(
      readWindowPreviewControlGate(target, api, {
        geometry: capture,
        geometryScale: captureScale,
      }),
    ).toEqual({
      supported: true,
      ready: true,
      clientSize: { width: 1080, height: 720 },
    });

    api.setLiveSize({ width: 900, height: 600 });
    expect(
      readWindowPreviewControlGate(target, api, {
        geometry: capture,
        geometryScale: captureScale,
      }),
    ).toMatchObject({ supported: true, ready: false, reason: "geometry_changed" });

    const resizedCapture = { widthPx: 627, heightPx: 418 };
    expect(
      readWindowPreviewControlGate(target, api, {
        geometry: resizedCapture,
        geometryScale: { x: 627 / 900, y: 418 / 600 },
      }),
    ).toMatchObject({ supported: true, ready: true });
  });

  it("keeps ownership, hidden and missing-child failures distinct", () => {
    expect(
      readWindowPreviewControlGate(target, makeApi({ processStartTimeMs: 2000 }), { geometry }),
    ).toMatchObject({ supported: false, ready: false, reason: "target_closed" });
    expect(
      readWindowPreviewControlGate(target, makeApi({ visible: false }), { geometry }),
    ).toMatchObject({ supported: true, ready: false, reason: "target_hidden" });
    expect(
      readWindowPreviewControlGate(target, makeApi({ hasChild: false }), { geometry }),
    ).toMatchObject({ supported: false, ready: false, reason: "unsupported_target" });
    expect(
      readWindowPreviewControlGate(
        { sourceId: target.sourceId, sourceName: target.sourceName, processId: 42 },
        makeApi(),
        { geometry },
      ),
    ).toMatchObject({ supported: false, ready: false, reason: "unsupported_target" });
    expect(readWindowPreviewControlGate(target, null, { geometry })).toMatchObject({
      supported: false,
      ready: false,
      reason: "unsupported_target",
    });
  });
});

describe("window preview control input delivery", () => {
  it("rejects input without posting when the target is no longer foreground", async () => {
    const api = makeApi({ foreground: 999n });
    const held: ControlInputState = { current: null };
    const result = await deliverWindowPreviewControlInput(
      api,
      target,
      { kind: "pointer.move", x: 0.5, y: 0.5 },
      held,
      expiresAtMs,
      () => false,
    );
    expect(result).toEqual({ accepted: false, reason: "not_foreground" });
    expect(api.postMessage).not.toHaveBeenCalled();
  });

  it("rejects input without posting when the live size changed from the approved geometry", async () => {
    const api = makeApi({ liveSize: { width: 1100, height: 600 } });
    const held: ControlInputState = { current: null };
    const result = await deliverWindowPreviewControlInput(
      api,
      target,
      { kind: "pointer.move", x: 0.5, y: 0.5 },
      held,
      expiresAtMs,
      () => false,
      undefined,
      geometry,
    );
    expect(result).toEqual({ accepted: false, reason: "geometry_changed" });
    expect(api.postMessage).not.toHaveBeenCalled();
  });

  it("delivers input when the capture stream is uniformly scaled from the native client", async () => {
    const api = makeApi({ liveSize: { width: 1080, height: 720 } });
    const held: ControlInputState = { current: null };
    const result = await deliverWindowPreviewControlInput(
      api,
      target,
      { kind: "pointer.move", x: 0.5, y: 0.5 },
      held,
      expiresAtMs,
      () => false,
      undefined,
      { widthPx: 752, heightPx: 502 },
      { x: 752 / 1080, y: 502 / 720 },
    );
    expect(result).toEqual({ accepted: true });
    expect(api.postMessage).toHaveBeenCalled();
  });

  it("rejects a held pointer release while unfocused and leaves cleanup to the cancel path", async () => {
    const api = makeApi({ foreground: 999n });
    const held: ControlInputState = {
      current: { child: 200n, button: "primary", x: 10, y: 20 },
    };
    const result = await deliverWindowPreviewControlInput(
      api,
      target,
      { kind: "pointer.up", x: 0.2, y: 0.3 },
      held,
      expiresAtMs,
      () => false,
    );
    expect(result).toEqual({ accepted: false, reason: "not_foreground" });
    expect(api.postMessage).not.toHaveBeenCalled();
    expect(held.current).not.toBeNull();

    releaseHeldPointer(api, 200n, held);
    expect(api.postMessage).toHaveBeenCalledWith(200n, 0x0202, 0n, (20n << 16n) | 10n);
  });

  it("rejects pointer input under a topmost or own overlay at the mapped screen point", async () => {
    const api = makeApi();
    const held: ControlInputState = { current: null };
    const occluded = vi.fn(() => true);
    const result = await deliverWindowPreviewControlInput(
      api,
      target,
      { kind: "pointer.move", x: 0.5, y: 0.5 },
      held,
      expiresAtMs,
      () => false,
      occluded,
      geometry,
    );
    expect(result).toEqual({ accepted: false, reason: "not_foreground" });
    expect(api.clientToScreen).toHaveBeenCalledWith(200n, 500, 300);
    expect(occluded).toHaveBeenCalledWith(550, 370);
    expect(api.postMessage).not.toHaveBeenCalled();
  });

  it("posts foreground pointer input to the approved WebView child with mapped coordinates", async () => {
    const api = makeApi();
    const held: ControlInputState = { current: null };
    const result = await deliverWindowPreviewControlInput(
      api,
      target,
      { kind: "pointer.move", x: 0.5, y: 0.5 },
      held,
      expiresAtMs,
      () => false,
      () => false,
      geometry,
    );
    expect(result).toEqual({ accepted: true });
    expect(api.postMessage).toHaveBeenCalledTimes(1);
    expect(api.postMessage).toHaveBeenCalledWith(200n, 0x0200, 0n, (300n << 16n) | 500n);
  });

  it("releases a held button only to the same WebView child", () => {
    const api = makeApi();
    const held: ControlInputState = {
      current: { child: 200n, button: "primary", x: 10, y: 20 },
    };
    releaseHeldPointer(api, 200n, held);
    expect(held.current).toBeNull();
    expect(api.postMessage.mock.calls).toEqual([
      [200n, 0x0200, 1n, (20n << 16n) | 10n],
      [200n, 0x0202, 0n, (20n << 16n) | 10n],
    ]);

    const otherHeld: ControlInputState = {
      current: { child: 200n, button: "primary", x: 10, y: 20 },
    };
    releaseHeldPointer(api, 999n, otherHeld);
    expect(otherHeld.current).toBeNull();
    expect(api.postMessage).toHaveBeenCalledTimes(2);
  });
});
