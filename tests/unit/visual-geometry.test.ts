import { describe, expect, it } from 'vitest';
import {
  clutterRatio,
  cssRectToNormalized,
  intersectionArea,
  iou,
  isClipped,
  minGap,
  normalizedBBoxToCss,
  overlapRatio,
  unionVerticalLength,
  validateNormalizedBBox,
  type Rect,
} from '../../src/visual/geometry.js';

const r = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });

describe('visual geometry (VG-F01)', () => {
  it('computes intersection, IoU and overlapRatio deterministically', () => {
    const a = r(0, 0, 100, 100);
    const b = r(50, 50, 100, 100);
    expect(intersectionArea(a, b)).toBe(2500);
    expect(iou(a, b)).toBeCloseTo(2500 / 17500);
    expect(overlapRatio(a, b)).toBeCloseTo(0.25);
    // touching rects have zero overlap area and zero IoU
    expect(intersectionArea(a, r(100, 0, 50, 100))).toBe(0);
    expect(iou(a, r(100, 0, 50, 100))).toBe(0);
  });

  it('minGap is the shortest euclidean distance, zero on touch/overlap', () => {
    expect(minGap(r(0, 0, 10, 10), r(20, 20, 10, 10))).toBeCloseTo(Math.hypot(10, 10));
    expect(minGap(r(0, 0, 10, 10), r(10, 0, 10, 10))).toBe(0);
    expect(minGap(r(0, 0, 10, 10), r(5, 5, 10, 10))).toBe(0);
    expect(minGap(r(0, 0, 10, 10), r(30, 0, 10, 10))).toBe(20);
  });

  it('clipping is measured against the unclipped viewport rect', () => {
    const vp = { width: 400, height: 300 };
    expect(isClipped(r(10, 10, 50, 50), vp)).toBe(false);
    expect(isClipped(r(-5, 10, 50, 50), vp)).toBe(true);
    expect(isClipped(r(380, 10, 50, 50), vp)).toBe(true);
    expect(isClipped(r(10, 290, 50, 50), vp)).toBe(true);
    expect(isClipped(r(400, 0, 50, 50), vp)).toBe(true);
  });

  it('clutterRatio uses the union of vertical intervals (no double counting)', () => {
    const banners = [r(0, 0, 400, 48), r(0, 24, 400, 48), r(0, 200, 400, 20)];
    expect(unionVerticalLength(banners, 720)).toBe(72 + 20);
    expect(clutterRatio(banners, 720)).toBeCloseTo(92 / 720);
    // intervals are clipped to the viewport before measuring
    expect(unionVerticalLength([r(0, -100, 10, 150), r(0, 700, 10, 100)], 720)).toBe(50 + 20);
  });

  it('normalized 0..1000 mapping inverts through resize and crop origin (RTL: x from left)', () => {
    const crop = r(100, 50, 800, 600); // chosen region in css px
    const sent = { width: 400, height: 300 }; // resized sent image (2x downscale)
    const css = normalizedBBoxToCss([250, 500, 500, 750], sent, crop);
    // x: 100 + 0.25*800, y: 50 + 0.50*600, w: 0.25*800, h: 0.25*600
    expect(css).toEqual(r(300, 350, 200, 150));
    expect(cssRectToNormalized(css, sent, crop)).toEqual([250, 500, 500, 750]);
    expect(normalizedBBoxToCss([0, 0, 1000, 1000], sent, crop)).toEqual(crop);
  });

  it('rejects non-finite, inverted, out-of-range and zero-area boxes', () => {
    expect(() => validateNormalizedBBox([0, 0, 0, 10])).toThrow();
    expect(() => validateNormalizedBBox([500, 0, 100, 10])).toThrow();
    expect(() => validateNormalizedBBox([-1, 0, 10, 10])).toThrow();
    expect(() => validateNormalizedBBox([0, 0, 1001, 10])).toThrow();
    expect(() => validateNormalizedBBox([0, Number.NaN, 10, 10])).toThrow();
    expect(() => validateNormalizedBBox([0, 0, 10, 10])).not.toThrow();
  });
});
