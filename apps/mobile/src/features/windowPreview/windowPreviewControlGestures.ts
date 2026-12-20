import type { WindowPreviewGeometry, WindowPreviewInputEvent } from "@aicodev/contracts";

import {
  panWindowPreviewLocalView,
  WINDOW_PREVIEW_FIT_VIEW,
  windowPreviewLocalViewContentRect,
  zoomWindowPreviewLocalView,
  type WindowPreviewLocalView,
  type WindowPreviewContentRect,
} from "./windowPreviewLocalView";

export const WINDOW_PREVIEW_LONG_PRESS_MS = 550;
export const WINDOW_PREVIEW_TAP_SLOP_PX = 12;
export const WINDOW_PREVIEW_DOUBLE_TAP_MS = 300;
export const WINDOW_PREVIEW_DOUBLE_TAP_SLOP_PX = 24;
export const WINDOW_PREVIEW_DRAG_MOVE_INTERVAL_MS = 33;
export const WINDOW_PREVIEW_HOVER_MOVE_INTERVAL_MS = 33;
export const WINDOW_PREVIEW_SCROLL_STEP_PX = 22;
export const WINDOW_PREVIEW_SCROLL_DELTA_PER_STEP = 120;
export const WINDOW_PREVIEW_SCROLL_INTENT_SLOP_PX = 16;
export const WINDOW_PREVIEW_PINCH_DISTANCE_SLOP_PX = 12;
export const WINDOW_PREVIEW_PINCH_DISTANCE_RATIO_SLOP = 0.12;
export const WINDOW_PREVIEW_POINTER_DRAG_HOLD_MS = 180;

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
  readonly pointer?: true;
};
type MultiTouchState = {
  centroidX: number;
  centroidY: number;
  readonly startCentroidX: number;
  readonly startCentroidY: number;
  accumulatedY: number;
  readonly startDistance: number;
  readonly startView: WindowPreviewLocalView;
  mode: "undecided" | "scroll" | "pinch";
};

