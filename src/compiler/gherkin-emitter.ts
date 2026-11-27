import type { Scenario } from './scenario-builder.js';

function escapeGherkin(value: string): string { return value.replace(/[\r\n]/g, ' ').trim(); }

export function emitFeature(scenario: Scenario): string {
  const tag = scenario.lowConfidence ? '@low-confidence\n' : '';
  const steps = scenario.steps.map((step) => `  ${step.keyword} ${escapeGherkin(step.text)}`).join('\n');
  return `${tag}Feature: Cross-platform workflow\n  Scenario: ${escapeGherkin(scenario.name)}\n${steps}\n`;
}
