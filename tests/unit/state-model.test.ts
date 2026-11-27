import { describe, expect, it } from 'vitest';
import { transitionItem } from '../../src/core/state-model.js';

describe('workflow state model', () => {
  it('rejects unauthorized approvals and unmet prerequisites', () => {
    expect(() => transitionItem('pending', { type: 'approve', actor: 'applicant' })).toThrow(/forbidden/i);
    expect(() => transitionItem('draft', { type: 'open-review' })).toThrow(/prerequisite/i);
    expect(transitionItem('pending', { type: 'approve', actor: 'reviewer' })).toBe('approved');
  });
});
