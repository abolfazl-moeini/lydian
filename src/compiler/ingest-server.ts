import { createServer, type IncomingMessage } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';
import { redactSecrets } from '../evidence/redact.js';

export interface IngestArchive { files: Record<string, Uint8Array>; directory: string }
export interface IngestOptions { maxBytes?: number; onArchive?: (archive: IngestArchive) => Promise<void> }
export interface IngestServerHandle { url: string; close(): Promise<void> }

async function readBody(request: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('upload exceeds size limit');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function safePath(name: string): boolean {
  return !isAbsolute(name) && !name.includes('\\') && !relative('.', name).startsWith('..') && !name.split('/').includes('..');
}

export async function startIngestServer(port: number, output: string, options: IngestOptions = {}): Promise<IngestServerHandle> {
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/api/ingest') { response.writeHead(404).end(); return; }
    try {
      const archiveBytes = await readBody(request, options.maxBytes ?? 25 * 1024 * 1024);
      const unpacked = unzipSync(archiveBytes);
      const files: Record<string, Uint8Array> = {};
      let total = 0;
      for (const [name, contents] of Object.entries(unpacked)) {
        total += contents.byteLength;
        if (!safePath(name) || total > (options.maxBytes ?? 25 * 1024 * 1024)) throw new Error('invalid or oversized ZIP entry');
        if (name.endsWith('/')) continue;
        const basename = name.split('/').at(-1)!;
        if (!basename) throw new Error('invalid empty ZIP filename');
        if (Object.hasOwn(files, basename)) throw new Error(`duplicate archive filename: ${basename}`);
        files[basename] = contents;
      }
      const archiveId = randomUUID();
      const directory = join(output, archiveId);
      await mkdir(directory, { recursive: true });
      for (const [name, data] of Object.entries(files)) {
        const path = join(directory, name);
        let content: string | Uint8Array = data;
        if (name === 'events.json') {
          const eventData = redactSecrets(JSON.parse(strFromU8(data))) as { screenshots?: Record<string, string> };
          for (const [label, base64] of Object.entries(eventData.screenshots ?? {})) {
            if (!/^[a-z]+$/.test(label) || base64.length > 20 * 1024 * 1024) continue;
            await writeFile(join(directory, `${label}.png`), Buffer.from(base64, 'base64'), { mode: 0o600 });
          }
          delete eventData.screenshots;
          content = `${JSON.stringify(eventData, null, 2)}\n`;
        } else if (name === 'network.har') {
          content = `${JSON.stringify(redactSecrets(JSON.parse(strFromU8(data))), null, 2)}\n`;
        }
        await writeFile(path, content, { mode: 0o600 });
      }
      if (options.onArchive) await options.onArchive({ files, directory });
      response.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'received', archive_id: archiveId }));
    } catch (error) {
      response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: error instanceof Error ? error.message : 'invalid archive' }));
    }
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to bind local ingest server');
  return { url: `http://127.0.0.1:${address.port}`, close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) };
}
