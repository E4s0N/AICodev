import { WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH } from "@aicodev/contracts";

import type {
  WindowPreviewControlInputRejection,
  WindowPreviewControlInputResult,
} from "./WindowPreviewHostPort.ts";

export async function deliverWindowPreviewText(
  text: string,
  recheck: () => WindowPreviewControlInputRejection | undefined,
  post: (unit: number) => boolean,
  pause: () => Promise<void>,
): Promise<WindowPreviewControlInputResult> {
  const units = windowPreviewTextInputUnits(text);
  if (units === null) return { accepted: false, reason: "invalid_event" };
  for (let i = 0; i < units.length; i++) {
    if (i > 0) await pause();
    const reason = recheck();
    if (reason) return { accepted: false, reason };
    const unit = units[i]!;
    if (!post(unit)) return { accepted: false, reason: "injection_failed" };
    // Keep both halves of a validated surrogate pair in the same foreground check.
    if (unit >= 0xd800 && unit <= 0xdbff && !post(units[++i]!)) {
      return { accepted: false, reason: "injection_failed" };
    }
  }
  return { accepted: true };
}

/**
 * Converts committed text into UTF-16 units for WM_CHAR. Control characters stay dedicated to
 * Enter/Backspace/Tab; unpaired surrogates are rejected rather than injecting replacement glyphs.
 */
export function windowPreviewTextInputUnits(text: string): ReadonlyArray<number> | null {
  if (text.length === 0 || text.length > WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH) return null;
  const units: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x20 || unit === 0x7f || (unit >= 0x80 && unit <= 0x9f)) return null;
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const low = text.charCodeAt(index + 1);
      if (!(low >= 0xdc00 && low <= 0xdfff)) return null;
      units.push(unit, low);
      index += 1;
      continue;
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) return null;
    units.push(unit);
  }
  return units;
}
