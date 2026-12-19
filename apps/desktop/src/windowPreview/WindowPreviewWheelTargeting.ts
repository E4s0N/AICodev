/**
 * Chromium drops wheel messages whose screen point is covered by another top-level window. Our own
 * always-on-top Sharing window covers part of the target by design, so nudge the wheel point to the
 * nearest uncovered screen point inside the target's client area. The gesture's coordinates and
 * geometry still come from the original touch point; only the synthetic wheel target moves.
 */

export interface WindowPreviewWheelScreenPoint {
  readonly x: number;
  readonly y: number;
}

export interface WindowPreviewWheelScreenBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface UnoccludedWheelScreenPointInput {
  readonly anchor: WindowPreviewWheelScreenPoint;
  readonly bounds: WindowPreviewWheelScreenBounds;
  readonly isOccluded: (x: number, y: number) => boolean;
}

export interface WindowPreviewZOrderWindow {
  readonly handle: bigint;
  readonly visible: boolean;
  readonly minimized: boolean;
  readonly cloaked?: boolean;
  readonly rect?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface HigherWindowWheelOcclusionInput {
  readonly targetHandle: bigint;
  readonly point: WindowPreviewWheelScreenPoint;
  readonly windows: ReadonlyArray<WindowPreviewZOrderWindow>;
}

export const WINDOW_PREVIEW_WHEEL_OCCLUSION_MAX_DISTANCE_PX = 256;

const SEARCH_STEPS = [16, 32, 48, 64, 96, 128, 160, 192, 224, 256] as const;

const withinBounds = (bounds: WindowPreviewWheelScreenBounds, x: number, y: number): boolean =>
  x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;

const offsets = (distance: number): ReadonlyArray<readonly [number, number]> => [
  [distance, 0],
  [-distance, 0],
  [0, distance],
  [0, -distance],
];

const diagonalOffsets = (distance: number): ReadonlyArray<readonly [number, number]> => [
  [distance, distance],
  [distance, -distance],
  [-distance, distance],
  [-distance, -distance],
];

/**
 * Walks top-level windows in z-order (highest first) until the target covers the point.
 * Returns null when the target is not reached, so callers can fall back to own-window rects.
 */
export const isWheelPointOccludedByHigherWindow = (
  input: HigherWindowWheelOcclusionInput,
): boolean | null => {
  const x = Math.round(input.point.x);
  const y = Math.round(input.point.y);
  for (const window of input.windows) {
    if (!window.visible || window.minimized || window.cloaked === true) continue;
    const rect = window.rect;
    if (rect === undefined || rect.width <= 0 || rect.height <= 0) continue;
    if (x < rect.x || x >= rect.x + rect.width || y < rect.y || y >= rect.y + rect.height) {
      continue;
    }
    return window.handle !== input.targetHandle;
  }
  return null;
};

export const findUnoccludedWheelScreenPoint = (
  input: UnoccludedWheelScreenPointInput,
): WindowPreviewWheelScreenPoint => {
  const anchor = {
    x: Math.round(input.anchor.x),
    y: Math.round(input.anchor.y),
  };
  if (!withinBounds(input.bounds, anchor.x, anchor.y) || !input.isOccluded(anchor.x, anchor.y)) {
    return anchor;
  }
  for (const distance of SEARCH_STEPS) {
    if (distance > WINDOW_PREVIEW_WHEEL_OCCLUSION_MAX_DISTANCE_PX) break;
    for (const [dx, dy] of offsets(distance)) {
      const x = anchor.x + dx;
      const y = anchor.y + dy;
      if (withinBounds(input.bounds, x, y) && !input.isOccluded(x, y)) return { x, y };
    }
  }
  for (const distance of SEARCH_STEPS) {
    if (distance > WINDOW_PREVIEW_WHEEL_OCCLUSION_MAX_DISTANCE_PX) break;
    for (const [dx, dy] of diagonalOffsets(distance)) {
      const x = anchor.x + dx;
      const y = anchor.y + dy;
      if (withinBounds(input.bounds, x, y) && !input.isOccluded(x, y)) return { x, y };
    }
  }
  return anchor;
};
