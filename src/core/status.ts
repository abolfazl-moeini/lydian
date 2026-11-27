import { createHash } from 'node:crypto';
import { z } from 'zod';

export const RUN_STATUSES = ['passed', 'failed', 'blocked', 'not_attempted', 'inconclusive', 'coverage_gap', 'confirmed_defect'] as const;
export const RunStatusSchema = z.enum(RUN_STATUSES);
export type RunStatus = z.infer<typeof RunStatusSchema>;

const countsSchema = z.object(Object.fromEntries(RUN_STATUSES.map((status) => [status, z.number().int().nonnegative()])) as Record<(typeof RUN_STATUSES)[number], z.ZodNumber>);
export const RunSummarySchema = z.object({
  run_id: z.string(), mode: z.enum(['spec', 'exploratory']), status: RunStatusSchema,
  correlation_id: z.string(), feature_file: z.string(), started_at: z.string(), finished_at: z.string(),
  counts: countsSchema, defects: z.array(z.record(z.string(), z.unknown())),
}).strict();
export type RunSummary = z.infer<typeof RunSummarySchema>;

const PRIORITY: RunStatus[] = ['confirmed_defect', 'failed', 'blocked', 'coverage_gap', 'inconclusive', 'not_attempted', 'passed'];
export function aggregateStatus(statuses: RunStatus[]): RunStatus {
  return PRIORITY.find((status) => statuses.includes(status)) ?? 'not_attempted';
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function defectFingerprint(value: unknown): string {
  return `sha256:${createHash('sha256').update(stable(value)).digest('hex')}`;
}
