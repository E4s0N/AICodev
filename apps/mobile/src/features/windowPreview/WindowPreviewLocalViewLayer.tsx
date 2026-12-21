import { useEffect, useRef } from "react";
import { View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";

import {
  panWindowPreviewLocalView,
  zoomWindowPreviewLocalView,
  windowPreviewTouchPoint,
  type WindowPreviewLayoutSize,
  type WindowPreviewLocalView,
  type WindowPreviewLocalViewport,
} from "./windowPreviewLocalView";

export interface WindowPreviewLocalViewLayerProps {
  readonly viewport: WindowPreviewLocalViewport | null;
  readonly view: WindowPreviewLocalView;
  readonly rotatedHeight?: number;
  readonly accessibilityLabel: string;
  readonly onLayoutSize: (layout: WindowPreviewLayoutSize) => void;
  readonly onViewChange: (view: WindowPreviewLocalView) => void;
}

interface TouchPoint {
  readonly x: number;
  readonly y: number;
}

type GestureAnchor =
  | {
      readonly mode: "pan";
      readonly startView: WindowPreviewLocalView;
      readonly startX: number;
      readonly startY: number;
    }
  | {
      readonly mode: "pinch";
      readonly startView: WindowPreviewLocalView;
      readonly startMidX: number;
      readonly startMidY: number;
      readonly startDistance: number;
    };

const midpoint = (touches: ReadonlyArray<TouchPoint>): TouchPoint => ({
  x: touches.reduce((sum, touch) => sum + touch.x, 0) / touches.length,
  y: touches.reduce((sum, touch) => sum + touch.y, 0) / touches.length,
});

const distance = (first: TouchPoint, second: TouchPoint): number =>
  Math.hypot(first.x - second.x, first.y - second.y);

export function WindowPreviewLocalViewLayer(props: WindowPreviewLocalViewLayerProps) {
  const { viewport, view, accessibilityLabel, onLayoutSize, onViewChange } = props;
  const viewportRef = useRef(viewport);
  const viewRef = useRef(view);
  const onViewChangeRef = useRef(onViewChange);
  const onLayoutSizeRef = useRef(onLayoutSize);
  const anchorRef = useRef<GestureAnchor | null>(null);

  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- keeps native gesture callbacks on the latest clamped local view and viewport while touches are active
  useEffect(() => {
    viewportRef.current = viewport;
    viewRef.current = view;
    onViewChangeRef.current = onViewChange;
    onLayoutSizeRef.current = onLayoutSize;
  }, [viewport, view, onViewChange, onLayoutSize]);

  const apply = (next: WindowPreviewLocalView) => {
    viewRef.current = next;
    onViewChangeRef.current(next);
  };

  const startGesture = (touches: ReadonlyArray<TouchPoint>): GestureAnchor | null => {
    if (touches.length >= 2) {
      const mid = midpoint(touches);
      return {
        mode: "pinch",
        startView: viewRef.current,
        startMidX: mid.x,
        startMidY: mid.y,
        startDistance: Math.max(1, distance(touches[0]!, touches[1]!)),
      };
    }
    const point = touches[0];
    if (point === undefined) return null;
    return {
      mode: "pan",
      startView: viewRef.current,
      startX: point.x,
      startY: point.y,
    };
  };

  const handleMove = (event: GestureResponderEvent) => {
    const currentViewport = viewportRef.current;
    if (currentViewport === null) return;
    const touches = readTouches(event, props.rotatedHeight);
    if (touches.length === 0) return;
    const wantMode = touches.length >= 2 ? "pinch" : "pan";
    if (anchorRef.current === null || anchorRef.current.mode !== wantMode) {
      anchorRef.current = startGesture(touches);
      return;
    }
    const anchor = anchorRef.current;
    if (anchor.mode === "pinch") {
      if (touches.length < 2) return;
      const mid = midpoint(touches);
      const nextScale =
        anchor.startView.scale * (distance(touches[0]!, touches[1]!) / anchor.startDistance);
      const zoomed = zoomWindowPreviewLocalView(currentViewport, anchor.startView, nextScale, {
        x: anchor.startMidX,
        y: anchor.startMidY,
      });
      apply(
        panWindowPreviewLocalView(
          currentViewport,
          zoomed,
          mid.x - anchor.startMidX,
          mid.y - anchor.startMidY,
        ),
      );
      return;
    }
    const point = touches[0]!;
    apply(
      panWindowPreviewLocalView(
        currentViewport,
        anchor.startView,
        point.x - anchor.startX,
        point.y - anchor.startY,
      ),
    );
  };

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    onLayoutSizeRef.current({ width, height });
  };

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      onLayout={onLayout}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => {
        anchorRef.current = startGesture(readTouches(event, props.rotatedHeight));
      }}
      onResponderMove={handleMove}
      onResponderRelease={() => {
        anchorRef.current = null;
      }}
      onResponderTerminate={() => {
        anchorRef.current = null;
      }}
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
    />
  );
}

function readTouches(event: GestureResponderEvent, rotatedHeight?: number): TouchPoint[] {
  return event.nativeEvent.touches.map((touch) => windowPreviewTouchPoint(touch, rotatedHeight));
}
