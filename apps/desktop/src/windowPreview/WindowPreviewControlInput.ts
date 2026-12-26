// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- The Windows input adapter is an Electron main-process boundary outside an Effect fiber.
import type { WindowPreviewInputEvent } from "@aicodev/contracts";

import type { WindowsForegroundApi } from "../electron/WindowsForeground.ts";
import {
  windowPreviewKeyDownLParam,
  windowPreviewKeyStrokes,
  windowPreviewKeyUpLParam,
} from "./WindowPreviewKeyboardInput.ts";
import { findUnoccludedWheelScreenPoint } from "./WindowPreviewWheelTargeting.ts";
import { deliverWindowPreviewText } from "./WindowPreviewTextInput.ts";
import type {
  WindowPreviewCaptureAuthorization,
  WindowPreviewControlGate,
  WindowPreviewControlGeometry,
  WindowPreviewControlGeometryScale,
  WindowPreviewControlInputRejection,
  WindowPreviewControlInputResult,
} from "./WindowPreviewHostPort.ts";

const INPUT_MESSAGE_DELAY_MS = 20;
const WM_MOUSEMOVE = 0x0200;
const WM_LBUTTONDOWN = 0x0201;
const WM_LBUTTONUP = 0x0202;
const WM_LBUTTONDBLCLK = 0x0203;
const WM_RBUTTONDOWN = 0x0204;
const WM_RBUTTONUP = 0x0205;
const WM_MOUSEWHEEL = 0x020a;
const WM_KEYDOWN = 0x0100;
const WM_KEYUP = 0x0101;
const WM_CHAR = 0x0102;
const MK_SHIFT = 0x0004;
const MK_CONTROL = 0x0008;

export interface HeldPointer {
  readonly child: bigint;
  readonly button: "primary" | "secondary";
  readonly x: number;
  readonly y: number;
}

export type ControlInputState = { current: HeldPointer | null };

const delay = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export const windowHandleForSource = (sourceId: string): bigint | null => {
  const match = /^window:(\d+):/.exec(sourceId);
  const digits = match?.[1];
  return digits === undefined ? null : BigInt(digits);
};

export const ownsTargetWindow = (
  api: WindowsForegroundApi,
  handle: bigint,
  target: WindowPreviewCaptureAuthorization,
) =>
  target.processId !== undefined &&
  target.processStartTimeMs !== undefined &&
  api.getWindowThreadAndProcessId(handle).processId === target.processId &&
  api.getProcessCreationTimeMs(target.processId) === target.processStartTimeMs;

export const isWailsWindow = (api: WindowsForegroundApi, handle: bigint) =>
  api.getWindowClassName(handle) === "WailsWebviewWindow" && !api.isWindowCloaked(handle);

export const findWebViewInputChild = (
  targetHandle: bigint,
  windowsApi: WindowsForegroundApi,
): bigint | null => {
  const pending: Array<{ readonly handle: bigint; readonly depth: number }> = [
    { handle: targetHandle, depth: 0 },
  ];
  let renderHost: bigint | null = null;
  while (pending.length > 0) {
    const current = pending.shift()!;
    if (current.depth >= 6) continue;
    let child = 0n;
    for (let index = 0; index < 64; index += 1) {
      child = windowsApi.firstChildWindow(current.handle, child);
      if (child === 0n) break;
      const className = windowsApi.getWindowClassName(child);
      if (className === "Chrome_WidgetWin_1") return child;
      if (className === "Chrome_RenderWidgetHostHWND" && renderHost === null) {
        renderHost = child;
      }
      pending.push({ handle: child, depth: current.depth + 1 });
    }
  }
  return renderHost;
};

