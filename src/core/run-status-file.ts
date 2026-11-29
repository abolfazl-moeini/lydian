import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { RunStatusSchema } from './status.js';
import { redactSecrets } from '../evidence/redact.js';

export const StepResultSchema = z
  .object({
    step_index: z.number().int().nonnegative(),
    step_text: z.string(),
    feature_line: z.number().int().positive(),
    status: RunStatusSchema,
    layers: z.record(z.string(), z.boolean()).optional(),
    message: z.string().optional(),
    actors: z.array(z.string()).optional(),
    targets: z.array(z.string()).optional(),
  })
  .strict();

export const RunStatusFileSchema = z
  .object({
    status: RunStatusSchema,
    steps: z.array(StepResultSchema).max(500),
  })
  .strict();

export type RunStatusFile = z.infer<typeof RunStatusFileSchema>;

export async function writeRunStatusFile(path: string, value: RunStatusFile): Promise<void> {
  const parsed = RunStatusFileSchema.parse(value);
  const safe = redactSecrets(parsed);
  await writeFile(path, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 });
}

export async function readRunStatusFile(path: string): Promise<RunStatusFile | undefined> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
  const result = RunStatusFileSchema.safeParse(parsed);
  if (!result.success) return undefined;
  return result.data;
}
