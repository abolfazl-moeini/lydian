import { z } from 'zod';
import { validateNormalizedBBox, type NormalizedBBox } from './geometry.js';
import {
  parseCanonicalResponse,
  ProviderResponseError,
  type CanonicalBatch,
  type CanonicalResult,
  stripCodeFence,
} from './provider-response.js';
export { stripCodeFence };

// Versioned response adapters + coordinate-space converters. Adapters only
// normalize shapes produced by recorded provider outputs; anything else is rejected.

export type CoordinateSpace = 'norm_1000' | 'norm_1000_yx' | 'norm_0_1' | 'pixel';
export type StructuredOutputMode = 'json_schema' | 'json_object' | 'prompt_json';

export interface ResponseAdapterOptions {
  responseAdapter: string;
  coordinateSpace: CoordinateSpace;
  imageSize?: { width: number; height: number };
}

export interface AdapterQuestion { id: string; label: string }

/** Convert a provider box into canonical [x1,y1,x2,y2] in 0..1000, rejecting invalid boxes. */
export function convertCoordinateSpace(box: readonly number[], space: CoordinateSpace, imageSize?: { width: number; height: number }): NormalizedBBox {
  if (box.length !== 4 || box.some((value) => !Number.isFinite(value))) {
    throw new ProviderResponseError('invalid_response', 'bbox must have four finite coordinates');
  }
  const [a, b, c, d] = box as [number, number, number, number];
  let converted: NormalizedBBox;
  switch (space) {
    case 'norm_1000':
      converted = [a, b, c, d];
      break;
    case 'norm_1000_yx': // [ymin,xmin,ymax,xmax]
      converted = [b, a, d, c];
      break;
    case 'norm_0_1':
      converted = [a * 1000, b * 1000, c * 1000, d * 1000];
      break;
    case 'pixel': {
      if (!imageSize || imageSize.width <= 0 || imageSize.height <= 0) {
        throw new ProviderResponseError('invalid_response', 'pixel coordinate space requires the sent image size');
      }
      converted = [(a / imageSize.width) * 1000, (b / imageSize.height) * 1000, (c / imageSize.width) * 1000, (d / imageSize.height) * 1000];
      break;
    }
  }
  try {
    return validateNormalizedBBox(converted.map((value) => Math.round(value * 1000) / 1000) as unknown as NormalizedBBox);
  } catch {
    throw new ProviderResponseError('invalid_response', 'converted bbox is inverted, empty or out of range');
  }
}

function assertExactIds(results: CanonicalResult[], expectedIds: readonly string[]): void {
  const seen = new Set<string>();
  for (const result of results) {
    if (seen.has(result.id)) throw new ProviderResponseError('duplicate_id', `duplicate result id ${result.id}`);
    seen.add(result.id);
    if (!expectedIds.includes(result.id)) throw new ProviderResponseError('unknown_id', `unknown result id ${result.id}`);
  }
  for (const id of expectedIds) {
    if (!seen.has(id)) throw new ProviderResponseError('missing_id', `missing result id ${id}`);
  }
}

const looseEntrySchema = z.object({
  id: z.string().min(1).optional(),
  label: z.string().min(1).optional(),
  status: z.enum(['found', 'not_found', 'uncertain']).optional(),
  found: z.boolean().optional(),
  bbox: z.union([z.array(z.number()).length(4), z.null()]).optional(),
  bbox_2d: z.union([z.array(z.number()).length(4), z.null()]).optional(),
  absent: z.boolean().optional(),
}).passthrough();

type LooseEntry = z.infer<typeof looseEntrySchema>;

function entryToResult(
  entry: LooseEntry,
  questions: AdapterQuestion[],
  options: ResponseAdapterOptions,
): CanonicalResult {
  const byLabel = new Map(questions.map((q) => [q.label, q.id]));
  const id = entry.id ?? (entry.label ? byLabel.get(entry.label) : undefined);
  if (!id) throw new ProviderResponseError('unknown_id', `entry label ${String(entry.label)} is not a prompted target`);
  const box = entry.bbox ?? entry.bbox_2d ?? undefined;
  const zeroBox = box !== undefined && box.every((value) => value === 0);
  if (entry.found === false || entry.status === 'not_found' || entry.status === 'uncertain') {
    return { id, status: entry.status === 'uncertain' ? 'uncertain' : 'not_found' };
  }
  if (entry.absent === true && (box === undefined || zeroBox)) return { id, status: 'not_found' };
  if (!box) throw new ProviderResponseError('invalid_response', `entry ${id} has neither bbox nor explicit absence`);
  if (zeroBox) {
    // Benchmark items/array shapes key sections by label: a zero box there is the
    // recorded absence sentinel. Id-keyed results without an explicit marker stay uncertain.
    return entry.label && entry.found !== true ? { id, status: 'not_found' } : { id, status: 'uncertain' };
  }
  return { id, status: 'found', bbox: convertCoordinateSpace(box, options.coordinateSpace, options.imageSize) };
}

function entriesFromRaw(raw: unknown): LooseEntry[] {
  if (Array.isArray(raw)) {
    const parsed = z.array(looseEntrySchema).max(8).safeParse(raw);
    if (!parsed.success) throw new ProviderResponseError('invalid_response', 'top-level array shape is not recognized');
    return parsed.data;
  }
  const schema = z.object({
    results: z.array(looseEntrySchema).max(8).optional(),
    items: z.array(looseEntrySchema).max(8).optional(),
  }).passthrough();
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ProviderResponseError('invalid_response', 'response shape is not recognized');
  const entries = parsed.data.results ?? parsed.data.items;
  if (!entries) throw new ProviderResponseError('invalid_response', 'response has neither results nor items');
  return entries;
}

/**
 * NVIDIA Nemotron adapter (recorded shapes): results/items/top-level array,
 * bbox|bbox_2d, found flags and the [0,0,0,0] sentinel. A zero box with an
 * explicit found:false/items shape is not_found; a bare zero box is uncertain.
 */
export function convertNvidiaNemotronResponse(
  raw: unknown,
  questions: AdapterQuestion[],
  options: Omit<ResponseAdapterOptions, 'responseAdapter'>,
): CanonicalBatch {
  const entries = entriesFromRaw(raw);
  const results = entries.map((entry) => entryToResult(entry, questions, { ...options, responseAdapter: 'nvidia-nemotron-v1' }));
  assertExactIds(results, questions.map((q) => q.id));
  return { results };
}

export function parseResponseWithAdapter(
  raw: unknown,
  questions: AdapterQuestion[],
  options: ResponseAdapterOptions,
): CanonicalBatch {
  if (options.responseAdapter === 'nvidia-nemotron-v1') return convertNvidiaNemotronResponse(raw, questions, options);
  if (options.responseAdapter !== 'canonical-v1') {
    throw new ProviderResponseError('invalid_response', `unknown response adapter ${options.responseAdapter}`);
  }
  // Canonical results may still arrive in a different coordinate space.
  if (options.coordinateSpace === 'norm_1000') {
    return parseCanonicalResponse(raw, questions.map((q) => q.id));
  }
  const entries = entriesFromRaw(raw);
  const results = entries.map((entry) => entryToResult(entry, questions, options));
  assertExactIds(results, questions.map((q) => q.id));
  return { results };
}
