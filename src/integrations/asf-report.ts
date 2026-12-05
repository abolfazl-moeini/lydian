import { z } from 'zod';
import { GateScenarioStatusSchema } from '../gate/release-gate.js';

export const AsfReportV1Schema = z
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

export const AsfReportV2Schema = z
  .object({
    schema_version: z.literal(2),
    passed: z.boolean(),
    status: GateScenarioStatusSchema,
    release_candidate: z
      .object({
        revision: z.string().min(1),
        artifact_digest: z.string().min(1),
        expected_build_id: z.string().min(1).optional(),
      })
      .optional(),
    running_build_id: z.string().min(1).optional(),
    routes: z.array(z.string().startsWith('/').max(2048)).max(32).default([]),
    visited: z.array(z.string().startsWith('/').max(2048)).max(32).default([]),
    scenarios: z
      .array(
        z.object({
          id: z.string().min(1),
          environment: z.string().min(1),
          status: GateScenarioStatusSchema,
          artifact_digest: z.string().min(1),
          running_build_id: z.string().min(1).optional(),
        }),
      )
      .default([]),
    gate_decision: z.enum(['approved', 'rejected']).optional(),
    errors: z.array(z.string().max(500)).max(50),
    runtime_log_evidence: z.array(z.string().max(500)).max(50),
  })
  .strict()
  .refine(
    (v) => {
      if (v.passed) {
        if (v.status !== 'passed') return false;
        if (v.gate_decision === 'rejected') return false;
        if (v.errors.length !== 0 || v.runtime_log_evidence.length !== 0) return false;
        if (v.scenarios.length === 0 && (v.routes.length === 0 || v.visited.length === 0)) return false;
      }
      return true;
    },
    { message: 'A passing ASF v2 report requires passed status, approved gate (if present), evidence (scenarios or visited routes), and zero errors' },
  );

export const AsfReportSchema = z.union([AsfReportV1Schema, AsfReportV2Schema]);

export type AsfReportV1 = z.infer<typeof AsfReportV1Schema>;
export type AsfReportV2 = z.infer<typeof AsfReportV2Schema>;
export type AsfReport = z.infer<typeof AsfReportSchema>;

export function parseAsfReport(value: unknown): AsfReport {
  if (typeof value === 'object' && value !== null && (value as Record<string, unknown>).schema_version === 2) {
    const res = AsfReportV2Schema.safeParse(value);
    if (res.success) return res.data;
    throw new Error(`Invalid ASF v2 report: ${res.error.issues.map((i) => i.message).join('; ')}`);
  }
  const result = AsfReportV1Schema.safeParse(value);
  if (result.success) return result.data;
  const detail = result.error.issues.map((issue) => issue.message).join('; ');
  throw new Error(`Invalid ASF report: ${detail}`);
}
