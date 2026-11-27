import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadManifest } from '../core/manifest.js';
import { buildScenario, emitScenarioJson, type RecordedEvent } from '../compiler/scenario-builder.js';
import { emitFeature } from '../compiler/gherkin-emitter.js';
import { lintSteps } from '../compiler/step-linter.js';
import { FfmpegAudioConverter, transcribeAudio, WhisperHttpInference } from '../compiler/stt-adapter.js';
import { strFromU8, unzipSync } from 'fflate';

function findEntry(archive: Record<string, Uint8Array>, filename: string): Uint8Array | undefined {
  if (archive[filename]) return archive[filename];
  const suffix = `/${filename}`;
  const key = Object.keys(archive).find((entry) => entry.endsWith(suffix));
  return key ? archive[key] : undefined;
}

export async function compileText(manifestPath: string, textPath: string, output: string): Promise<3 | 0> {
  return compileContent(manifestPath, await readFile(textPath, 'utf8'), output);
}

export async function compileAudio(manifestPath: string, audioPath: string, output: string, language: 'fa' | 'en' = 'fa'): Promise<3 | 0> {
  const audio = await readFile(audioPath);
  const transcription = await transcribeAudio(audio, new FfmpegAudioConverter(), new WhisperHttpInference(), language);
  return compileContent(manifestPath, transcription.text, output);
}

export async function compileRecording(manifestPath: string, archivePath: string, output: string, language: 'fa' | 'en' = 'fa'): Promise<3 | 0> {
  const archive = unzipSync(await readFile(archivePath));
  const eventsBytes = findEntry(archive, 'events.json');
  const events = eventsBytes
    ? JSON.parse(strFromU8(eventsBytes)) as { transcript?: string; description?: string; events?: RecordedEvent[] }
    : {};
  const audio = findEntry(archive, 'audio.webm');
  const recordedEvents = Array.isArray(events.events) ? events.events : [];
  const note = recordedEvents.find((event) => typeof event.note === 'string' && event.note.trim())?.note?.trim();
  const transcript = audio && audio.byteLength > 0
    ? (await transcribeAudio(audio, new FfmpegAudioConverter(), new WhisperHttpInference(), language)).text
    : events.transcript ?? events.description ?? note ?? '';
  return compileContent(manifestPath, transcript, output, recordedEvents);
}

async function compileContent(manifestPath: string, text: string, output: string, recordedEvents: RecordedEvent[] = []): Promise<3 | 0> {
  const manifest = await loadManifest(manifestPath);
  const result = buildScenario(text, { actors: Object.keys(manifest.actors), targets: Object.keys(manifest.targets) }, recordedEvents);
  const unmapped = lintSteps(result.scenario.steps.map((step) => step.text)).unmapped;
  if (unmapped.length) {
    result.scenario.steps.forEach((step, index) => {
      if (unmapped.includes(step.text)) {
        step.lowConfidence = true;
        result.questions.push({ question: `Map this action to a supported step: ${step.text}`, step: index + 1 });
      }
    });
    result.scenario.lowConfidence = true;
    result.feature = emitFeature(result.scenario);
  }
  await mkdir(output, { recursive: true });
  await Promise.all([
    writeFile(join(output, 'scenario.json'), emitScenarioJson(result), { mode: 0o600 }),
    writeFile(join(output, 'questions.json'), `${JSON.stringify(result.questions, null, 2)}\n`, { mode: 0o600 }),
    writeFile(join(output, 'scenario.feature'), result.feature, { mode: 0o600 }),
  ]);
  return result.questions.length ? 3 : 0;
}
