import { useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import type { EdgeInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { SymbolView } from "../../components/ui/AppSymbol";
import { windowPreviewTouchPoint } from "./windowPreviewLocalView";

type Point = { x: number; y: number };

export function WindowPreviewHandle(props: {
  readonly hidden: boolean;
  readonly label: string;
  readonly tools: string;
  readonly status: ReactNode;
  readonly onOpen: () => void;
  readonly rotatedHeight: number | undefined;
  readonly width: number;
  readonly height: number;
  readonly insets: EdgeInsets;
}) {
  const [position, setPosition] = useState<Point | null>(null);
  const [size, setSize] = useState({ width: 56, height: 56 });
  const gesture = useRef<{ start: Point; origin: Point; moved: boolean } | null>(null);
  if (props.hidden) return null;
  const maxX = props.width - props.insets.right - size.width - 8;
  const maxY = props.height - Math.max(props.insets.bottom, 12) - size.height;
  const left = Math.max(props.insets.left + 8, Math.min(maxX, position?.x ?? maxX));
  const top = Math.max(props.insets.top + 8, Math.min(maxY, position?.y ?? maxY));
  return (
    <View
      className="absolute"
      style={{ left, top }}
      accessible
      accessibilityRole="button"
      accessibilityLabel={[props.label, props.tools].filter(Boolean).join(", ")}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={() => props.onOpen()}
      onLayout={({ nativeEvent: { layout } }) =>
        setSize({ width: layout.width, height: layout.height })
      }
      onStartShouldSetResponder={() => true}
      onResponderGrant={({ nativeEvent }) => {
        gesture.current = {
          start: windowPreviewTouchPoint(nativeEvent, props.rotatedHeight),
          origin: { x: left, y: top },
          moved: false,
        };
      }}
      onResponderMove={({ nativeEvent }) => {
        const drag = gesture.current;
        if (!drag) return;
        const point = windowPreviewTouchPoint(nativeEvent, props.rotatedHeight);
        const dx = point.x - drag.start.x;
        const dy = point.y - drag.start.y;
        if (!drag.moved && Math.hypot(dx, dy) < 6) return;
        drag.moved = true;
        setPosition({ x: drag.origin.x + dx, y: drag.origin.y + dy });
      }}
      onResponderRelease={() => {
        if (gesture.current && !gesture.current.moved) props.onOpen();
        gesture.current = null;
      }}
      onResponderTerminate={() => {
        gesture.current = null;
      }}
    >
      <GlassSurface
        pointerEvents="none"
        className="min-h-14 min-w-14 flex-row items-center justify-center gap-2 px-3"
      >
        {props.tools ? (
          <AppText className="text-xs font-aicodev-medium text-primary-text">{props.tools}</AppText>
        ) : null}
        <SymbolView name="ellipsis" size={22} tintColorClassName="accent-icon" type="monochrome" />
        <View className="absolute right-2 top-2">{props.status}</View>
      </GlassSurface>
    </View>
  );
}