const findWebViewTapChild = (
  targetHandle: bigint,
  windowsApi: WindowsForegroundApi,
): bigint | null => {
  const pending: Array<{ readonly handle: bigint; readonly depth: number }> = [
    { handle: targetHandle, depth: 0 },
  ];
  let widget: bigint | null = null;
  while (pending.length > 0) {
    const current = pending.shift()!;
    if (current.depth >= 6) continue;
    let child = 0n;
    for (let index = 0; index < 64; index += 1) {
      child = windowsApi.firstChildWindow(current.handle, child);
      if (child === 0n) break;
      const className = windowsApi.getWindowClassName(child);
      if (className === "Chrome_RenderWidgetHostHWND") return child;
      if (className === "Chrome_WidgetWin_1" && widget === null) widget = child;
      pending.push({ handle: child, depth: current.depth + 1 });
    }
  }
  return widget;
};

const pointLParam = (x: number, y: number): bigint =>
  (BigInt(y & 0xffff) << 16n) | BigInt(x & 0xffff);
const modifierKeyState = (event: {
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
}): bigint =>
  (event.shiftKey === true ? BigInt(MK_SHIFT) : 0n) |
  (event.ctrlKey === true ? BigInt(MK_CONTROL) : 0n);

const controlGeometryMatches = (
  size: { readonly width: number; readonly height: number },
  expected: WindowPreviewControlGeometry,
  scale?: WindowPreviewControlGeometryScale,
) => {
  if (scale !== undefined && scale.x > 0 && scale.y > 0) {
    // desktopCapturer can deliver a uniformly scaled stream on HiDPI displays. Compare the
    // native client size through the capture's baseline scale so a real resize is still
    // rejected while the scaled encoding dimensions remain valid.
    return (
      Math.abs(Math.round(size.width * scale.x) - expected.widthPx) <= 1 &&
      Math.abs(Math.round(size.height * scale.y) - expected.heightPx) <= 1
    );
  }
  return size.width === expected.widthPx && size.height === expected.heightPx;
};

export interface WindowPreviewControlGateOptions {
  readonly geometry?: WindowPreviewControlGeometry | undefined;
  readonly geometryScale?: WindowPreviewControlGeometryScale | undefined;
  readonly expectedChild?: bigint | undefined;
  readonly capabilityOnly?: boolean;
}

/**
 * Every injection and liveness poll re-checks process identity, foreground ownership, visibility
 * and the approved live size. Wails' WebView2 accepts directed messages while unfocused or
 * occluded, so those checks cannot be inferred from message delivery.
 */
export const readWindowPreviewControlGate = (
  target: WindowPreviewCaptureAuthorization,
  windowsApi: WindowsForegroundApi | null,
  options: WindowPreviewControlGateOptions = {},
): WindowPreviewControlGate => {
  const {
    geometry: expectedGeometry,
    geometryScale,
    expectedChild,
    capabilityOnly = false,
  } = options;
  if (windowsApi === null) {
    return { supported: false, ready: false, reason: "unsupported_target" };
  }
  const handle = windowHandleForSource(target.sourceId);
  if (handle === null || target.processId === undefined || target.processStartTimeMs === undefined)
    return { supported: false, ready: false, reason: "unsupported_target" };
  if (!windowsApi.isWindow(handle) || !ownsTargetWindow(windowsApi, handle, target))
    return { supported: false, ready: false, reason: "target_closed" };
  const child = findWebViewInputChild(handle, windowsApi);
  if (child === null || (expectedChild !== undefined && child !== expectedChild))
    return { supported: false, ready: false, reason: "unsupported_target" };
  const size = windowsApi.getClientSize(child);
  if (size === undefined || size.width <= 0 || size.height <= 0) {
    return { supported: false, ready: false, reason: "unsupported_target" };
  }
  const clientSize = { width: size.width, height: size.height };
  if (windowsApi.isWindowMinimized(handle) || !windowsApi.isWindowVisible(handle)) {
    return {
      supported: true,
      ready: false,
      reason: "target_hidden",
      canRenderOffscreen: isWailsWindow(windowsApi, handle),
      clientSize,
    };
  }
  // A capability probe only asks whether the target can ever be controlled. Live readiness
  // checks also require the foreground target and the size approved for this capture.
  if (!capabilityOnly && windowsApi.getForegroundWindow() !== handle) {
    return { supported: true, ready: false, reason: "not_foreground", clientSize };
  }
  if (
    expectedGeometry !== undefined &&
    !controlGeometryMatches(size, expectedGeometry, geometryScale)
  ) {
    return { supported: true, ready: false, reason: "geometry_changed", clientSize };
  }
  return { supported: true, ready: true, clientSize };
};

