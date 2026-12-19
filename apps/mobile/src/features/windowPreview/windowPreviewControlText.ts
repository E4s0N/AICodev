import { WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH } from "@t3tools/contracts";

/**
 * Keeps committed device-keyboard text while dropping control characters that have dedicated
 * buttons and never splitting a surrogate pair at the length limit.
 */
export function sanitizeWindowPreviewControlText(value: string): string {
  let result = "";
  let units = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) continue;
    if (codePoint < 0x20 || codePoint === 0x7f || (codePoint >= 0x80 && codePoint <= 0x9f))
      continue;
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;
    if (units + character.length > WINDOW_PREVIEW_MAX_TEXT_INPUT_LENGTH) break;
    result += character;
    units += character.length;
  }
  return result;
}
