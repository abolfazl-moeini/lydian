import { z } from 'zod';
import { validateNormalizedBBox } from './geometry.js';

/** Remove an anchored ```/```json fence only; free text is left untouched. */
export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('```')) return text;
  const lines = trimmed.split(/\r?\n/);
  if (lines.length < 2 || lines[lines.length - 1]!.trim() !== '```') return text;
  const first = lines[0]!.trim();
  if (first !== '```' && !/^```[a-zA-Z0-9_-]*$/.test(first)) return text;
  return lines.slice(1, -1).join('\n');
}

export class ProviderResponseError extends Error {
  constructor(readonly code: string, message?: string) {
    super(message ?? code);
    this.name = 'ProviderResponseError';
  }
}

const foundSchema = z.object({
  id: z.string().min(1),
  status: z.literal('found'),
  bbox: z.array(z.number()).length(4),
}).strict();
const absentSchema = z.object({ id: z.string().min(1), status: z.enum(['not_found', 'uncertain']) }).strict();

export const CanonicalResultSchema = z.union([foundSchema, absentSchema]).superRefine((value, ctx) => {
  if (value.status === 'found') {
    try {
      validateNormalizedBBox(value.bbox);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'bbox must be finite, ordered, within 0..1000 and positive-area' });
    }
  }
});
export type CanonicalResult = z.infer<typeof CanonicalResultSchema>;
export interface CanonicalBatch { results: CanonicalResult[] }

function assertIdSet(results: CanonicalResult[], expectedIds: readonly string[]): void {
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

/** Strict canonical parse: exactly one result per expected id, no extra fields. */
export function parseCanonicalResponse(raw: unknown, expectedIds: readonly string[]): CanonicalBatch {
  const schema = z.object({ results: z.array(CanonicalResultSchema).max(8) }).strict();
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ProviderResponseError('invalid_response', 'response does not match the canonical schema');
  assertIdSet(parsed.data.results, expectedIds);
  return { results: parsed.data.results };
}

const nvidiaEntrySchema = z.object({
  id: z.string().min(1),
  status: z.enum(['found', 'not_found', 'uncertain']).optional(),
  bbox: z.array(z.number()).length(4).optional(),
  bbox_2d: z.array(z.number()).length(4).optional(),
  absent: z.boolean().optional(),
}).passthrough();

/**
 * Versioned NVIDIA converter (recorded shapes only). `bbox_2d` becomes `bbox`;
 * a zero box becomes not_found only with the explicit absence sentinel
 * (`absent: true` or status not_found), otherwise it stays uncertain.
 */
export function convertNvidiaResponse(raw: unknown, expectedIds: readonly string[]): CanonicalBatch {
  const schema = z.object({ results: z.array(nvidiaEntrySchema).max(8) }).passthrough();
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ProviderResponseError('invalid_response', 'nvidia response shape is not recognized');
  const results: CanonicalResult[] = parsed.data.results.map((entry) => {
    const box = entry.bbox ?? entry.bbox_2d;
    if (entry.status && entry.status !== 'found') return { id: entry.id, status: entry.status };
    if (!box) {
      if (entry.absent === true) return { id: entry.id, status: 'not_found' as const };
      throw new ProviderResponseError('invalid_response', `nvidia entry ${entry.id} has neither bbox nor absence sentinel`);
    }
    if (box.every((value) => value === 0)) {
      return entry.absent === true
        ? { id: entry.id, status: 'not_found' as const }
        : { id: entry.id, status: 'uncertain' as const };
    }
    try {
      validateNormalizedBBox(box);
    } catch {
      throw new ProviderResponseError('invalid_response', `nvidia entry ${entry.id} bbox is invalid`);
    }
    return { id: entry.id, status: 'found' as const, bbox: box as [number, number, number, number] };
  });
  assertIdSet(results, expectedIds);
  return { results };
}

/** Extract JSON text from an OpenAI-compatible chat completion; refusals/truncation are data-free failures. */
export function extractJsonContent(raw: unknown): unknown {
  const schema = z.object({
    choices: z.array(z.object({
      finish_reason: z.string().optional(),
      message: z.object({
        content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough())]).optional(),
        refusal: z.string().nullable().optional(),
      }).passthrough(),
    }).passthrough()).min(1),
  }).passthrough();
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ProviderResponseError('incomplete_response', 'provider returned no usable message');
  const choice = parsed.data.choices[0]!;
  if (choice.message.refusal || choice.finish_reason === 'content_filter') {
    throw new ProviderResponseError('policy_rejected', 'provider refused the request');
  }
  if (choice.finish_reason === 'length') throw new ProviderResponseError('incomplete_response', 'provider output was truncated');
  const content = choice.message.content;
  const text = typeof content === 'string'
    ? content
    : content?.find((part) => part.type === 'text')?.text;
  if (!text?.trim()) throw new ProviderResponseError('incomplete_response', 'provider returned empty content');
  try {
    return JSON.parse(stripCodeFence(text)) as unknown;
  } catch {
    throw new ProviderResponseError('invalid_response', 'provider content is not JSON');
  }
}

export interface ProviderUsageTokens {
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  cachedTokens?: number;
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : undefined;
}

export function extractUsageTokens(raw: unknown): ProviderUsageTokens {
  if (!raw || typeof raw !== 'object') return {};
  const usage = (raw as { usage?: Record<string, unknown> }).usage;
  if (!usage || typeof usage !== 'object') return {};
  const details = (usage.completion_tokens_details ?? {}) as Record<string, unknown>;
  const promptDetails = (usage.prompt_tokens_details ?? {}) as Record<string, unknown>;
  const out: ProviderUsageTokens = {};
  const prompt = tokenCount(usage.prompt_tokens); if (prompt !== undefined) out.promptTokens = prompt;
  const completion = tokenCount(usage.completion_tokens); if (completion !== undefined) out.completionTokens = completion;
  const reasoning = tokenCount(details.reasoning_tokens); if (reasoning !== undefined) out.reasoningTokens = reasoning;
  const cached = tokenCount(promptDetails.cached_tokens); if (cached !== undefined) out.cachedTokens = cached;
  return out;
}

export function extractUsageCostMicrousd(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object') return null;
  const usage = (raw as { usage?: { cost?: unknown; prompt_tokens?: unknown; completion_tokens?: unknown } }).usage;
  if (!usage) return null;
  if (typeof usage.cost === 'number' && Number.isFinite(usage.cost) && usage.cost >= 0) {
    return Math.round(usage.cost * 1_000_000);
  }
  return null;
}
