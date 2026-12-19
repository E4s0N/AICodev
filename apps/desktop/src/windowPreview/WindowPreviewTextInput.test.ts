import { WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { windowPreviewTextInputUnits } from "./WindowPreviewTextInput.ts";

describe("windowPreviewTextInputUnits", () => {
  it("maps printable ASCII to single UTF-16 units", () => {
    expect(windowPreviewTextInputUnits("A 1!")).toEqual([0x41, 0x20, 0x31, 0x21]);
  });

  it("keeps Chinese and surrogate-pair emoji intact", () => {
    expect(windowPreviewTextInputUnits("中文")).toEqual([0x4e2d, 0x6587]);
    expect(windowPreviewTextInputUnits("a😀b")).toEqual([0x61, 0xd83d, 0xde00, 0x62]);
  });

  it("rejects control characters instead of injecting them as text", () => {
    for (const text of ["a\nb", "a\tb", "\x7f", "\u0085"]) {
      expect(windowPreviewTextInputUnits(text)).toBeNull();
    }
  });

  it("rejects empty, over-limit and unpaired-surrogate text", () => {
    expect(windowPreviewTextInputUnits("")).toBeNull();
    expect(
      windowPreviewTextInputUnits("a".repeat(WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH)),
    ).toHaveLength(WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH);
    expect(
      windowPreviewTextInputUnits("a".repeat(WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH + 1)),
    ).toBeNull();
    expect(windowPreviewTextInputUnits("\ud83d")).toBeNull();
    expect(windowPreviewTextInputUnits("\ude00")).toBeNull();
    expect(windowPreviewTextInputUnits("\ud83dA")).toBeNull();
  });
});
