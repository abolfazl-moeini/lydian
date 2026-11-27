import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export interface AudioConverter { toWav16kMono(audio: Uint8Array): Promise<Uint8Array> }
export interface WhisperWord { word: string; start: number; end: number }
export interface WhisperInference { transcribe(wav: Uint8Array, language: 'fa' | 'en'): Promise<{ text: string; words: WhisperWord[]; language: string }> }
export interface Transcription { text: string; words: WhisperWord[]; language: string }

export class FfmpegAudioConverter implements AudioConverter {
  async toWav16kMono(audio: Uint8Array): Promise<Uint8Array> {
    const directory = await mkdtemp(join(tmpdir(), 'lydian-audio-'));
    const input = join(directory, `${randomUUID()}.webm`);
    const output = join(directory, 'audio.wav');
    try {
      await writeFile(input, audio, { mode: 0o600 });
      await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', input, '-ar', '16000', '-ac', '1', '-f', 'wav', output]);
      return await readFile(output);
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
}

export class WhisperHttpInference implements WhisperInference {
  constructor(private readonly baseUrl = 'http://127.0.0.1:8080') {}
  async transcribe(wav: Uint8Array, language: 'fa' | 'en'): Promise<{ text: string; words: WhisperWord[]; language: string }> {
    const form = new FormData();
    form.set('file', new Blob([Uint8Array.from(wav).buffer as ArrayBuffer]), 'audio.wav');
    form.set('language', language);
    const response = await fetch(new URL('/inference', this.baseUrl), { method: 'POST', body: form });
    if (!response.ok) throw new Error(`whisper-server returned HTTP ${response.status}`);
    const result = await response.json() as { text?: string; words?: WhisperWord[]; language?: string };
    return { text: result.text ?? '', words: result.words ?? [], language: result.language ?? language };
  }
}

export async function transcribeAudio(audio: Uint8Array, converter: AudioConverter, inference: WhisperInference, language: 'fa' | 'en' = 'fa'): Promise<Transcription> {
  const wav = await converter.toWav16kMono(audio);
  return inference.transcribe(wav, language);
}

export async function startSttAdapter(port: number, converter: AudioConverter, inference: WhisperInference): Promise<{ close(): Promise<void> }> {
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const reqUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method !== 'POST' || reqUrl.pathname !== '/audio/transcriptions') {
      response.writeHead(404).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 25 * 1024 * 1024) { response.writeHead(413).end(); return; }
        chunks.push(Buffer.from(chunk));
      }
      const language = request.headers['x-lydian-language'] ?? reqUrl.searchParams.get('language');
      const result = await transcribeAudio(Buffer.concat(chunks), converter, inference, language === 'en' ? 'en' : 'fa');
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
    } catch {
      response.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'coverage_gap', error: 'Local speech service unavailable' }));
    }
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return { close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) };
}
