import { createHash } from 'node:crypto';
import type { Rect, ViewportSize } from './geometry.js';

// Only SanitizedFrame instances created here may enter provider transport.
// Default posture is deny-all: everything is masked except allow-listed regions.
export const IMAGE_PROCESSING_VERSION = 'png-css-v1';
export const MASK_POLICY_VERSION = 'deny-all-v1';
export const MAX_FRAME_MEGAPIXELS = 4_000_000;
export const MAX_FRAME_BYTES = 768 * 1024;
export const MAX_FRAME_SIDE = 1280;
export const MASK_COLOR = '#ff00ff';

export class FrameRejectedError extends Error {
  constructor(readonly code: string, message?: string) {
    super(message ?? code);
    this.name = 'FrameRejectedError';
  }
}

export interface FrameQuestion { id: string; label: string }

export interface SanitizedFrameFields {
  bytes: Uint8Array;
  mime: 'image/png';
  width: number;
  height: number;
  viewport: ViewportSize;
  crop: Rect;
  digest: string;
  excludedQuestionIds: string[];
}

/** Opaque frame token: provider code accepts instances only, never raw buffers/URLs. */
export class SanitizedFrame {
  readonly mime = 'image/png' as const;
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly viewport: ViewportSize;
  readonly crop: Rect;
  readonly digest: string;
  readonly excludedQuestionIds: string[];

  constructor(fields: SanitizedFrameFields) {
    this.bytes = fields.bytes;
    this.width = fields.width;
    this.height = fields.height;
    this.viewport = fields.viewport;
    this.crop = fields.crop;
    this.digest = fields.digest;
    this.excludedQuestionIds = fields.excludedQuestionIds;
  }
}

export function sha256Bytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

// PNG ancillary chunks that can leak text/metadata; critical chunks are kept.
const STRIPPED_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt', 'tIME', 'eXIf']);
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function stripPngAncillaryChunks(input: Uint8Array): Uint8Array {
  if (input.length < 8 || PNG_SIGNATURE.some((byte, i) => input[i] !== byte)) {
    throw new FrameRejectedError('invalid_png', 'frame is not a PNG');
  }
  const parts: Uint8Array[] = [input.subarray(0, 8)];
  let offset = 8;
  while (offset + 12 <= input.length) {
    const view = new DataView(input.buffer, input.byteOffset + offset, 4);
    const length = view.getUint32(0);
    const type = String.fromCharCode(...input.subarray(offset + 4, offset + 8));
    const end = offset + 12 + length;
    if (end > input.length) throw new FrameRejectedError('invalid_png', 'truncated PNG chunk');
    if (!STRIPPED_CHUNKS.has(type)) parts.push(input.subarray(offset, end));
    offset = end;
    if (type === 'IEND') break;
  }
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export function pngSize(input: Uint8Array): { width: number; height: number } {
  if (input.length < 24) throw new FrameRejectedError('invalid_png', 'PNG too small');
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width <= 0 || height <= 0) throw new FrameRejectedError('invalid_png', 'PNG has no dimensions');
  return { width, height };
}

/** Expand by >=4 css px; pixel mapping floors top/left and ceils bottom/right. */
export function padCssRect(rect: Rect, pad = 4): Rect {
  return {
    x: Math.floor(rect.x - pad),
    y: Math.floor(rect.y - pad),
    width: Math.ceil(rect.x + rect.width + pad) - Math.floor(rect.x - pad),
    height: Math.ceil(rect.y + rect.height + pad) - Math.floor(rect.y - pad),
  };
}

