import { createHash } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { IMAGE_PROCESSING_VERSION, MASK_POLICY_VERSION } from './frame.js';
import { CanonicalResultSchema, type CanonicalBatch } from './provider-response.js';

// Cache keys bind the masked frame digest to project/profile/crop/provider/model
// and every version that can change meaning. Callers check policy BEFORE any read.

export const CACHE_SCHEMA_VERSION = 1;
export const PROMPT_VERSION = 'locate-batch-v1';
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export interface VisionCacheKeyInput {
  frameDigest: string;
  project: string;
  environment: string;
  actor: string;
  target: string;
  crop: { x: number; y: number; width: number; height: number };
  provider: string;
  model: string;
  questionIds: string[];
  responseParams?: Record<string, unknown>;
  modelOptions?: {
    responseAdapter?: string;
    coordinateSpace?: string;
    structuredOutput?: string;
    reasoningBudget?: number;
    maxOutputTokens?: number;
  };
}

export function cacheKeyFor(input: VisionCacheKeyInput): string {
  const material = {
    v: CACHE_SCHEMA_VERSION,
    frameDigest: input.frameDigest,
    project: input.project,
    environment: input.environment,
    actor: input.actor,
    target: input.target,
    crop: input.crop,
    provider: input.provider,
    model: input.model,
    imageVersion: IMAGE_PROCESSING_VERSION,
    maskPolicyVersion: MASK_POLICY_VERSION,
    promptVersion: PROMPT_VERSION,
    questionIds: [...input.questionIds].sort(),
    responseParams: input.responseParams ?? {},
    modelOptions: input.modelOptions ?? {},
  };
  return createHash('sha256').update(stable(material)).digest('hex');
}

export interface StoredVisionResponse { response: CanonicalBatch; source: string; model?: string | undefined }

const storedSchema = z.object({
  version: z.literal(CACHE_SCHEMA_VERSION),
  storedAt: z.number(),
  expiresAt: z.number(),
  source: z.string().min(1),
  model: z.string().min(1).optional(),
  response: z.object({ results: z.array(CanonicalResultSchema).max(8) }).strict(),
}).strict();

function servable(value: StoredVisionResponse): StoredVisionResponse | null {
  // uncertain results are never served from cache (they may be transient on the page)
  if (value.response.results.some((result) => result.status === 'uncertain')) return null;
  return value;
}

export interface VisionCache {
  get(key: string): Promise<StoredVisionResponse | null>;
  set(key: string, value: StoredVisionResponse): Promise<void>;
}

interface CacheOptions { ttlMs?: number; now?: () => number }

export class MemoryVisionCache implements VisionCache {
  private readonly entries = new Map<string, { value: StoredVisionResponse; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly maxEntries: number;

  constructor(options: CacheOptions & { maxEntries?: number } = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.now = options.now ?? Date.now;
    this.maxEntries = options.maxEntries ?? 256;
  }

  async get(key: string): Promise<StoredVisionResponse | null> {
    const hit = this.entries.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= this.now()) { this.entries.delete(key); return null; }
    return servable(hit.value);
  }

  async set(key: string, value: StoredVisionResponse): Promise<void> {
    if (value.response.results.some((result) => result.status === 'uncertain')) return;
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }
}

interface DiskOptions extends CacheOptions { dir: string; maxRecords?: number; maxBytes?: number }

function assertKey(key: string): string {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('vision cache key must be a sha256 hex digest');
  return key;
}

export class DiskVisionCache implements VisionCache {
  private readonly dir: string;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly maxRecords: number;
  private readonly maxBytes: number;

  constructor(options: DiskOptions) {
    this.dir = options.dir;
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.now = options.now ?? Date.now;
    this.maxRecords = options.maxRecords ?? 256;
    this.maxBytes = options.maxBytes ?? 16 * 1024 * 1024;
  }

  private pathFor(key: string): string {
    return join(this.dir, `${assertKey(key)}.json`);
  }

  async get(key: string): Promise<StoredVisionResponse | null> {
    let raw: string;
    try {
      raw = await readFile(this.pathFor(key), 'utf8');
    } catch {
      return null;
    }
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      await rm(this.pathFor(key), { force: true }).catch(() => {});
      return null;
    }
    const parsed = storedSchema.safeParse(data);
    if (!parsed.success) { await rm(this.pathFor(key), { force: true }).catch(() => {}); return null; }
    if (parsed.data.expiresAt <= this.now()) { await rm(this.pathFor(key), { force: true }).catch(() => {}); return null; }
    return servable({ response: parsed.data.response, source: parsed.data.source, model: parsed.data.model });
  }

  async set(key: string, value: StoredVisionResponse): Promise<void> {
    if (value.response.results.some((result) => result.status === 'uncertain')) return;
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await this.evictToFit(key);
    const record = {
      version: CACHE_SCHEMA_VERSION,
      storedAt: this.now(),
      expiresAt: this.now() + this.ttlMs,
      source: value.source,
      model: value.model,
      response: value.response,
    };
    const target = this.pathFor(key);
    const temporary = `${target}.${process.pid}.tmp`;
    const handle = await open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(record)}\n`, 'utf8');
    } finally {
      await handle.close();
    }
    await rename(temporary, target);
  }

  private async evictToFit(incomingKey: string): Promise<void> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return;
    }
    const records = names.filter((name) => /^[0-9a-f]{64}\.json$/.test(name) && name !== `${incomingKey}.json`);
    let totalBytes = 0;
    const withMeta: Array<{ name: string; bytes: number; expiresAt: number }> = [];
    for (const name of records) {
      try {
        const info = await stat(join(this.dir, name));
        totalBytes += info.size;
        withMeta.push({ name, bytes: info.size, expiresAt: info.mtimeMs });
        if (info.mtimeMs <= this.now() - this.ttlMs) await rm(join(this.dir, name), { force: true });
      } catch { /* raced removal */ }
    }
    withMeta.sort((a, b) => a.expiresAt - b.expiresAt); // oldest first
    while (withMeta.length > 0 && (withMeta.length >= this.maxRecords || totalBytes >= this.maxBytes)) {
      const victim = withMeta.shift()!;
      totalBytes -= victim.bytes;
      await rm(join(this.dir, victim.name), { force: true }).catch(() => {});
    }
  }
}

/** In-process single-flight: concurrent identical keys share one provider call. */
export class SingleFlight {
  private readonly inflight = new Map<string, Promise<unknown>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const promise = fn().finally(() => { this.inflight.delete(key); });
    this.inflight.set(key, promise as Promise<unknown>);
    return promise;
  }
}
