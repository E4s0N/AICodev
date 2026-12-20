import type { WindowPreviewKey } from "@aicodev/contracts";

export interface WindowPreviewKeyStroke {
  readonly virtualKey: number;
  readonly scanCode: number;
  readonly extended: boolean;
  readonly character: boolean;
}

const keyStroke = (
  virtualKey: number,
  scanCode: number,
  options: { readonly extended?: boolean; readonly character?: boolean } = {},
): WindowPreviewKeyStroke => ({
  virtualKey,
  scanCode,
  extended: options.extended === true,
  character: options.character === true,
});

export const windowPreviewKeyStrokes: Readonly<Record<WindowPreviewKey, WindowPreviewKeyStroke>> = {
  enter: keyStroke(0x0d, 0x1c, { character: true }),
  backspace: keyStroke(0x08, 0x0e, { character: true }),
  tab: keyStroke(0x09, 0x0f, { character: true }),
  escape: keyStroke(0x1b, 0x01),
  delete: keyStroke(0x2e, 0x53, { extended: true }),
  arrowup: keyStroke(0x26, 0x48, { extended: true }),
  arrowdown: keyStroke(0x28, 0x50, { extended: true }),
  arrowleft: keyStroke(0x25, 0x4b, { extended: true }),
  arrowright: keyStroke(0x27, 0x4d, { extended: true }),
  home: keyStroke(0x24, 0x47, { extended: true }),
  end: keyStroke(0x23, 0x4f, { extended: true }),
  pageup: keyStroke(0x21, 0x49, { extended: true }),
  pagedown: keyStroke(0x22, 0x51, { extended: true }),
};

export const windowPreviewKeyDownLParam = (stroke: WindowPreviewKeyStroke): bigint =>
  1n | (BigInt(stroke.scanCode) << 16n) | (stroke.extended ? 1n << 24n : 0n);

export const windowPreviewKeyUpLParam = (stroke: WindowPreviewKeyStroke): bigint =>
  windowPreviewKeyDownLParam(stroke) | 0xc0000000n;
