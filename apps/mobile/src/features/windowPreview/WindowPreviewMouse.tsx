import { useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { AppText } from "../../components/ui/AppText";
import { windowPreviewLabels } from "./window-preview-copy";
import { WINDOW_PREVIEW_SCROLL_STEP_PX } from "./windowPreviewControlGestures";
import { windowPreviewTouchPoint, type WindowPreviewLayoutSize } from "./windowPreviewLocalView";

const WIDTH = 140;
const HEIGHT = 106;

export function WindowPreviewCursor({ x, y }: { readonly x: number; readonly y: number }) {
  return (
    <View pointerEvents="none" className="absolute" style={{ left: x - 3, top: y - 3 }}>
      <Svg width={27} height={32} viewBox="0 0 27 32">
        <Path
          d="M3 3 L23 17 L14 18 L19 27 L14 30 L9 20 L3 26 Z"
          fill="#101827"
          stroke="white"
          strokeWidth={2.4}
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

export function WindowPreviewMouse(props: {
  readonly layout: WindowPreviewLayoutSize;
  readonly rotatedHeight: number | undefined;
  readonly click: (button: "primary" | "secondary") => void;
  readonly scroll: (steps: number) => void;
}) {
  const m = useMessages();
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const grip = useRef<{ x: number; y: number } | null>(null);
  const wheel = useRef<number | null>(null);
  const { width, height } = props.layout;
  const clamp = (v: number, limit: number) => Math.max(8, Math.min(v, limit - 8));
  const left = clamp(position?.x ?? width - WIDTH - 8, width - WIDTH);
  const top = clamp(
    position?.y ?? (height > width ? height - HEIGHT - 96 : (height - HEIGHT) / 2),
    height - HEIGHT - 78,
  );
  const button = (side: "primary" | "secondary") => {
    const label = m(
      side === "primary" ? windowPreviewLabels.mouseLeft : windowPreviewLabels.mouseRight,
    );
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => props.click(side)}
        className="flex-1 items-center justify-center bg-white/10 active:bg-blue-500"
      >
        <AppText
          numberOfLines={1}
          adjustsFontSizeToFit
          className="px-1 text-sm font-aicodev-medium text-white"
        >
          {label}
        </AppText>
      </Pressable>
    );
  };
  return (
    <View
      className="absolute overflow-hidden rounded-[32px] border border-white/30 bg-[#151925]"
      style={{ left, top, width: WIDTH, height: HEIGHT }}
    >
      <View className="h-16 flex-row">
        {button("primary")}
        <View
          accessible
          accessibilityLabel={m(windowPreviewLabels.mouseWheel)}
          accessibilityRole="adjustable"
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ nativeEvent }) =>
            props.scroll(nativeEvent.actionName === "increment" ? 1 : -1)
          }
          className="w-11 items-center justify-center"
          onStartShouldSetResponder={() => true}
          onResponderGrant={({ nativeEvent }) => {
            wheel.current = windowPreviewTouchPoint(nativeEvent, props.rotatedHeight).y;
          }}
          onResponderMove={({ nativeEvent }) => {
            if (wheel.current === null) return;
            const y = windowPreviewTouchPoint(nativeEvent, props.rotatedHeight).y;
            const steps = Math.trunc((y - wheel.current) / WINDOW_PREVIEW_SCROLL_STEP_PX);
            if (steps) {
              wheel.current += steps * WINDOW_PREVIEW_SCROLL_STEP_PX;
              props.scroll(steps);
            }
          }}
          onResponderRelease={() => {
            wheel.current = null;
          }}
          onResponderTerminate={() => {
            wheel.current = null;
          }}
        >
          <View
            pointerEvents="none"
            className="h-10 w-5 items-center justify-center gap-1 rounded-full bg-[#adbcff]"
          >
            {[0, 1, 2, 3].map((i) => (
              <View key={i} className="h-px w-2.5 bg-[#364675]" />
            ))}
          </View>
        </View>
        {button("secondary")}
      </View>
      <View
        className="flex-1 items-center justify-center border-t border-white/15"
        onStartShouldSetResponder={() => true}
        onResponderGrant={({ nativeEvent }) => {
          const point = windowPreviewTouchPoint(nativeEvent, props.rotatedHeight);
          grip.current = { x: point.x - left, y: point.y - top };
        }}
        onResponderMove={({ nativeEvent }) => {
          if (!grip.current) return;
          const point = windowPreviewTouchPoint(nativeEvent, props.rotatedHeight);
          setPosition({ x: point.x - grip.current.x, y: point.y - grip.current.y });
        }}
        onResponderRelease={() => {
          grip.current = null;
        }}
        onResponderTerminate={() => {
          grip.current = null;
        }}
      >
        <View pointerEvents="none" className="h-1 w-10 rounded-full bg-white/50" />
      </View>
    </View>
  );
}