export interface WindowPreviewControlGestureEnv {
  readonly getLayout: () => WindowPreviewLayoutSize;
  readonly getGeometry: () => WindowPreviewGeometry;
  readonly onCursorChange?: (cursor: WindowPreviewNormalizedPoint) => void;
  readonly isDragMode: () => boolean;
  readonly getViewTransform?: () => WindowPreviewLocalView;
  readonly onLocalViewChange?: (view: WindowPreviewLocalView) => void;
  readonly send: (event: WindowPreviewInputEvent) => boolean;
  readonly now: () => number;
  readonly setTimeout: (callback: () => void, delayMs: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

export type WindowPreviewInputModifiers = {
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
};

export const NO_WINDOW_PREVIEW_INPUT_MODIFIERS: WindowPreviewInputModifiers = {
  shiftKey: false,
  ctrlKey: false,
};

export function withWindowPreviewInputModifiers(
  event: WindowPreviewInputEvent,
  modifiers: WindowPreviewInputModifiers,
): WindowPreviewInputEvent {
  if (event.kind === "text" || event.kind === "key") return event;
  const shiftKey = modifiers.shiftKey === true;
  const ctrlKey = modifiers.ctrlKey === true;
  if (!shiftKey && !ctrlKey) return event;
  return {
    ...event,
    ...(shiftKey ? { shiftKey: true } : {}),
    ...(ctrlKey ? { ctrlKey: true } : {}),
  };
}

export interface WindowPreviewControlGestures {
  readonly click: (button: "primary" | "secondary") => void;
  readonly scroll: (steps: number) => void;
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
  view: WindowPreviewLocalView = WINDOW_PREVIEW_FIT_VIEW,
): WindowPreviewNormalizedPoint | null {
  const content = windowPreviewLocalViewContentRect({ layout, geometry }, view);
  if (content === null) return null;
  const u = (x - content.left) / content.width;
  const v = (y - content.top) / content.height;
  if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || v < 0 || u >= 1 || v >= 1) {
    return null;
  }
  return { x: Math.min(1, Math.max(0, u)), y: Math.min(1, Math.max(0, v)) };
}

export const INITIAL_CURSOR = { x: 0.5, y: 0.5 };

// The arrow tip and the input target must stay on the visible part of the video.
export function moveWindowPreviewCursor(
  cursor: WindowPreviewNormalizedPoint,
  content: WindowPreviewContentRect,
  layout: WindowPreviewLayoutSize,
  dx = 0,
  dy = 0,
): WindowPreviewNormalizedPoint {
  const axis = (value: number, offset: number, length: number, limit: number, delta: number) => {
    const min = Math.max(0, -offset / length);
    const max = Math.max(min, (Math.min(length, limit - offset) - 0.5) / length);
    const clamp = (v: number) => Math.max(min, Math.min(max, v));
    return clamp(clamp(value) + delta / length);
  };
  return {
    x: axis(cursor.x, content.left, content.width, layout.width, dx),
    y: axis(cursor.y, content.top, content.height, layout.height, dy),
  };
}

export function createWindowPreviewControlGestures(
  env: WindowPreviewControlGestureEnv,
): WindowPreviewControlGestures {
  let single: SingleTouchState | null = null;
  let drag: DragState | null = null;
  let multi: MultiTouchState | null = null;
  let multiTouch = false;
  let longPressTimer: unknown = null;
  let lastPrimaryTap: { readonly x: number; readonly y: number; readonly ms: number } | null = null;
  let lastHoverSendMs = Number.NEGATIVE_INFINITY;

  const tapSlop = env.onCursorChange ? 3 : WINDOW_PREVIEW_TAP_SLOP_PX;
  let cursor = INITIAL_CURSOR;
  let previousTouch: WindowPreviewTouchPoint | null = null;
  const cursorAt = (dx = 0, dy = 0) => {
    const layout = env.getLayout();
    const content = windowPreviewLocalViewContentRect(
      { layout, geometry: env.getGeometry() },
      env.getViewTransform?.(),
    );
    if (!content) return null;
    return moveWindowPreviewCursor(cursor, content, layout, dx, dy);
  };
  const normalize = (x: number, y: number) =>
    env.onCursorChange
      ? cursorAt()
      : normalizeWindowPreviewTouch(
          x,
          y,
          env.getLayout(),
          env.getGeometry(),
          env.getViewTransform?.() ?? WINDOW_PREVIEW_FIT_VIEW,
        );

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
    multi = null;
    multiTouch = false;
    lastPrimaryTap = null;
    lastHoverSendMs = Number.NEGATIVE_INFINITY;
  };

  const sendPrimary = (
    point: WindowPreviewNormalizedPoint,
    touch: WindowPreviewNormalizedPoint,
  ) => {
    const ms = env.now();
    const previous = lastPrimaryTap;
    const at = env.onCursorChange ? point : touch;
    const double =
      previous !== null &&
      ms - previous.ms <= WINDOW_PREVIEW_DOUBLE_TAP_MS &&
      Math.hypot(at.x - previous.x, at.y - previous.y) <=
        (env.onCursorChange ? 0 : WINDOW_PREVIEW_DOUBLE_TAP_SLOP_PX);
    lastPrimaryTap = double ? null : { ...at, ms };
    env.send({
      kind: "pointer.tap",
      ...point,
      button: "primary",
      ...(double ? { clickCount: 2 as const } : {}),
    });
  };
  const startPointerDrag = (point: WindowPreviewTouchPoint, current: SingleTouchState) => {
    if (!env.onCursorChange || env.isDragMode() || drag !== null) return;
    if (env.now() - current.startMs < WINDOW_PREVIEW_POINTER_DRAG_HOLD_MS) return;
    const norm = normalize(point.x, point.y);
    if (norm === null || !env.send({ kind: "pointer.down", x: norm.x, y: norm.y })) return;
    lastPrimaryTap = null;
    drag = { lastNorm: norm, lastSendMs: Number.NEGATIVE_INFINITY, pointer: true };
  };
  const click = (button: "primary" | "secondary") => {
    const point = cursorAt();
    if (!env.onCursorChange || !point || drag || single || multiTouch) return;
    if (button === "primary") return sendPrimary(point, point);
    lastPrimaryTap = null;
    env.send({ kind: "pointer.tap", ...point, button });
  };
  const scroll = (steps: number) => {
    const point = cursorAt();
    if (!env.onCursorChange || !point || drag || single || multiTouch || !steps) return;
    lastPrimaryTap = null;
    env.send({
      kind: "wheel",
      ...point,
      deltaY: Math.max(-1200, Math.min(1200, steps * WINDOW_PREVIEW_SCROLL_DELTA_PER_STEP)),
    });
  };

