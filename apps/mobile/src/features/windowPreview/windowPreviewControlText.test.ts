import { describe, expect, it } from "vite-plus/test";

import { sanitizeWindowPreviewControlText } from "./windowPreviewControlText.ts";

describe("sanitizeWindowPreviewControlText", () => {
  it("keeps Chinese and emoji committed by the device keyboard", () => {
    expect(sanitizeWindowPreviewControlText("你好，世界")).toBe("你好，世界");
    expect(sanitizeWindowPreviewControlText("a😀b")).toBe("a😀b");
  });

  it("drops control characters used by dedicated buttons", () => {
    expect(sanitizeWindowPreviewControlText("a\nb\tc\x7fd\u0085e")).toBe("abcde");
  });

  it("caps at 64 UTF-16 units without splitting an emoji", () => {
    expect(sanitizeWindowPreviewControlText("a".repeat(63) + "😀")).toBe("a".repeat(63));
    expect(sanitizeWindowPreviewControlText("😀".repeat(32) + "x")).toBe("😀".repeat(32));
    expect(sanitizeWindowPreviewControlText("中".repeat(65))).toHaveLength(64);
  });

  it("drops unpaired surrogates instead of forwarding invalid text", () => {
    expect(sanitizeWindowPreviewControlText("a\ud83db\ude00c")).toBe("abc");
  });
});
