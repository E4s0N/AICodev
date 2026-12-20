import { describe, expect, it } from "vite-plus/test";

import {
  windowPreviewKeyDownLParam,
  windowPreviewKeyStrokes,
  windowPreviewKeyUpLParam,
} from "./WindowPreviewKeyboardInput.ts";

describe("windowPreviewKeyStrokes", () => {
  it("keeps character keys compatible with the existing WebView key sequence", () => {
    const key = windowPreviewKeyStrokes.enter;
    expect(key).toEqual({
      virtualKey: 0x0d,
      scanCode: 0x1c,
      extended: false,
      character: true,
    });
    expect(windowPreviewKeyDownLParam(key)).toBe(0x001c0001n);
    expect(windowPreviewKeyUpLParam(key)).toBe(0xc01c0001n);
  });

  it("marks navigation and editing keys as extended without emitting characters", () => {
    for (const key of [
      "delete",
      "arrowup",
      "arrowdown",
      "arrowleft",
      "arrowright",
      "home",
      "end",
      "pageup",
      "pagedown",
    ] as const) {
      const stroke = windowPreviewKeyStrokes[key];
      expect(stroke.extended).toBe(true);
      expect(stroke.character).toBe(false);
      expect(windowPreviewKeyDownLParam(stroke) & (1n << 24n)).toBe(1n << 24n);
    }
  });

  it("marks Escape as a non-extended key without a character", () => {
    const escape = windowPreviewKeyStrokes.escape;
    expect(escape).toEqual({
      virtualKey: 0x1b,
      scanCode: 0x01,
      extended: false,
      character: false,
    });
  });
});
