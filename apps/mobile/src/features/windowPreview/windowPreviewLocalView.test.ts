import { describe, expect, it } from "vite-plus/test";

import {
  actualWindowPreviewLocalView,
  clampWindowPreviewLocalView,
  panWindowPreviewLocalView,
  reanchorWindowPreviewLocalView,
  WINDOW_PREVIEW_FIT_VIEW,
  windowPreviewLocalViewContentRect,
  zoomWindowPreviewLocalView,
  type WindowPreviewLocalViewport,
} from "./windowPreviewLocalView";

// 1000x500 remote in a 400x300 viewport: fit is 0.4 -> 400x200 at (0,50).
const viewport: WindowPreviewLocalViewport = {
  layout: { width: 400, height: 300 },
  geometry: { version: 1, widthPx: 1000, heightPx: 500 },
};

describe("window preview local view", () => {
  it("fits the frame with letterboxing and reports its content rect", () => {
    expect(windowPreviewLocalViewContentRect(viewport)).toEqual({
      left: 0,
      top: 50,
      width: 400,
      height: 200,
    });
    expect(clampWindowPreviewLocalView(viewport, { scale: 1, offsetX: 90, offsetY: -80 })).toEqual(
      WINDOW_PREVIEW_FIT_VIEW,
    );
  });

  it("actual size maps remote pixels 1:1 and stays centered", () => {
    const actual = actualWindowPreviewLocalView(viewport);
    expect(actual).toEqual({ scale: 2.5, offsetX: 0, offsetY: 0 });
    expect(windowPreviewLocalViewContentRect(viewport, actual)).toEqual({
      left: -300,
      top: -100,
      width: 1000,
      height: 500,
    });
  });

  it("zooms around the focal point and keeps the content point under it", () => {
    const zoomed = zoomWindowPreviewLocalView(viewport, WINDOW_PREVIEW_FIT_VIEW, 2, {
      x: 100,
      y: 100,
    });
    expect(zoomed).toEqual({ scale: 2, offsetX: 100, offsetY: 50 });
    expect(windowPreviewLocalViewContentRect(viewport, zoomed)).toEqual({
      left: -100,
      top: 0,
      width: 800,
      height: 400,
    });
    // Old normalized point (0.25, 0.25) remains at page (100, 100).
    expect((100 - -100) / 800).toBeCloseTo(0.25);
    expect((100 - 0) / 400).toBeCloseTo(0.25);
  });

  it("clamps zoom and pan to the available content bounds", () => {
    expect(
      clampWindowPreviewLocalView(viewport, { scale: 99, offsetX: 9999, offsetY: -9999 }),
    ).toEqual({ scale: 4, offsetX: 600, offsetY: -250 });
    expect(clampWindowPreviewLocalView(viewport, { scale: -3, offsetX: 5, offsetY: 5 })).toEqual(
      WINDOW_PREVIEW_FIT_VIEW,
    );
    expect(
      zoomWindowPreviewLocalView(viewport, WINDOW_PREVIEW_FIT_VIEW, 0.2, { x: 200, y: 150 }),
    ).toEqual(WINDOW_PREVIEW_FIT_VIEW);
    expect(
      panWindowPreviewLocalView(viewport, { scale: 2, offsetX: 100, offsetY: 50 }, 50, 20),
    ).toEqual({ scale: 2, offsetX: 150, offsetY: 50 });
  });

  it("does not pan while fit, and clamps focal points outside the content", () => {
    expect(panWindowPreviewLocalView(viewport, WINDOW_PREVIEW_FIT_VIEW, 80, -40)).toEqual(
      WINDOW_PREVIEW_FIT_VIEW,
    );
    const zoomed = zoomWindowPreviewLocalView(viewport, WINDOW_PREVIEW_FIT_VIEW, 2, {
      x: 100,
      y: 10,
    });
    expect(zoomed.scale).toBe(2);
    expect(zoomed.offsetY).toBe(50);
  });

  it("reanchors the same content point after a viewport rotation", () => {
    const rotated: WindowPreviewLocalViewport = {
      layout: { width: 300, height: 400 },
      geometry: viewport.geometry,
    };
    const before = { scale: 3, offsetX: 80, offsetY: -30 };
    const after = reanchorWindowPreviewLocalView(viewport, rotated, before);
    expect(after.scale).toBe(3);
    expect(after.offsetX).toBeCloseTo(60, 10);
    expect(after.offsetY).toBeCloseTo(-22.5, 10);
    const centerOf = (target: WindowPreviewLocalViewport, localView: typeof before) => {
      const rect = windowPreviewLocalViewContentRect(target, localView)!;
      return {
        u: (target.layout.width / 2 - rect.left) / rect.width,
        v: (target.layout.height / 2 - rect.top) / rect.height,
      };
    };
    expect(centerOf(rotated, after).u).toBeCloseTo(centerOf(viewport, before).u, 10);
    expect(centerOf(rotated, after).v).toBeCloseTo(centerOf(viewport, before).v, 10);
  });

  it("keeps the fit view centered after a layout-size change", () => {
    const rotated: WindowPreviewLocalViewport = {
      layout: { width: 300, height: 400 },
      geometry: viewport.geometry,
    };
    expect(reanchorWindowPreviewLocalView(viewport, rotated, WINDOW_PREVIEW_FIT_VIEW)).toEqual(
      WINDOW_PREVIEW_FIT_VIEW,
    );
  });

  it("falls back to fit for degenerate layouts and non-finite input", () => {
    const invalid: WindowPreviewLocalViewport = {
      layout: { width: 0, height: 300 },
      geometry: viewport.geometry,
    };
    expect(windowPreviewLocalViewContentRect(invalid)).toBeNull();
    expect(actualWindowPreviewLocalView(invalid)).toEqual(WINDOW_PREVIEW_FIT_VIEW);
    expect(
      clampWindowPreviewLocalView(viewport, { scale: Number.NaN, offsetX: 1, offsetY: 1 }),
    ).toEqual(WINDOW_PREVIEW_FIT_VIEW);
    expect(
      zoomWindowPreviewLocalView(viewport, WINDOW_PREVIEW_FIT_VIEW, 2, {
        x: Number.NaN,
        y: Number.NaN,
      }),
    ).toEqual({ scale: 2, offsetX: 0, offsetY: 0 });
  });
});
