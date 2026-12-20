import type { WindowPreviewGeometry } from "@aicodev/contracts";

export const WINDOW_PREVIEW_MIN_LOCAL_SCALE = 1;
export const WINDOW_PREVIEW_MAX_LOCAL_SCALE = 4;

export interface WindowPreviewLayoutSize {
  readonly width: number;
  readonly height: number;
}

// Responder page coordinates stay in the original screen axes after a clockwise turn.
export function windowPreviewTouchPoint(
  touch: { readonly pageX: number; readonly pageY: number },
  rotatedHeight?: number,
) {
  return rotatedHeight === undefined
    ? { x: touch.pageX, y: touch.pageY }
    : { x: touch.pageY, y: rotatedHeight - touch.pageX };
}

/** Local-only zoom/pan of the received frame; it never changes remote geometry or control mapping. */
export interface WindowPreviewLocalView {
  readonly scale: number;
  /** Displayed content center relative to viewport center, in layout points. */
  readonly offsetX: number;
  readonly offsetY: number;
}

export interface WindowPreviewLocalViewport {
  readonly layout: WindowPreviewLayoutSize;
  readonly geometry: WindowPreviewGeometry;
}

export interface WindowPreviewContentRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export const WINDOW_PREVIEW_FIT_VIEW: WindowPreviewLocalView = {
  scale: 1,
  offsetX: 0,
  offsetY: 0,
};

const fitContentRect = (viewport: WindowPreviewLocalViewport): WindowPreviewContentRect | null => {
  const { width, height } = viewport.layout;
  const { widthPx, heightPx } = viewport.geometry;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(widthPx) ||
    !Number.isFinite(heightPx) ||
    width <= 0 ||
    height <= 0 ||
    widthPx <= 0 ||
    heightPx <= 0
  ) {
    return null;
  }
  const fitScale = Math.min(width / widthPx, height / heightPx);
  const contentWidth = widthPx * fitScale;
  const contentHeight = heightPx * fitScale;
  return {
    left: (width - contentWidth) / 2,
    top: (height - contentHeight) / 2,
    width: contentWidth,
    height: contentHeight,
  };
};

const clampNumber = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const clampOffset = (value: number, max: number): number => {
  const clamped = clampNumber(value, -max, max);
  return clamped === 0 ? 0 : clamped;
};

export const clampWindowPreviewLocalView = (
  viewport: WindowPreviewLocalViewport,
  view: WindowPreviewLocalView,
): WindowPreviewLocalView => {
  const base = fitContentRect(viewport);
  if (base === null || !Number.isFinite(view.scale)) return WINDOW_PREVIEW_FIT_VIEW;
  const scale = clampNumber(
    view.scale,
    WINDOW_PREVIEW_MIN_LOCAL_SCALE,
    WINDOW_PREVIEW_MAX_LOCAL_SCALE,
  );
  const maxOffsetX = Math.max(0, (base.width * scale - viewport.layout.width) / 2);
  const maxOffsetY = Math.max(0, (base.height * scale - viewport.layout.height) / 2);
  return {
    scale,
    offsetX: clampOffset(Number.isFinite(view.offsetX) ? view.offsetX : 0, maxOffsetX),
    offsetY: clampOffset(Number.isFinite(view.offsetY) ? view.offsetY : 0, maxOffsetY),
  };
};

/** 1:1 for the remote pixels where they fit; never zooms below the fit-to-window baseline. */
export const actualWindowPreviewLocalView = (
  viewport: WindowPreviewLocalViewport,
): WindowPreviewLocalView => {
  const base = fitContentRect(viewport);
  if (base === null) return WINDOW_PREVIEW_FIT_VIEW;
  const fitScale = base.width / viewport.geometry.widthPx;
  return {
    scale: clampNumber(
      1 / fitScale,
      WINDOW_PREVIEW_MIN_LOCAL_SCALE,
      WINDOW_PREVIEW_MAX_LOCAL_SCALE,
    ),
    offsetX: 0,
    offsetY: 0,
  };
};

