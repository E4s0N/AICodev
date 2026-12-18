import type { WindowPreviewGeometry, WindowPreviewInputEvent } from "@t3tools/contracts";

export const WINDOW_PREVIEW_LONG_PRESS_MS = 550;
export const WINDOW_PREVIEW_TAP_SLOP_PX = 12;
export const WINDOW_PREVIEW_DRAG_MOVE_INTERVAL_MS = 33;
export const WINDOW_PREVIEW_SCROLL_STEP_PX = 22;
export const WINDOW_PREVIEW_SCROLL_DELTA_PER_STEP = 120;

export type WindowPreviewLayoutSize = { readonly width: number; readonly height: number };
export type WindowPreviewTouchPoint = {
  readonly x: number;
  readonly y: number;
  readonly id: number;
};
export type WindowPreviewNormalizedPoint = { readonly x: number; readonly y: number };

type SingleTouchState = {
  readonly startX: number;
  readonly startY: number;
  readonly startMs: number;
  moved: boolean;
  longPressFired: boolean;
};
type DragState = {
  lastNorm: WindowPreviewNormalizedPoint | null;
  lastSendMs: number;
};
type ScrollState = {
  centroidX: number;
  centroidY: number;
  accumulatedY: number;
};

export interface WindowPreviewControlGestureEnv {
  readonly getLayout: () => WindowPreviewLayoutSize;
  readonly getGeometry: () => WindowPreviewGeometry;
  readonly isDragMode: () => boolean;
  readonly send: (event: WindowPreviewInputEvent) => boolean;
  readonly now: () => number;
  readonly setTimeout: (callback: () => void, delayMs: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

export interface WindowPreviewControlGestures {
  readonly grant: (touches: ReadonlyArray<WindowPreviewTouchPoint>) => void;
  readonly move: (touches: ReadonlyArray<WindowPreviewTouchPoint>) => void;
  readonly release: (changed: WindowPreviewTouchPoint | null, cancelled: boolean) => void;
  readonly clear: () => void;
}

export function normalizeWindowPreviewTouch(
  x: number,
  y: number,
  layout: WindowPreviewLayoutSize,
  geometry: WindowPreviewGeometry,
): WindowPreviewNormalizedPoint | null {
  const { width, height } = layout;
  const { widthPx, heightPx } = geometry;
  if (width <= 0 || height <= 0 || widthPx <= 0 || heightPx <= 0) return null;
  const scale = Math.min(width / widthPx, height / heightPx);
  const contentWidth = widthPx * scale;
  const contentHeight = heightPx * scale;
  const left = (width - contentWidth) / 2;
  const top = (height - contentHeight) / 2;
  const u = (x - left) / contentWidth;
  const v = (y - top) / contentHeight;
  if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || v < 0 || u >= 1 || v >= 1) {
    return null;
  }
  return { x: Math.min(1, Math.max(0, u)), y: Math.min(1, Math.max(0, v)) };
}

export function createWindowPreviewControlGestures(
  env: WindowPreviewControlGestureEnv,
): WindowPreviewControlGestures {
  let single: SingleTouchState | null = null;
  let drag: DragState | null = null;
  let scroll: ScrollState | null = null;
  let multiTouch = false;
  let longPressTimer: unknown = null;

  const normalize = (x: number, y: number) =>
    normalizeWindowPreviewTouch(x, y, env.getLayout(), env.getGeometry());

  const clearLongPress = () => {
    if (longPressTimer === null) return;
    env.clearTimeout(longPressTimer);
    longPressTimer = null;
  };

  const sendPointerUp = () => {
    const current = drag;
    drag = null;
    if (current?.lastNorm !== null && current?.lastNorm !== undefined) {
      env.send({ kind: "pointer.up", x: current.lastNorm.x, y: current.lastNorm.y });
    }
  };

  const clear = () => {
    clearLongPress();
    sendPointerUp();
    single = null;
    scroll = null;
    multiTouch = false;
  };

  const grant = (touches: ReadonlyArray<WindowPreviewTouchPoint>) => {
    if (touches.length !== 1) return;
    const point = touches[0]!;
    clearLongPress();
    single = {
      startX: point.x,
      startY: point.y,
      startMs: env.now(),
      moved: false,
      longPressFired: false,
    };
    drag = null;
    scroll = null;
    multiTouch = false;
    if (env.isDragMode()) {
      const norm = normalize(point.x, point.y);
      if (norm !== null && env.send({ kind: "pointer.down", x: norm.x, y: norm.y })) {
        drag = { lastNorm: norm, lastSendMs: env.now() };
      }
      return;
    }
    longPressTimer = env.setTimeout(() => {
      longPressTimer = null;
      const current = single;
      if (current === null || current.longPressFired || multiTouch) return;
      if (
        Math.hypot(point.x - current.startX, point.y - current.startY) > WINDOW_PREVIEW_TAP_SLOP_PX
      ) {
        return;
      }
      const norm = normalize(point.x, point.y);
      if (norm === null) return;
      current.longPressFired = true;
      env.send({ kind: "pointer.tap", x: norm.x, y: norm.y, button: "secondary" });
    }, WINDOW_PREVIEW_LONG_PRESS_MS);
  };

  const move = (touches: ReadonlyArray<WindowPreviewTouchPoint>) => {
    if (touches.length >= 2) {
      if (!multiTouch) {
        multiTouch = true;
        clearLongPress();
        single = null;
        sendPointerUp();
      }
      const centroidX = touches.reduce((sum, touch) => sum + touch.x, 0) / touches.length;
      const centroidY = touches.reduce((sum, touch) => sum + touch.y, 0) / touches.length;
      if (scroll === null) {
        scroll = { centroidX, centroidY, accumulatedY: 0 };
        return;
      }
      scroll.accumulatedY += centroidY - scroll.centroidY;
      scroll.centroidX = centroidX;
      scroll.centroidY = centroidY;
      const steps = Math.trunc(scroll.accumulatedY / WINDOW_PREVIEW_SCROLL_STEP_PX);
      if (steps === 0) return;
      scroll.accumulatedY -= steps * WINDOW_PREVIEW_SCROLL_STEP_PX;
      const deltaY = Math.max(-1200, Math.min(1200, steps * WINDOW_PREVIEW_SCROLL_DELTA_PER_STEP));
      const norm = normalize(centroidX, centroidY);
      if (norm !== null) {
        env.send({ kind: "wheel", x: norm.x, y: norm.y, deltaY });
      }
      return;
    }
    if (touches.length !== 1) return;
    scroll = null;
    if (multiTouch) return;
    const point = touches[0]!;
    const current = single;
    if (current !== null && !current.longPressFired) {
      if (
        Math.hypot(point.x - current.startX, point.y - current.startY) > WINDOW_PREVIEW_TAP_SLOP_PX
      ) {
        current.moved = true;
        clearLongPress();
      }
    }
    if (drag === null) return;
    if (!env.isDragMode()) {
      sendPointerUp();
      single = null;
      return;
    }
    const norm = normalize(point.x, point.y);
    if (norm === null) return;
    const now = env.now();
    if (now - drag.lastSendMs < WINDOW_PREVIEW_DRAG_MOVE_INTERVAL_MS) {
      drag.lastNorm = norm;
      return;
    }
    if (env.send({ kind: "pointer.move", x: norm.x, y: norm.y })) {
      drag.lastNorm = norm;
      drag.lastSendMs = now;
    }
  };

  const release = (changed: WindowPreviewTouchPoint | null, cancelled: boolean) => {
    clearLongPress();
    if (drag !== null) {
      const norm = changed === null ? null : normalize(changed.x, changed.y);
      const finalNorm = norm ?? drag.lastNorm;
      drag = null;
      if (finalNorm !== null) {
        env.send({ kind: "pointer.up", x: finalNorm.x, y: finalNorm.y });
      }
      single = null;
      scroll = null;
      multiTouch = false;
      return;
    }
    if (env.isDragMode()) {
      single = null;
      scroll = null;
      multiTouch = false;
      return;
    }
    const current = single;
    if (!cancelled && current !== null && !current.longPressFired && !multiTouch) {
      const endX = changed?.x ?? current.startX;
      const endY = changed?.y ?? current.startY;
      const moved =
        Math.hypot(endX - current.startX, endY - current.startY) > WINDOW_PREVIEW_TAP_SLOP_PX;
      const elapsed = env.now() - current.startMs;
      if (!moved && elapsed < WINDOW_PREVIEW_LONG_PRESS_MS) {
        const norm = normalize(endX, endY) ?? normalize(current.startX, current.startY);
        if (norm !== null) {
          env.send({ kind: "pointer.tap", x: norm.x, y: norm.y, button: "primary" });
        }
      }
    }
    single = null;
    drag = null;
    scroll = null;
    multiTouch = false;
  };

  return { grant, move, release, clear };
}
