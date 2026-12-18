import type { WindowPreviewGeometry, WindowPreviewInputEvent } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef } from "react";
import { View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";

const LONG_PRESS_MS = 550;
const TAP_SLOP_PX = 12;
const DRAG_MOVE_INTERVAL_MS = 33;
const SCROLL_STEP_PX = 22;
const SCROLL_DELTA_PER_STEP = 120;

type TouchPoint = { readonly x: number; readonly y: number; readonly id: number };
type NormalizedPoint = { readonly x: number; readonly y: number };
type SingleTouchState = {
  readonly startX: number;
  readonly startY: number;
  readonly startMs: number;
  moved: boolean;
  longPressFired: boolean;
};
type DragState = {
  lastNorm: NormalizedPoint | null;
  lastSendMs: number;
};
type ScrollState = {
  centroidX: number;
  centroidY: number;
  accumulatedY: number;
};

export interface WindowPreviewControlLayerProps {
  readonly geometry: WindowPreviewGeometry;
  readonly dragMode: boolean;
  readonly accessibilityLabel: string;
  readonly send: (event: WindowPreviewInputEvent) => boolean;
}

export function WindowPreviewControlLayer(props: WindowPreviewControlLayerProps) {
  const { geometry, dragMode, accessibilityLabel, send } = props;
  const layoutRef = useRef({ width: 0, height: 0 });
  const geometryRef = useRef(geometry);
  const sendRef = useRef(send);
  const dragModeRef = useRef(dragMode);
  const singleRef = useRef<SingleTouchState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const scrollRef = useRef<ScrollState | null>(null);
  const multiTouchRef = useRef(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const normalize = (x: number, y: number): NormalizedPoint | null => {
    const { width, height } = layoutRef.current;
    const { widthPx, heightPx } = geometryRef.current;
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
  };

  const sendPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.lastNorm !== null && drag?.lastNorm !== undefined) {
      sendRef.current({ kind: "pointer.up", x: drag.lastNorm.x, y: drag.lastNorm.y });
    }
  };

  function clearGesture() {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    sendPointerUp();
    singleRef.current = null;
    scrollRef.current = null;
    multiTouchRef.current = false;
  }

  const finishOnUnmount = useEffectEvent(() => {
    clearGesture();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps native responder callbacks on the current target geometry and mode while a gesture is in flight
  useEffect(() => {
    geometryRef.current = geometry;
    sendRef.current = send;
    dragModeRef.current = dragMode;
  }, [geometry, send, dragMode]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases a held pointer and timers when the control layer unmounts
  useEffect(() => () => finishOnUnmount(), []);

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    layoutRef.current = { width, height };
  };

  const onGrant = (event: GestureResponderEvent) => {
    const touches = readTouches(event);
    if (touches.length !== 1) return;
    const point = touches[0]!;
    clearLongPress();
    singleRef.current = {
      startX: point.x,
      startY: point.y,
      startMs: Date.now(),
      moved: false,
      longPressFired: false,
    };
    dragRef.current = null;
    scrollRef.current = null;
    multiTouchRef.current = false;
    if (dragModeRef.current) {
      const norm = normalize(point.x, point.y);
      if (norm !== null && sendRef.current({ kind: "pointer.down", x: norm.x, y: norm.y })) {
        dragRef.current = { lastNorm: norm, lastSendMs: Date.now() };
      }
      return;
    }
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      const single = singleRef.current;
      if (single === null || single.longPressFired || multiTouchRef.current) return;
      if (Math.hypot(point.x - single.startX, point.y - single.startY) > TAP_SLOP_PX) return;
      const norm = normalize(point.x, point.y);
      if (norm === null) return;
      single.longPressFired = true;
      sendRef.current({ kind: "pointer.tap", x: norm.x, y: norm.y, button: "secondary" });
    }, LONG_PRESS_MS);
  };

  const onMove = (event: GestureResponderEvent) => {
    const touches = readTouches(event);
    if (touches.length >= 2) {
      if (!multiTouchRef.current) {
        multiTouchRef.current = true;
        clearLongPress();
        singleRef.current = null;
        sendPointerUp();
      }
      const centroidX = touches.reduce((sum, touch) => sum + touch.x, 0) / touches.length;
      const centroidY = touches.reduce((sum, touch) => sum + touch.y, 0) / touches.length;
      if (scrollRef.current === null) {
        scrollRef.current = { centroidX, centroidY, accumulatedY: 0 };
        return;
      }
      const scroll = scrollRef.current;
      scroll.accumulatedY += centroidY - scroll.centroidY;
      scroll.centroidX = centroidX;
      scroll.centroidY = centroidY;
      const steps = Math.trunc(scroll.accumulatedY / SCROLL_STEP_PX);
      if (steps === 0) return;
      scroll.accumulatedY -= steps * SCROLL_STEP_PX;
      const deltaY = Math.max(-1200, Math.min(1200, steps * SCROLL_DELTA_PER_STEP));
      const norm = normalize(centroidX, centroidY);
      if (norm !== null) {
        sendRef.current({ kind: "wheel", x: norm.x, y: norm.y, deltaY });
      }
      return;
    }
    if (touches.length !== 1) return;
    scrollRef.current = null;
    if (multiTouchRef.current) return;
    const point = touches[0]!;
    const single = singleRef.current;
    if (single !== null && !single.longPressFired) {
      if (Math.hypot(point.x - single.startX, point.y - single.startY) > TAP_SLOP_PX) {
        single.moved = true;
        clearLongPress();
      }
    }
    const drag = dragRef.current;
    if (drag === null) return;
    if (!dragModeRef.current) {
      sendPointerUp();
      singleRef.current = null;
      return;
    }
    const norm = normalize(point.x, point.y);
    if (norm === null) return;
    const now = Date.now();
    if (now - drag.lastSendMs < DRAG_MOVE_INTERVAL_MS) {
      drag.lastNorm = norm;
      return;
    }
    if (sendRef.current({ kind: "pointer.move", x: norm.x, y: norm.y })) {
      drag.lastNorm = norm;
      drag.lastSendMs = now;
    }
  };

  const onRelease = (event: GestureResponderEvent, cancelled: boolean) => {
    clearLongPress();
    const changed = changedPoint(event);
    const drag = dragRef.current;
    if (drag !== null) {
      const norm = changed === null ? null : normalize(changed.x, changed.y);
      const finalNorm = norm ?? drag.lastNorm;
      dragRef.current = null;
      if (finalNorm !== null && finalNorm !== undefined) {
        sendRef.current({ kind: "pointer.up", x: finalNorm.x, y: finalNorm.y });
      }
      singleRef.current = null;
      scrollRef.current = null;
      multiTouchRef.current = false;
      return;
    }
    if (dragModeRef.current) {
      singleRef.current = null;
      scrollRef.current = null;
      multiTouchRef.current = false;
      return;
    }
    const single = singleRef.current;
    if (!cancelled && single !== null && !single.longPressFired && !multiTouchRef.current) {
      const end = changed;
      const endX = end?.x ?? single.startX;
      const endY = end?.y ?? single.startY;
      const moved = Math.hypot(endX - single.startX, endY - single.startY) > TAP_SLOP_PX;
      const elapsed = Date.now() - single.startMs;
      if (!moved && elapsed < LONG_PRESS_MS) {
        const norm = normalize(endX, endY) ?? normalize(single.startX, single.startY);
        if (norm !== null) {
          sendRef.current({ kind: "pointer.tap", x: norm.x, y: norm.y, button: "primary" });
        }
      }
    }
    singleRef.current = null;
    dragRef.current = null;
    scrollRef.current = null;
    multiTouchRef.current = false;
  };

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      onLayout={onLayout}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={onGrant}
      onResponderMove={onMove}
      onResponderRelease={(event) => onRelease(event, false)}
      onResponderTerminate={(event) => onRelease(event, true)}
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
    />
  );
}

function readTouches(event: GestureResponderEvent): TouchPoint[] {
  return event.nativeEvent.touches.map((touch) => ({
    x: touch.pageX,
    y: touch.pageY,
    id: touch.identifier,
  }));
}

function changedPoint(event: GestureResponderEvent): TouchPoint | null {
  const changed = event.nativeEvent.changedTouches;
  const touch =
    changed !== undefined && changed.length > 0 ? changed[changed.length - 1] : undefined;
  if (touch !== undefined) {
    return { x: touch.pageX, y: touch.pageY, id: touch.identifier };
  }
  if (Number.isFinite(event.nativeEvent.pageX) && Number.isFinite(event.nativeEvent.pageY)) {
    return { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY, id: 0 };
  }
  return null;
}
