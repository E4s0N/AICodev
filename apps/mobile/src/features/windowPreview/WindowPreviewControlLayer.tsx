import type { WindowPreviewGeometry, WindowPreviewInputEvent } from "@t3tools/contracts";
import { useEffect, useRef } from "react";
import { View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";

import {
  createWindowPreviewControlGestures,
  NO_WINDOW_PREVIEW_INPUT_MODIFIERS,
  withWindowPreviewInputModifiers,
  type WindowPreviewControlGestures,
  type WindowPreviewInputModifiers,
  type WindowPreviewTouchPoint,
} from "./windowPreviewControlGestures";
import {
  WINDOW_PREVIEW_FIT_VIEW,
  type WindowPreviewLayoutSize,
  type WindowPreviewLocalView,
} from "./windowPreviewLocalView";

export interface WindowPreviewControlLayerProps {
  readonly geometry: WindowPreviewGeometry;
  readonly dragMode: boolean;
  readonly modifiers?: WindowPreviewInputModifiers;
  readonly viewTransform?: WindowPreviewLocalView;
  readonly accessibilityLabel: string;
  readonly onLayoutSize?: (layout: WindowPreviewLayoutSize) => void;
  readonly onViewChange?: (view: WindowPreviewLocalView) => void;
  readonly send: (event: WindowPreviewInputEvent) => boolean;
}

export function WindowPreviewControlLayer(props: WindowPreviewControlLayerProps) {
  const {
    geometry,
    dragMode,
    modifiers = NO_WINDOW_PREVIEW_INPUT_MODIFIERS,
    viewTransform = WINDOW_PREVIEW_FIT_VIEW,
    accessibilityLabel,
    onLayoutSize,
    onViewChange,
    send,
  } = props;
  const layoutRef = useRef({ width: 0, height: 0 });
  const geometryRef = useRef(geometry);
  const sendRef = useRef(send);
  const dragModeRef = useRef(dragMode);
  const modifiersRef = useRef(modifiers);
  const viewTransformRef = useRef(viewTransform);
  const onViewChangeRef = useRef(onViewChange);
  const gesturesRef = useRef<WindowPreviewControlGestures | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps native responder callbacks on the current target geometry and mode while a gesture is in flight
  useEffect(() => {
    geometryRef.current = geometry;
    sendRef.current = send;
    dragModeRef.current = dragMode;
    modifiersRef.current = modifiers;
    viewTransformRef.current = viewTransform;
    onViewChangeRef.current = onViewChange;
  }, [geometry, send, dragMode, modifiers, viewTransform, onViewChange]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- creates one gesture controller per mounted layer and clears held input on unmount
  useEffect(() => {
    const gestures = createWindowPreviewControlGestures({
      getLayout: () => layoutRef.current,
      getGeometry: () => geometryRef.current,
      isDragMode: () => dragModeRef.current,
      getViewTransform: () => viewTransformRef.current,
      onLocalViewChange: (view) => onViewChangeRef.current?.(view),
      send: (event) =>
        sendRef.current(withWindowPreviewInputModifiers(event, modifiersRef.current)),
      now: () => Date.now(),
      setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    });
    gesturesRef.current = gestures;
    return () => {
      gestures.clear();
      if (gesturesRef.current === gestures) gesturesRef.current = null;
    };
  }, []);

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    layoutRef.current = { width, height };
    onLayoutSize?.({ width, height });
  };

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      onLayout={onLayout}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => gesturesRef.current?.grant(readTouches(event))}
      onResponderMove={(event) => gesturesRef.current?.move(readTouches(event))}
      onResponderRelease={(event) => gesturesRef.current?.release(changedPoint(event), false)}
      onResponderTerminate={(event) => gesturesRef.current?.release(changedPoint(event), true)}
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
    />
  );
}

function readTouches(event: GestureResponderEvent): WindowPreviewTouchPoint[] {
  return event.nativeEvent.touches.map((touch) => ({
    x: touch.pageX,
    y: touch.pageY,
    id: touch.identifier,
  }));
}

function changedPoint(event: GestureResponderEvent): WindowPreviewTouchPoint | null {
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