  const grant = (touches: ReadonlyArray<WindowPreviewTouchPoint>) => {
    if (touches.length !== 1) return;
    const point = touches[0]!;
    clearLongPress();
    previousTouch = point;
    single = {
      startX: point.x,
      startY: point.y,
      startMs: env.now(),
      moved: false,
      longPressFired: false,
    };
    drag = null;
    multi = null;
    multiTouch = false;
    lastHoverSendMs = Number.NEGATIVE_INFINITY;
    if (env.isDragMode()) {
      lastPrimaryTap = null;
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
      if (Math.hypot(point.x - current.startX, point.y - current.startY) > tapSlop) {
        return;
      }
      const norm = normalize(point.x, point.y);
      if (norm === null) return;
      current.longPressFired = true;
      lastPrimaryTap = null;
      env.send({ kind: "pointer.tap", x: norm.x, y: norm.y, button: "secondary" });
    }, WINDOW_PREVIEW_LONG_PRESS_MS);
  };

  const moveCursor = (point: WindowPreviewTouchPoint) => {
    if (!env.onCursorChange || !previousTouch) return;
    const next = cursorAt(point.x - previousTouch.x, point.y - previousTouch.y);
    previousTouch = point;
    if (next && (next.x !== cursor.x || next.y !== cursor.y)) {
      cursor = next;
      env.onCursorChange(cursor);
    }
  };
  const move = (touches: ReadonlyArray<WindowPreviewTouchPoint>) => {
    if (touches.length >= 2) {
      if (!multiTouch) {
        multiTouch = true;
        lastPrimaryTap = null;
        clearLongPress();
        single = null;
        sendPointerUp();
      }
      const centroidX = touches.reduce((sum, touch) => sum + touch.x, 0) / touches.length;
      const centroidY = touches.reduce((sum, touch) => sum + touch.y, 0) / touches.length;
      if (multi === null) {
        multi = {
          centroidX,
          centroidY,
          startCentroidX: centroidX,
          startCentroidY: centroidY,
          accumulatedY: 0,
          startDistance: Math.max(
            1,
            Math.hypot(touches[0]!.x - touches[1]!.x, touches[0]!.y - touches[1]!.y),
          ),
          startView: env.getViewTransform?.() ?? WINDOW_PREVIEW_FIT_VIEW,
          mode: "undecided",
        };
        return;
      }
      multi.accumulatedY += centroidY - multi.centroidY;
      multi.centroidX = centroidX;
      multi.centroidY = centroidY;
      const currentDistance = Math.max(
        1,
        Math.hypot(touches[0]!.x - touches[1]!.x, touches[0]!.y - touches[1]!.y),
      );
      if (multi.mode === "undecided") {
        const distanceSlop = Math.max(
          WINDOW_PREVIEW_PINCH_DISTANCE_SLOP_PX,
          multi.startDistance * WINDOW_PREVIEW_PINCH_DISTANCE_RATIO_SLOP,
        );
        // Once the centroid clearly travels vertically, keep scrolling even if the two fingers
        // drift apart unevenly; only a distance change without scroll intent starts a pinch.
        if (Math.abs(multi.accumulatedY) >= WINDOW_PREVIEW_SCROLL_INTENT_SLOP_PX) {
          multi.mode = "scroll";
        } else if (Math.abs(currentDistance - multi.startDistance) > distanceSlop) {
          multi.mode = "pinch";
        }
      }
      if (multi.mode === "pinch") {
        const viewport = { layout: env.getLayout(), geometry: env.getGeometry() };
        const zoomed = zoomWindowPreviewLocalView(
          viewport,
          multi.startView,
          multi.startView.scale * (currentDistance / multi.startDistance),
          { x: multi.startCentroidX, y: multi.startCentroidY },
        );
        env.onLocalViewChange?.(
          panWindowPreviewLocalView(
            viewport,
            zoomed,
            centroidX - multi.startCentroidX,
            centroidY - multi.startCentroidY,
          ),
        );
        return;
      }
      if (multi.mode === "scroll") {
        const steps = Math.trunc(multi.accumulatedY / WINDOW_PREVIEW_SCROLL_STEP_PX);
        if (steps === 0) return;
        multi.accumulatedY -= steps * WINDOW_PREVIEW_SCROLL_STEP_PX;
        const deltaY = Math.max(
          -1200,
          Math.min(1200, steps * WINDOW_PREVIEW_SCROLL_DELTA_PER_STEP),
        );
        const norm = normalize(centroidX, centroidY);
        if (norm !== null) {
          env.send({ kind: "wheel", x: norm.x, y: norm.y, deltaY });
        }
      }
      return;
    }
    if (touches.length !== 1) return;
    multi = null;
    if (multiTouch) return;
    const point = touches[0]!;
    const current = single;
    if (
      current !== null &&
      !current.moved &&
      !current.longPressFired &&
      Math.hypot(point.x - current.startX, point.y - current.startY) > tapSlop
    ) {
      current.moved = true;
      clearLongPress();
      startPointerDrag(point, current);
    }
    if (current?.moved || drag) moveCursor(point);
    if (drag === null) {
      // A moved single touch without an armed drag hovers the remote pointer with buttonless
      // pointer.move; the tap is already cancelled once moved.
      if (current?.moved && !env.isDragMode()) {
        const norm = normalize(point.x, point.y);
        if (norm !== null) {
          const now = env.now();
          if (now - lastHoverSendMs >= WINDOW_PREVIEW_HOVER_MOVE_INTERVAL_MS) {
            if (env.send({ kind: "pointer.move", x: norm.x, y: norm.y })) {
              lastHoverSendMs = now;
            }
          }
        }
      }
      return;
    }
    if (drag.pointer !== true && !env.isDragMode()) {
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
    if (env.onCursorChange && changed && !cancelled && single && !single.longPressFired) {
      if (Math.hypot(changed.x - single.startX, changed.y - single.startY) > tapSlop)
        single.moved = true;
      if (single.moved || drag) moveCursor(changed);
    }
    if (drag !== null) {
      const norm = changed === null ? null : normalize(changed.x, changed.y);
      const finalNorm = norm ?? drag.lastNorm;
      drag = null;
      if (finalNorm !== null) {
        env.send({ kind: "pointer.up", x: finalNorm.x, y: finalNorm.y });
      }
      single = null;
      multi = null;
      multiTouch = false;
      return;
    }
    if (env.isDragMode()) {
      single = null;
      multi = null;
      multiTouch = false;
      lastPrimaryTap = null;
      return;
    }
    const current = single;
    let handledTap = false;
    if (!cancelled && current !== null && !current.longPressFired && !multiTouch) {
      const endX = changed?.x ?? current.startX;
      const endY = changed?.y ?? current.startY;
      const moved = Math.hypot(endX - current.startX, endY - current.startY) > tapSlop;
      const elapsed = env.now() - current.startMs;
      if (env.onCursorChange && current.moved) {
        const final = cursorAt();
        if (final) env.send({ kind: "pointer.move", ...final });
      } else if (!moved && elapsed < WINDOW_PREVIEW_LONG_PRESS_MS) {
        const norm = normalize(endX, endY) ?? normalize(current.startX, current.startY);
        if (norm !== null) {
          handledTap = true;
          sendPrimary(norm, { x: endX, y: endY });
        }
      }
    }
    if (!handledTap) lastPrimaryTap = null;
    single = null;
    drag = null;
    multi = null;
    multiTouch = false;
  };

  return { grant, move, release, clear, click, scroll };
}
