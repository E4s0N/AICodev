import { describe, expect, it } from "vite-plus/test";

import { findUnoccludedWheelScreenPoint } from "./WindowPreviewWheelTargeting.ts";

const bounds = { left: 227, top: 0, right: 1307, bottom: 632 };
const inside =
  (rect: { left: number; top: number; right: number; bottom: number }) => (x: number, y: number) =>
    x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;

describe("unoccluded wheel screen point targeting", () => {
  it("keeps an uncovered or out-of-bounds anchor unchanged", () => {
    expect(
      findUnoccludedWheelScreenPoint({
        anchor: { x: 500.4, y: 400.6 },
        bounds,
        isOccluded: inside({ left: 600, top: 146, right: 1020, bottom: 486 }),
      }),
    ).toEqual({ x: 500, y: 401 });
    expect(
      findUnoccludedWheelScreenPoint({
        anchor: { x: 900, y: 360 },
        bounds,
        isOccluded: () => true,
      }),
    ).toEqual({ x: 900, y: 360 });
  });

  it("nudges right out from under the Sharing window by the smallest uncovered step", () => {
    // 991 is under the Sharing window (600..1020); +16 is still covered; +32 reaches 1023.
    expect(
      findUnoccludedWheelScreenPoint({
        anchor: { x: 991, y: 332 },
        bounds,
        isOccluded: inside({ left: 600, top: 146, right: 1020, bottom: 486 }),
      }),
    ).toEqual({ x: 1023, y: 332 });
  });

  it("nudges left when the right side would leave the target bounds", () => {
    expect(
      findUnoccludedWheelScreenPoint({
        anchor: { x: 700, y: 300 },
        bounds: { left: 500, top: 0, right: 1000, bottom: 632 },
        isOccluded: inside({ left: 600, top: 146, right: 900, bottom: 486 }),
      }),
    ).toEqual({ x: 572, y: 300 });
  });

  it("nudges vertically when the covered column spans the full width", () => {
    expect(
      findUnoccludedWheelScreenPoint({
        anchor: { x: 100, y: 100 },
        bounds: { left: 0, top: 0, right: 300, bottom: 400 },
        isOccluded: inside({ left: 0, top: 0, right: 300, bottom: 250 }),
      }),
    ).toEqual({ x: 100, y: 260 });
  });

  it("tries diagonals after horizontal and vertical probes", () => {
    expect(
      findUnoccludedWheelScreenPoint({
        anchor: { x: 100, y: 100 },
        bounds: { left: 0, top: 0, right: 300, bottom: 300 },
        isOccluded: (x, y) => x === 100 || y === 100,
      }),
    ).toEqual({ x: 116, y: 116 });
  });

  it("gives up within the 256 px search budget and returns the original anchor", () => {
    expect(
      findUnoccludedWheelScreenPoint({
        anchor: { x: 500, y: 500 },
        bounds: { left: 0, top: 0, right: 2000, bottom: 2000 },
        isOccluded: inside({ left: 200, top: 0, right: 800, bottom: 2000 }),
      }),
    ).toEqual({ x: 500, y: 500 });
    expect(
      findUnoccludedWheelScreenPoint({
        anchor: { x: 5, y: 5 },
        bounds: { left: 0, top: 0, right: 10, bottom: 10 },
        isOccluded: () => true,
      }),
    ).toEqual({ x: 5, y: 5 });
  });
});
