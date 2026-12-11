// Pure deterministic web geometry. Units are CSS px in the viewport,
// origin top-left; normalized provider boxes are 0..1000 with x from the left.

export interface Rect { x: number; y: number; width: number; height: number }
export interface ViewportSize { width: number; height: number }
export type NormalizedBBox = [number, number, number, number];

export function assertValidRect(rect: Rect, label = 'rect'): void {
  for (const [key, value] of Object.entries(rect)) {
    if (!Number.isFinite(value)) throw new Error(`${label}.${key} must be finite`);
  }
  if (rect.width <= 0 || rect.height <= 0) throw new Error(`${label} must have positive area`);
}

export function rectArea(rect: Rect): number {
  assertValidRect(rect);
  return rect.width * rect.height;
}

export function intersectionRect(a: Rect, b: Rect): Rect | null {
  assertValidRect(a, 'a'); assertValidRect(b, 'b');
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export function intersectionArea(a: Rect, b: Rect): number {
  const hit = intersectionRect(a, b);
  return hit ? hit.width * hit.height : 0;
}

export function iou(a: Rect, b: Rect): number {
  const inter = intersectionArea(a, b);
  const union = rectArea(a) + rectArea(b) - inter;
  return union > 0 ? inter / union : 0;
}

/** Intersection area divided by the target element's own area. */
export function overlapRatio(target: Rect, other: Rect): number {
  return intersectionArea(target, other) / rectArea(target);
}

/** Shortest euclidean distance between two axis-aligned rects; 0 when touching or overlapping. */
export function minGap(a: Rect, b: Rect): number {
  assertValidRect(a, 'a'); assertValidRect(b, 'b');
  const dx = Math.max(0, Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width)));
  const dy = Math.max(0, Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height)));
  return Math.hypot(dx, dy);
}

/** True when any part of the (unclipped) rect lies outside the viewport. */
export function isClipped(rect: Rect, viewport: ViewportSize): boolean {
  assertValidRect(rect);
  assertViewport(viewport);
  return rect.x < 0 || rect.y < 0 || rect.x + rect.width > viewport.width || rect.y + rect.height > viewport.height;
}

export function clippedRect(rect: Rect, viewport: ViewportSize): Rect | null {
  assertViewport(viewport);
  return intersectionRect(rect, { x: 0, y: 0, width: viewport.width, height: viewport.height });
}

function assertViewport(viewport: ViewportSize): void {
  if (!Number.isFinite(viewport.width) || !Number.isFinite(viewport.height) || viewport.width <= 0 || viewport.height <= 0) {
    throw new Error('viewport must have positive finite dimensions');
  }
}

/** Union length of vertical intervals, each clipped to [0, viewportHeight] first. */
export function unionVerticalLength(rects: readonly Rect[], viewportHeight: number): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) throw new Error('viewportHeight must be positive');
  const intervals = rects
    .map((rect) => {
      if (!Number.isFinite(rect.y) || !Number.isFinite(rect.height)) throw new Error('rect must be finite');
      const top = Math.max(0, rect.y);
      const bottom = Math.min(viewportHeight, rect.y + rect.height);
      return bottom > top ? { top, bottom } : null;
    })
    .filter((item): item is { top: number; bottom: number } => item !== null)
    .sort((a, b) => a.top - b.top);
  let total = 0;
  let current: { top: number; bottom: number } | null = null;
  for (const interval of intervals) {
    if (!current) { current = { ...interval }; continue; }
    if (interval.top > current.bottom) {
      total += current.bottom - current.top;
      current = { ...interval };
    } else {
      current.bottom = Math.max(current.bottom, interval.bottom);
    }
  }
  if (current) total += current.bottom - current.top;
  return total;
}

/** Fraction of viewport height covered by the union of the given rects' vertical spans. */
export function clutterRatio(rects: readonly Rect[], viewportHeight: number): number {
  return unionVerticalLength(rects, viewportHeight) / viewportHeight;
}

export function validateNormalizedBBox(bbox: readonly number[]): NormalizedBBox {
  if (bbox.length !== 4) throw new Error('bbox must have exactly 4 coordinates');
  const [x1, y1, x2, y2] = bbox as [number, number, number, number];
  for (const value of [x1, y1, x2, y2]) {
    if (!Number.isFinite(value) || value < 0 || value > 1000) throw new Error('bbox coordinates must be finite within 0..1000');
  }
  if (x2 <= x1 || y2 <= y1) throw new Error('bbox must have positive area');
  return [x1, y1, x2, y2];
}

/**
 * Map a normalized box to CSS px: normalized -> sent-image px -> undo resize -> add crop origin.
 * `crop` is the css-px region that was captured; `sent` is the (possibly resized) image sent to the provider.
 */
export function normalizedBBoxToCss(bbox: readonly number[], sent: ViewportSize, crop: Rect): Rect {
  const [x1, y1, x2, y2] = validateNormalizedBBox(bbox);
  assertViewport(sent);
  assertValidRect(crop, 'crop');
  const scaleX = crop.width / sent.width;
  const scaleY = crop.height / sent.height;
  return {
    x: crop.x + (x1 / 1000) * sent.width * scaleX,
    y: crop.y + (y1 / 1000) * sent.height * scaleY,
    width: ((x2 - x1) / 1000) * sent.width * scaleX,
    height: ((y2 - y1) / 1000) * sent.height * scaleY,
  };
}

/** Inverse of normalizedBBoxToCss. */
export function cssRectToNormalized(rect: Rect, sent: ViewportSize, crop: Rect): NormalizedBBox {
  assertValidRect(rect);
  assertViewport(sent);
  assertValidRect(crop, 'crop');
  const scaleX = crop.width / sent.width;
  const scaleY = crop.height / sent.height;
  const x1 = ((rect.x - crop.x) / scaleX / sent.width) * 1000;
  const y1 = ((rect.y - crop.y) / scaleY / sent.height) * 1000;
  const x2 = (((rect.x + rect.width) - crop.x) / scaleX / sent.width) * 1000;
  const y2 = (((rect.y + rect.height) - crop.y) / scaleY / sent.height) * 1000;
  return validateNormalizedBBox([round4(x1), round4(y1), round4(x2), round4(y2)]);
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}
