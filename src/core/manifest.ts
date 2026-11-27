import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { parse as parseYaml } from 'yaml';

const targetSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('web'), driver: z.string(), base_url: z.string().url(), debugger: z.string().optional() }).strict(),
  z.object({ type: z.literal('mobile_flutter'), driver: z.string(), regression_driver: z.string().optional(), debugger: z.string().optional() }).strict(),
  z.object({ type: z.literal('mobile_native'), driver: z.string(), debugger: z.string().optional() }).strict(),
  z.object({ type: z.literal('desktop_native'), driver: z.string(), app_name: z.string().optional(), visual_fallback: z.string().optional(), debugger: z.string().optional() }).strict(),
  z.object({ type: z.literal('desktop_electron'), driver: z.string(), debugger: z.string().optional() }).strict(),
  z.object({ type: z.literal('http'), base_url: z.string().url() }).strict(),
]);

const manifestSchema = z.object({
  project: z.string().min(1), reset_hook: z.string().min(1),
  targets: z.record(z.string(), targetSchema).refine((v) => Object.keys(v).length > 0),
  actors: z.record(z.string(), z.object({ role: z.string().min(1), allowed_targets: z.array(z.string()) }).strict()),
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
  return manifest;
}

export async function loadManifest(filePath: string): Promise<AppManifest> {
  return parseManifest(await readFile(filePath, 'utf8'));
}
