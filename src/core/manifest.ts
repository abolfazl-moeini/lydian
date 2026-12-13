import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { parse as parseYaml } from 'yaml';
import { visualGroundingManifestSchema } from '../visual/config.js';

const targetSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('web'),
    driver: z.string(),
    base_url: z.string().url(),
    debugger: z.string().optional(),
    ignore_https_errors: z.boolean().optional(),
    extra_headers_env: z.record(z.string(), z.string()).optional(),
    block_external_origins: z.boolean().optional(),
    allowed_origins: z.array(z.string().url()).optional(),
  }).strict(),
  z.object({ type: z.literal('mobile_flutter'), driver: z.string(), regression_driver: z.string().optional(), debugger: z.string().optional() }).strict(),
  z.object({ type: z.literal('mobile_native'), driver: z.string(), debugger: z.string().optional() }).strict(),
  z.object({ type: z.literal('desktop_native'), driver: z.string(), app_name: z.string().optional(), visual_fallback: z.string().optional(), debugger: z.string().optional() }).strict(),
  z.object({ type: z.literal('desktop_electron'), driver: z.string(), debugger: z.string().optional() }).strict(),
  z.object({
    type: z.literal('http'),
    base_url: z.string().url(),
    openapi: z.string().min(1).optional(),
    ignore_https_errors: z.boolean().optional(),
    extra_headers_env: z.record(z.string(), z.string()).optional(),
  }).strict(),
]);

const invariantSchema = z.object({
  id: z.string().min(1),
  target: z.string().optional(),
  method: z.string().optional(),
  path: z.string().optional(),
  command: z.string().optional(),
  expect_json: z.unknown().optional(),
  expect_status: z.number().int().optional(),
}).strict().superRefine((value, ctx) => {
  if (!value.path && !value.command) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'invariant requires path or command' });
  }
});

const seedProfileSchema = z.object({
  name: z.string().min(1),
  target: z.string().min(1),
  method: z.string().optional(),
  path: z.string().min(1),
  body: z.unknown().optional(),
}).strict();

const manifestSchema = z.object({
  project: z.string().min(1), reset_hook: z.string().min(1),
  reset_before_run: z.boolean().optional(),
  invariants: z.array(invariantSchema).optional(),
  seed_profiles: z.array(seedProfileSchema).optional(),
  targets: z.record(z.string(), targetSchema).refine((v) => Object.keys(v).length > 0),
  actors: z.record(z.string(), z.object({ role: z.string().min(1), allowed_targets: z.array(z.string()) }).strict()),
  visual_grounding: visualGroundingManifestSchema.optional(),
}).strict();

export type AppManifest = z.infer<typeof manifestSchema>;

export function parseManifest(rawYaml: unknown): AppManifest {
  const data = typeof rawYaml === 'string' ? parseYaml(rawYaml) : rawYaml;
  const manifest = manifestSchema.parse(data);
  for (const [actorId, actor] of Object.entries(manifest.actors)) {
    for (const targetId of actor.allowed_targets) {
      if (!manifest.targets[targetId]) throw new Error(`Actor "${actorId}" references unknown target "${targetId}"`);
    }
  }
  for (const targetId of [
    ...(manifest.invariants ?? []).map((item) => item.target),
    ...(manifest.seed_profiles ?? []).map((item) => item.target),
  ].filter((value): value is string => Boolean(value))) {
    if (!manifest.targets[targetId]) throw new Error(`manifest references unknown target "${targetId}"`);
  }
  for (const ref of manifest.visual_grounding?.capture_profiles ?? []) {
    const target = manifest.targets[ref.target];
    if (!target) throw new Error(`visual_grounding capture profile references unknown target "${ref.target}"`);
    if (target.type !== 'web') throw new Error(`visual_grounding capture profile target "${ref.target}" must be a web target`);
  }
  return manifest;
}

export async function loadManifest(filePath: string): Promise<AppManifest> {
  return parseManifest(await readFile(filePath, 'utf8'));
}