export const releaseHeldPointer = (
  windowsApi: WindowsForegroundApi,
  child: bigint,
  held: ControlInputState,
): void => {
  const pointer = held.current;
  if (pointer === null) return;
  held.current = null;
  if (child !== pointer.child) return;
  const lParam = pointLParam(pointer.x, pointer.y);
  windowsApi.postMessage(child, WM_MOUSEMOVE, BigInt(pointer.button === "primary" ? 1 : 2), lParam);
  windowsApi.postMessage(
    child,
    pointer.button === "primary" ? WM_LBUTTONUP : WM_RBUTTONUP,
    0n,
    lParam,
  );
};

export const deliverWindowPreviewControlInput = async (
  windowsApi: WindowsForegroundApi,
  target: WindowPreviewCaptureAuthorization,
  event: WindowPreviewInputEvent,
  held: ControlInputState,
  expiresAtMs: number,
  isCancelled: () => boolean,
  isScreenPointOccluded?: (x: number, y: number) => boolean,
  expectedGeometry?: WindowPreviewControlGeometry,
  geometryScale?: WindowPreviewControlGeometryScale,
): Promise<WindowPreviewControlInputResult> => {
  if (isCancelled()) return { accepted: false, reason: "injection_failed" };
  if (Date.now() >= expiresAtMs) return { accepted: false, reason: "control_expired" };
  const gate = readWindowPreviewControlGate(target, windowsApi, {
    geometry: expectedGeometry,
    geometryScale,
  });
  if (!gate.supported || !gate.ready) {
    return {
      accepted: false,
      reason: gate.reason ?? "unsupported_target",
    };
  }
  const handle = windowHandleForSource(target.sourceId);
  if (handle === null) return { accepted: false, reason: "unsupported_target" };
  const child = findWebViewInputChild(handle, windowsApi);
  if (child === null) return { accepted: false, reason: "unsupported_target" };
  if (held.current !== null && held.current.child !== child) {
    held.current = null;
    return { accepted: false, reason: "target_closed" };
  }
  const size = windowsApi.getClientSize(child);
  if (size === undefined || size.width <= 0 || size.height <= 0) {
    return { accepted: false, reason: "unsupported_target" };
  }
  if (
    expectedGeometry !== undefined &&
    !controlGeometryMatches(size, expectedGeometry, geometryScale)
  ) {
    return { accepted: false, reason: "geometry_changed" };
  }
  const recheck = (): WindowPreviewControlInputRejection | undefined => {
    if (isCancelled()) return "injection_failed";
    if (Date.now() >= expiresAtMs) return "control_expired";
    const current = readWindowPreviewControlGate(target, windowsApi, {
      geometry: expectedGeometry,
      geometryScale,
      expectedChild: child,
    });
    return current.supported && current.ready
      ? undefined
      : (current.reason ?? "unsupported_target");
  };
  const post = (message: number, wParam: bigint, lParam: bigint): boolean =>
    windowsApi.postMessage(child, message, wParam, lParam);
  // Key/button releases must survive focus loss but never follow a replacement WebView.
  const canRelease = () =>
    ownsTargetWindow(windowsApi, handle, target) &&
    findWebViewInputChild(handle, windowsApi) === child;
  const pointInSize = (
    targetSize: { readonly width: number; readonly height: number },
    x: number,
    y: number,
  ): { x: number; y: number } | null => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
      return null;
    }
    return {
      x: Math.min(targetSize.width - 1, Math.max(0, Math.floor(x * targetSize.width))),
      y: Math.min(targetSize.height - 1, Math.max(0, Math.floor(y * targetSize.height))),
    };
  };
  const point = (x: number, y: number): { x: number; y: number } | null => pointInSize(size, x, y);
  const occlusionFailure = (
    pointChild: bigint,
    position: { readonly x: number; readonly y: number },
  ): WindowPreviewControlInputRejection | undefined => {
    if (isScreenPointOccluded === undefined) return undefined;
    const screen = windowsApi.clientToScreen(pointChild, position.x, position.y);
    if (screen === undefined) return "injection_failed";
    return isScreenPointOccluded(screen.x, screen.y) ? "not_foreground" : undefined;
  };

  switch (event.kind) {
    case "pointer.tap": {
      // Primary taps target Chrome_RenderWidgetHostHWND: its double-click message
      // reaches Chromium's click-count tracker, while the outer widget only yields detail=1.
      const tapChild =
        event.button === "primary" ? (findWebViewTapChild(handle, windowsApi) ?? child) : child;
      const tapSize = tapChild === child ? size : (windowsApi.getClientSize(tapChild) ?? size);
      const position = pointInSize(tapSize, event.x, event.y);
      if (position === null) return { accepted: false, reason: "invalid_event" };
      const occluded = occlusionFailure(tapChild, position);
      if (occluded) return { accepted: false, reason: occluded };
      const lParam = pointLParam(position.x, position.y);
      const modifierKeys = modifierKeyState(event);
      const postTap = (message: number, wParam: bigint, lParamValue: bigint): boolean =>
        windowsApi.postMessage(tapChild, message, wParam, lParamValue);
      postTap(WM_MOUSEMOVE, modifierKeys, lParam);
      await delay(INPUT_MESSAGE_DELAY_MS);
      const reason = recheck();
      if (reason) return { accepted: false, reason };
      const occludedNow = occlusionFailure(tapChild, position);
      if (occludedNow) return { accepted: false, reason: occludedNow };
      if (
        event.button === "primary" &&
        (findWebViewTapChild(handle, windowsApi) ?? child) !== tapChild
      ) {
        return { accepted: false, reason: "unsupported_target" };
      }
      // Posted taps need the native double-click message for Chromium to emit dblclick.
      const doubleClick = event.button === "primary" && event.clickCount === 2;
      postTap(
        doubleClick
          ? WM_LBUTTONDBLCLK
          : event.button === "primary"
            ? WM_LBUTTONDOWN
            : WM_RBUTTONDOWN,
        BigInt(event.button === "primary" ? 1 : 2) | modifierKeys,
        lParam,
      );
      await delay(40);
      if (
        !canRelease() ||
        (event.button === "primary" &&
          (findWebViewTapChild(handle, windowsApi) ?? child) !== tapChild)
      ) {
        return { accepted: false, reason: "target_closed" };
      }
      postTap(event.button === "primary" ? WM_LBUTTONUP : WM_RBUTTONUP, modifierKeys, lParam);
      return { accepted: true };
    }
    case "pointer.down": {
      const position = point(event.x, event.y);
      if (position === null) return { accepted: false, reason: "invalid_event" };
      const occluded = occlusionFailure(child, position);
      if (occluded) return { accepted: false, reason: occluded };
      releaseHeldPointer(windowsApi, child, held);
      const lParam = pointLParam(position.x, position.y);
      const modifierKeys = modifierKeyState(event);
      post(WM_MOUSEMOVE, modifierKeys, lParam);
      await delay(INPUT_MESSAGE_DELAY_MS);
      const reason = recheck();
      if (reason) return { accepted: false, reason };
      const occludedNow = occlusionFailure(child, position);
      if (occludedNow) return { accepted: false, reason: occludedNow };
      post(WM_LBUTTONDOWN, 1n | modifierKeys, lParam);
      held.current = { child, button: "primary", x: position.x, y: position.y };
      return { accepted: true };
    }
    case "pointer.move": {
      const position = point(event.x, event.y);
      if (position === null) return { accepted: false, reason: "invalid_event" };
      const occluded = occlusionFailure(child, position);
      if (occluded) return { accepted: false, reason: occluded };
      const pointer = held.current;
      const lParam = pointLParam(position.x, position.y);
      post(
        WM_MOUSEMOVE,
        (pointer === null ? 0n : pointer.button === "primary" ? 1n : 2n) | modifierKeyState(event),
        lParam,
      );
      if (pointer !== null) held.current = { ...pointer, x: position.x, y: position.y };
      return { accepted: true };
    }
    case "pointer.up": {
      const position = point(event.x, event.y);
      if (position === null) return { accepted: false, reason: "invalid_event" };
      const occluded = occlusionFailure(child, position);
      if (occluded) return { accepted: false, reason: occluded };
      const pointer = held.current;
      if (pointer === null) return { accepted: true };
      const lParam = pointLParam(position.x, position.y);
      const modifierKeys = modifierKeyState(event);
      post(WM_MOUSEMOVE, (pointer.button === "primary" ? 1n : 2n) | modifierKeys, lParam);
      await delay(INPUT_MESSAGE_DELAY_MS);
      if (!canRelease()) return { accepted: false, reason: "target_closed" };
      post(pointer.button === "primary" ? WM_LBUTTONUP : WM_RBUTTONUP, modifierKeys, lParam);
      held.current = null;
      return { accepted: true };
    }
    case "wheel": {
      if (event.deltaY === 0) return { accepted: false, reason: "invalid_event" };
      const position = point(event.x, event.y);
      if (position === null) return { accepted: false, reason: "invalid_event" };
      const screen = windowsApi.clientToScreen(child, position.x, position.y);
      if (screen === undefined) return { accepted: false, reason: "injection_failed" };
      let wheelScreen = screen;
      if (isScreenPointOccluded !== undefined) {
        const origin = windowsApi.clientToScreen(child, 0, 0);
        if (origin !== undefined) {
          wheelScreen = findUnoccludedWheelScreenPoint({
            anchor: screen,
            bounds: {
              left: origin.x,
              top: origin.y,
              right: origin.x + size.width - 1,
              bottom: origin.y + size.height - 1,
            },
            isOccluded: isScreenPointOccluded,
          });
        }
      }
      const wParam = (BigInt(event.deltaY & 0xffff) << 16n) | modifierKeyState(event);
      post(WM_MOUSEWHEEL, wParam, pointLParam(wheelScreen.x, wheelScreen.y));
      return { accepted: true };
    }
    case "text": {
      return deliverWindowPreviewText(
        event.text,
        recheck,
        (code) => post(WM_CHAR, BigInt(code), 1n),
        () => delay(INPUT_MESSAGE_DELAY_MS),
      );
    }
    case "key": {
      const key = windowPreviewKeyStrokes[event.key];
      const down = windowPreviewKeyDownLParam(key);
      const up = windowPreviewKeyUpLParam(key);
      if (!post(WM_KEYDOWN, BigInt(key.virtualKey), down))
        return { accepted: false, reason: "injection_failed" };
      await delay(INPUT_MESSAGE_DELAY_MS);
      const reason = recheck();
      if (reason) {
        if (canRelease()) post(WM_KEYUP, BigInt(key.virtualKey), up);
        return { accepted: false, reason };
      }
      // The Wails message loop translates WM_KEYDOWN into WM_CHAR. Posting both submits twice.
      if (!post(WM_KEYUP, BigInt(key.virtualKey), up))
        return { accepted: false, reason: "injection_failed" };
      return { accepted: true };
    }
  }
};
