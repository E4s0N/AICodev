import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function AicodevWordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 176 / 100;
  return (
    <Svg
      accessibilityLabel="aicodev"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="0 0 176 100"
    >
      <ThemedPath
        d="M87.5 12.5C77 4.4 64 0 51 0C22.8 0 0 22.4 0 50C0 77.6 21.7 100 48 100C57 100 65 97.8 70.5 94L114 28.75C117.2 24 121.6 22 128 22C142.6 22 154 34.8 154 50C154 65.2 141.6 78 126 78C116 78 108 73.8 101.5 68L88.5 87.5C99 95.6 112 100 125 100C153.2 100 176 77.6 176 50C176 22.4 154.3 0 128 0C119 0 111 2.2 105.5 6L62 71.25C58.8 76 54.4 78 48 78C33.4 78 22 65.2 22 50C22 34.8 34.4 22 50 22C60 22 68 26.2 74.5 32Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
