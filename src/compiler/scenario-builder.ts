import { emitFeature } from './gherkin-emitter.js';

export interface CompilerManifest { actors: string[]; targets: string[] }
export interface ScenarioStep { keyword: 'Given' | 'When' | 'Then'; text: string; lowConfidence?: boolean; target?: string; at?: number }
export interface Scenario { name: string; steps: ScenarioStep[]; lowConfidence: boolean }
export interface BuildResult { scenario: Scenario; questions: Array<{ question: string; step: number }>; feature: string }
export interface RecordedEvent { at?: number; type: string; url?: string; note?: string; label?: string; selector?: string; value?: string; tag?: string }

function hasWord(text: string, words: string[]): boolean {
  return words.some((word) => new RegExp(`\\b${word}\\b`, 'i').test(text));
}

function splitLines(input: string): string[] {
  return input.split(/\r?\n+/).map((line) => line.trim()).filter(Boolean);
}

function eventToStepText(event: RecordedEvent): string | undefined {
  if (event.type === 'recording-start' && event.url) return `navigate to ${event.url}`;
  if (event.type === 'change') {
    const target = event.label || event.selector || event.tag || 'field';
    return `enter "${event.value ?? ''}" into ${target}`;
  }
  if (event.type === 'click') {
    const target = event.label || event.selector || event.tag || '';
    return target ? `click the ${target}` : undefined;
  }
  return undefined;
}

export function buildScenario(input: string, manifest: CompilerManifest, recordedEvents: RecordedEvent[] = []): BuildResult {
  const lines = splitLines(input);
  const eventTexts = recordedEvents.map(eventToStepText).filter((item): item is string => Boolean(item));
  const rawSteps = lines.length ? lines : (eventTexts.length ? eventTexts : ['']);
  const questions: Array<{ question: string; step: number }> = [];
  const steps: ScenarioStep[] = rawSteps.map((raw, index) => {
    const text = raw.trim();
    const hasActor = hasWord(text, manifest.actors);
    const matchedTarget = manifest.targets.find((target) => new RegExp(`\\b${target}\\b`, 'i').test(text));
    const keyword: ScenarioStep['keyword'] = /^(given|when|then)\b/i.test(text)
      ? (text.split(/\s+/)[0]![0]!.toUpperCase() + text.split(/\s+/)[0]!.slice(1).toLowerCase()) as ScenarioStep['keyword']
      : (/^verify\b|^proves?\b|^then\b/i.test(text) ? 'Then' : 'When');
    const cleanText = text.replace(/^(?:given|when|then)\s+/i, '');
    const lowConfidence = !hasActor || !cleanText;
    if (lowConfidence) {
      questions.push({ question: `Which actor should perform “${cleanText || 'Unspecified action'}”? Available: ${manifest.actors.join(', ')}`, step: index + 1 });
    }
    return {
      keyword,
      text: cleanText || 'Unspecified action',
      lowConfidence,
      ...(matchedTarget ? { target: matchedTarget } : {}),
    };
  });
  // Recorder quarantine (B4): anything derived from raw recorder-extension
  // events is unreviewed by construction — always @low-confidence so run-command
  // blocks it until a human answers the questions and ProofGate can pass.
  const fromRecording = recordedEvents.length > 0;
  if (fromRecording) {
    questions.push({ question: 'Recording-derived steps are quarantined as @low-confidence; confirm actor/intent for each step before execution.', step: 1 });
  }
  const scenario: Scenario = { name: 'Compiled workflow', steps, lowConfidence: fromRecording || steps.some((step) => step.lowConfidence) };
  return { scenario, questions, feature: emitFeature(scenario) };
}

export function emitScenarioJson(result: BuildResult): string { return `${JSON.stringify({ scenario: result.scenario, questions: result.questions }, null, 2)}\n`; }

