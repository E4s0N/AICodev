import { describe, expect, it } from "vite-plus/test";

import {
  windowPreviewKeyDownLParam,
  windowPreviewKeyStrokes,
  windowPreviewKeyUpLParam,
} from "./WindowPreviewKeyboardInput.ts";

describe("windowPreviewKeyStrokes", () => {
  it("encodes Enter with its physical scan code and key-up bits", () => {
    const key = windowPreviewKeyStrokes.enter;
    expect(key).toEqual({
      virtualKey: 0x0d,
      scanCode: 0x1c,
      extended: false,
    });
    expect(windowPreviewKeyDownLParam(key)).toBe(0x001c0001n);
    expect(windowPreviewKeyUpLParam(key)).toBe(0xc01c0001n);
  });

  it("marks navigation and editing keys as extended", () => {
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
      expect(windowPreviewKeyDownLParam(stroke) & (1n << 24n)).toBe(1n << 24n);
    }
  });

  it("marks Escape as a non-extended key", () => {
    const escape = windowPreviewKeyStrokes.escape;
    expect(escape).toEqual({
      virtualKey: 0x1b,
      scanCode: 0x01,
      extended: false,
    });
  });
});
