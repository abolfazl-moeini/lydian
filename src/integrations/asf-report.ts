import { z } from 'zod';

export const AsfReportSchema = z
  .object({
    passed: z.boolean(),
    routes: z.array(z.string().startsWith('/').max(2048)).max(32),
    visited: z.array(z.string().startsWith('/').max(2048)).max(32),
    errors: z.array(z.string().max(500)).max(50),
    runtime_log_evidence: z.array(z.string().max(500)).max(50),
  })
  .strict()
  .refine(
    (v) => {
      if (v.passed) {
        if (v.routes.length === 0 || v.visited.length === 0) return false;
        if (v.errors.length !== 0 || v.runtime_log_evidence.length !== 0) return false;
      }
      return true;
    },
    { message: 'A passing ASF report requires visited routes and no errors or runtime-log evidence' },
  );

export type AsfReport = z.infer<typeof AsfReportSchema>;

export function parseAsfReport(value: unknown): AsfReport {
  const result = AsfReportSchema.safeParse(value);
  if (result.success) return result.data;
  const detail = result.error.issues.map((issue) => issue.message).join('; ');
  throw new Error(`Invalid ASF report: ${detail}`);
}
