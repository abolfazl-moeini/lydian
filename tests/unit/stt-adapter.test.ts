import { describe, expect, it } from 'vitest';
import { transcribeAudio, type AudioConverter, type WhisperInference } from '../../src/compiler/stt-adapter.js';

describe('transcribeAudio', () => {
  it('converts WebM to mono 16kHz WAV and returns timestamped words', async () => {
    let converted = false;
    const converter: AudioConverter = { toWav16kMono: async (audio) => { converted = audio.byteLength > 0; return new Uint8Array([2]); } };
    const inference: WhisperInference = { transcribe: async (_wav, language) => ({ text: 'تایید کن', words: [{ word: 'تایید', start: 0, end: 0.4 }], language }) };
    const result = await transcribeAudio(new Uint8Array([1]), converter, inference);
    expect(converted).toBe(true);
    expect(result.language).toBe('fa');
    expect(result.words[0]?.start).toBe(0);
  });
});
