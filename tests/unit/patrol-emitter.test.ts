import { describe, expect, it } from 'vitest';
import { emitPatrolTest } from '../../src/adapters/patrol-emitter.js';

describe('emitPatrolTest', () => {
  it('creates deterministic Patrol source for validated actions', () => {
    const output = emitPatrolTest({ name: 'approval', steps: [{ type: 'tap', text: 'Approve' }, { type: 'native-dialog', action: 'allow' }] });
    expect(output).toContain('patrolTest');
    expect(output).toContain("$('Approve').tap()");
    expect(output).toContain('native.selectCoarseLocation');
  });
});