function clipRect(rect: Rect, frame: ViewportSize): Rect | null {
  const x1 = Math.max(0, rect.x);
  const y1 = Math.max(0, rect.y);
  const x2 = Math.min(frame.width, rect.x + rect.width);
  const y2 = Math.min(frame.height, rect.y + rect.height);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/**
 * Mask plan in frame (crop) coordinates: sensitive + unknown-surface rects are
 * always masked; when keepRects are given, everything outside them is masked too.
 */
export function planMaskRects(args: {
  frame: ViewportSize;
  keepRects?: readonly Rect[];
  sensitiveRects?: readonly Rect[];
  unknownRects?: readonly Rect[];
}): Rect[] {
  const masks: Rect[] = [];
  const push = (rect: Rect | null) => { if (rect) masks.push(rect); };
  for (const rect of args.sensitiveRects ?? []) push(clipRect(padCssRect(rect), args.frame));
  for (const rect of args.unknownRects ?? []) push(clipRect(rect, args.frame));
  if (args.keepRects) {
    const kept = args.keepRects.map((rect) => clipRect(rect, args.frame)).filter((r): r is Rect => r !== null);
    const xs = [...new Set([0, args.frame.width, ...kept.flatMap((r) => [r.x, r.x + r.width])])].sort((a, b) => a - b);
    const ys = [...new Set([0, args.frame.height, ...kept.flatMap((r) => [r.y, r.y + r.height])])].sort((a, b) => a - b);
    for (let xi = 0; xi + 1 < xs.length; xi += 1) {
      for (let yi = 0; yi + 1 < ys.length; yi += 1) {
        const cell: Rect = { x: xs[xi]!, y: ys[yi]!, width: xs[xi + 1]! - xs[xi]!, height: ys[yi + 1]! - ys[yi]! };
        const covered = kept.some((r) => cell.x >= r.x && cell.y >= r.y && cell.x + cell.width <= r.x + r.width && cell.y + cell.height <= r.y + r.height);
        if (!covered && cell.width > 0 && cell.height > 0) masks.push(cell);
      }
    }
  }
  return masks;
}

/** Apply opaque masks to raw RGBA pixels (rects in css px of the frame). */
export function applyMaskToRgba(
  pixels: Uint8Array,
  frame: ViewportSize,
  rects: readonly Rect[],
  rgba: readonly [number, number, number, number] = [255, 0, 255, 255],
): void {
  if (pixels.length !== frame.width * frame.height * 4) {
    throw new FrameRejectedError('invalid_pixels', 'pixel buffer size does not match frame');
  }
  for (const rect of rects) {
    const clipped = clipRect(rect, frame);
    if (!clipped) continue;
    for (let y = Math.floor(clipped.y); y < Math.ceil(clipped.y + clipped.height); y += 1) {
      for (let x = Math.floor(clipped.x); x < Math.ceil(clipped.x + clipped.width); x += 1) {
        if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) continue;
        const at = (y * frame.width + x) * 4;
        pixels[at] = rgba[0]; pixels[at + 1] = rgba[1]; pixels[at + 2] = rgba[2]; pixels[at + 3] = rgba[3];
      }
    }
  }
}

export interface BuildSanitizedFrameInput {
  pngBytes: Uint8Array;
  viewport: ViewportSize;
  crop: Rect;
  questions?: FrameQuestion[];
  /** Question ids whose target lives inside an unmaskable surface (iframe/canvas/...). */
  uncoveredQuestionIds?: string[];
}

export function buildSanitizedFrame(input: BuildSanitizedFrameInput): SanitizedFrame {
  const bytes = stripPngAncillaryChunks(input.pngBytes);
  const size = pngSize(bytes);
  const expectedWidth = Math.round(input.crop.width);
  const expectedHeight = Math.round(input.crop.height);
  if (size.width !== expectedWidth || size.height !== expectedHeight) {
    // Controlled downscale: sent image may be smaller than the css crop as long as
    // the aspect ratio matches (geometry mapping inverts the scale deterministically).
    const cropAspect = input.crop.width / input.crop.height;
    const sentAspect = size.width / size.height;
    const aspectMatches = Math.abs(cropAspect - sentAspect) / cropAspect <= 0.01;
    if (!aspectMatches || size.width > expectedWidth || size.height > expectedHeight) {
      throw new FrameRejectedError('frame_size_mismatch', `expected ${expectedWidth}x${expectedHeight} (or a proportional downscale), got ${size.width}x${size.height}`);
    }
  }
  if (size.width * size.height > MAX_FRAME_MEGAPIXELS) {
    throw new FrameRejectedError('frame_too_large', 'frame exceeds the 4 megapixel cap; use an approved crop (inconclusive)');
  }
  if (bytes.byteLength > MAX_FRAME_BYTES) {
    throw new FrameRejectedError('frame_too_large', 'encoded frame exceeds the 768 KiB cap (inconclusive)');
  }
  if (Math.max(size.width, size.height) > MAX_FRAME_SIDE) {
    throw new FrameRejectedError('frame_too_large', 'frame longest side exceeds 1280px without downscale (inconclusive)');
  }
  return new SanitizedFrame({
    bytes,
    mime: 'image/png',
    width: size.width,
    height: size.height,
    viewport: input.viewport,
    crop: input.crop,
    digest: sha256Bytes(bytes),
    excludedQuestionIds: [...(input.uncoveredQuestionIds ?? [])],
  });
}
