import { WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH } from "@t3tools/contracts";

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
