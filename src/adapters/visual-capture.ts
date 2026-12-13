import type { Page } from '@playwright/test';
import { MAX_FRAME_BYTES, MAX_FRAME_SIDE, planMaskRects, pngSize, stripPngAncillaryChunks } from '../visual/frame.js';
import type { Rect } from '../visual/geometry.js';

// Capture-time helpers for WebPlaywrightAdapter.captureVisualFrame: element
// masking via Playwright handles and pixel masks, approved-canvas unmasking,
// and controlled downscale to <=1280px.

export interface VisualCaptureSpec {
  crop: Rect;
  expectedLocation?: { origin: string; path: string };
  sensitiveSelectors?: string[];
  unknownSelectors?: string[];
  keepSelectors?: string[];
  /** Selectors (e.g. approved canvas regions) that must NOT be masked. */
  unmaskSelectors?: string[];
}

export interface VisualCaptureResult {
  png: Buffer;
  sentWidth: number;
  sentHeight: number;
  sensitiveRects: Rect[];
  unknownRects: Rect[];
  keepRects: Rect[];
}

async function rectsOf(page: Page, selectors: string[], unmaskSelectors: string[]): Promise<Rect[]> {
  return page.evaluate(([sels, unmask]) => {
    const out: Array<{ x: number; y: number; width: number; height: number }> = [];
    for (const sel of sels) {
      for (const element of Array.from(document.querySelectorAll(sel))) {
        if (unmask.some((candidate) => element.matches(candidate))) continue;
        const rect = element.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) out.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
      }
    }
    return out;
  }, [selectors, unmaskSelectors] as const);
}

async function maskHandles(page: Page, selectors: string[], unmaskSelectors: string[]) {
  const handles = [];
  for (const selector of selectors) {
    const locator = page.locator(selector);
    const count = await locator.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const item = locator.nth(i);
      if (!(await item.isVisible().catch(() => false))) continue;
      const unmasked = await item.evaluate((element, unmask) => unmask.some((candidate) => element.matches(candidate)), unmaskSelectors).catch(() => false);
      if (!unmasked) handles.push(item);
    }
  }
  return handles;
}

async function paintMaskedFrame(page: Page, png: Buffer, crop: Rect, masks: Rect[]) {
  const size = pngSize(png);
  const scale = Math.min(1, MAX_FRAME_SIDE / Math.max(size.width, size.height));
  if (masks.length === 0 && scale === 1) return { png, ...size };
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  const browser = page.context().browser();
  if (!browser) throw new Error('no browser for frame sanitization');
  const decoder = await browser.newPage();
  try {
    const encoded = await decoder.evaluate(async ({ image, crop, masks, width, height }) => {
      const bytes = Uint8Array.from(atob(image), (char) => char.charCodeAt(0));
      const source = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(source.width, source.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(source, 0, 0);
      source.close();
      ctx.fillStyle = '#ff00ff';
      for (const rect of masks) {
        const x1 = Math.floor(rect.x * canvas.width / crop.width);
        const y1 = Math.floor(rect.y * canvas.height / crop.height);
        const x2 = Math.ceil((rect.x + rect.width) * canvas.width / crop.width);
        const y2 = Math.ceil((rect.y + rect.height) * canvas.height / crop.height);
        ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
      }
      const output = new OffscreenCanvas(width, height);
      output.getContext('2d')!.drawImage(canvas, 0, 0, width, height);
      const blob = await output.convertToBlob({ type: 'image/png' });
      const result = await blob.arrayBuffer();
      return Array.from(new Uint8Array(result));
    }, { image: png.toString('base64'), crop, masks, width, height });
    return { png: Buffer.from(encoded), width, height };
  } finally {
    await decoder.close();
  }
}

export async function captureVisualFrameWithPage(page: Page, spec: VisualCaptureSpec): Promise<VisualCaptureResult> {
  const unknownSelectors = spec.unknownSelectors?.length ? spec.unknownSelectors : ['iframe', 'canvas', 'video'];
  const unmaskSelectors = spec.unmaskSelectors ?? [];
  const sensitiveRects = await rectsOf(page, spec.sensitiveSelectors ?? [], []);
  const unknownRects = await rectsOf(page, unknownSelectors, unmaskSelectors);
  const keepRects = spec.keepSelectors?.length ? await rectsOf(page, spec.keepSelectors, []) : [];

  // Compute padded masks and the complement of any approved keep regions in crop coordinates.
  const relative = (rect: Rect) => ({ ...rect, x: rect.x - spec.crop.x, y: rect.y - spec.crop.y });
  const maskPlan = planMaskRects({
    frame: { width: spec.crop.width, height: spec.crop.height },
    ...(spec.keepSelectors !== undefined ? { keepRects: keepRects.map(relative) } : {}),
    sensitiveRects: sensitiveRects.map(relative),
    unknownRects: unknownRects.map(relative),
  });

  const sensitiveHandles = await maskHandles(page, spec.sensitiveSelectors ?? [], []);
  const unknownHandles = await maskHandles(page, unknownSelectors, unmaskSelectors);
  const handles = [...sensitiveHandles, ...unknownHandles];
  const png = await page.screenshot({
    clip: spec.crop, scale: 'css', maskColor: '#ff00ff',
    ...(handles.length ? { mask: handles } : {}),
  });
  const sent = await paintMaskedFrame(page, png, spec.crop, maskPlan);
  return { png: sent.png, sentWidth: sent.width, sentHeight: sent.height, sensitiveRects, unknownRects, keepRects };
}

/** Decode locally in an isolated page. The target page never receives baseline data. */
export async function changedVisualPixels(page: Page, current: Uint8Array, baseline: Uint8Array): Promise<number> {
  if (baseline.byteLength > MAX_FRAME_BYTES) throw new Error('baseline exceeds image cap');
  const cleanBaseline = stripPngAncillaryChunks(baseline);
  const a = pngSize(current);
  const b = pngSize(cleanBaseline);
  if (Math.max(b.width, b.height) > MAX_FRAME_SIDE) throw new Error('baseline exceeds image dimensions');
  if (a.width !== b.width || a.height !== b.height) return 1;
  if (Buffer.from(current).equals(cleanBaseline)) return 0;
  const browser = page.context().browser();
  if (!browser) throw new Error('no browser for baseline comparison');
  const decoder = await browser.newPage();
  try {
    return await decoder.evaluate(async ([images, width, height]) => {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      const decode = async (data: number[]) => {
        const image = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/png' }));
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(image, 0, 0);
        image.close();
        return ctx.getImageData(0, 0, width, height).data;
      };
      const first = await decode(images[0]!);
      const second = await decode(images[1]!);
      let changed = 0;
      for (let i = 0; i < first.length; i += 4) {
        if (first[i] !== second[i] || first[i + 1] !== second[i + 1] || first[i + 2] !== second[i + 2] || first[i + 3] !== second[i + 3]) changed += 1;
      }
      return changed / (width * height);
    }, [[Array.from(current), Array.from(cleanBaseline)], a.width, a.height] as const);
  } finally {
    await decoder.close();
  }
}
