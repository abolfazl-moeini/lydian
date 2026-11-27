import { describe, expect, it } from 'vitest';
import { buildScenario } from '../../src/compiler/scenario-builder.js';
import { emitFeature } from '../../src/compiler/gherkin-emitter.js';
import { lintSteps } from '../../src/compiler/step-linter.js';

describe('scenario compiler', () => {
  it('marks ambiguous intent and emits questions instead of guessing an actor', () => {
    const result = buildScenario('Approve the request', { actors: ['applicant', 'reviewer'], targets: ['web_portal'] });
    expect(result.questions).toHaveLength(1);
    expect(result.feature).toContain('@low-confidence');
    expect(emitFeature(result.scenario)).toContain('Feature:');
    expect(lintSteps(['I perform an unmapped action']).unmapped).toHaveLength(1);
  });
});