/** Keeps the content point under the pinch focal point anchored while scaling. */
export const zoomWindowPreviewLocalView = (
  viewport: WindowPreviewLocalViewport,
  view: WindowPreviewLocalView,
  nextScale: number,
  focal: { readonly x: number; readonly y: number },
): WindowPreviewLocalView => {
  const base = fitContentRect(viewport);
  if (base === null) return WINDOW_PREVIEW_FIT_VIEW;
  const current = clampWindowPreviewLocalView(viewport, view);
  const scale = clampNumber(
    Number.isFinite(nextScale) ? nextScale : current.scale,
    WINDOW_PREVIEW_MIN_LOCAL_SCALE,
    WINDOW_PREVIEW_MAX_LOCAL_SCALE,
  );
  const currentWidth = base.width * current.scale;
  const currentHeight = base.height * current.scale;
  const currentLeft = viewport.layout.width / 2 + current.offsetX - currentWidth / 2;
  const currentTop = viewport.layout.height / 2 + current.offsetY - currentHeight / 2;
  const focalX = Number.isFinite(focal.x) ? focal.x : viewport.layout.width / 2;
  const focalY = Number.isFinite(focal.y) ? focal.y : viewport.layout.height / 2;
  const u = clampNumber((focalX - currentLeft) / currentWidth, 0, 1);
  const v = clampNumber((focalY - currentTop) / currentHeight, 0, 1);
  const nextWidth = base.width * scale;
  const nextHeight = base.height * scale;
  const nextLeft = focalX - u * nextWidth;
  const nextTop = focalY - v * nextHeight;
  return clampWindowPreviewLocalView(viewport, {
    scale,
    offsetX: nextLeft + nextWidth / 2 - viewport.layout.width / 2,
    offsetY: nextTop + nextHeight / 2 - viewport.layout.height / 2,
  });
};

export const panWindowPreviewLocalView = (
  viewport: WindowPreviewLocalViewport,
  view: WindowPreviewLocalView,
  deltaX: number,
  deltaY: number,
): WindowPreviewLocalView =>
  clampWindowPreviewLocalView(viewport, {
    ...view,
    offsetX: view.offsetX + (Number.isFinite(deltaX) ? deltaX : 0),
    offsetY: view.offsetY + (Number.isFinite(deltaY) ? deltaY : 0),
  });

/** Keeps the content point that was at the viewport center after a rotation or layout-size change. */
export const reanchorWindowPreviewLocalView = (
  previous: WindowPreviewLocalViewport,
  next: WindowPreviewLocalViewport,
  view: WindowPreviewLocalView,
): WindowPreviewLocalView => {
  const previousBase = fitContentRect(previous);
  const nextBase = fitContentRect(next);
  if (previousBase === null || nextBase === null) return WINDOW_PREVIEW_FIT_VIEW;
  const current = clampWindowPreviewLocalView(previous, view);
  const previousWidth = previousBase.width * current.scale;
  const previousHeight = previousBase.height * current.scale;
  const previousLeft = previous.layout.width / 2 + current.offsetX - previousWidth / 2;
  const previousTop = previous.layout.height / 2 + current.offsetY - previousHeight / 2;
  const u = clampNumber((previous.layout.width / 2 - previousLeft) / previousWidth, 0, 1);
  const v = clampNumber((previous.layout.height / 2 - previousTop) / previousHeight, 0, 1);
  return clampWindowPreviewLocalView(next, {
    scale: current.scale,
    offsetX: nextBase.width * current.scale * (0.5 - u),
    offsetY: nextBase.height * current.scale * (0.5 - v),
  });
};

/** The transformed content rectangle in layout/page points, used to invert control touch mapping. */
export const windowPreviewLocalViewContentRect = (
  viewport: WindowPreviewLocalViewport,
  view: WindowPreviewLocalView = WINDOW_PREVIEW_FIT_VIEW,
): WindowPreviewContentRect | null => {
  const base = fitContentRect(viewport);
  if (base === null) return null;
  const clamped = clampWindowPreviewLocalView(viewport, view);
  const width = base.width * clamped.scale;
  const height = base.height * clamped.scale;
  return {
    left: viewport.layout.width / 2 + clamped.offsetX - width / 2,
    top: viewport.layout.height / 2 + clamped.offsetY - height / 2,
    width,
    height,
  };
};
