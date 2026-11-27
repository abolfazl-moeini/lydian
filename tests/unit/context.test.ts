import { describe, expect, it } from 'vitest';
import { SharedTestContext, interpolate } from '../../src/core/context.js';

describe('SharedTestContext', () => {
  it('isolates actor sessions and expands variables recursively', () => {
    const context = new SharedTestContext();
    context.setSession('applicant', 'web', { id: 'a', actorId: 'applicant', targetId: 'web' });
    context.setSession('reviewer', 'web', { id: 'b', actorId: 'reviewer', targetId: 'web' });
    expect(context.getSession('applicant', 'web').id).toBe('a');
    expect(context.getSession('reviewer', 'web').id).toBe('b');
    context.setVar('item_id', '42');
    expect(interpolate({ id: '$item_id', nested: '${item_id}' }, context.vars)).toEqual({ id: '42', nested: '42' });
    expect(() => interpolate('$missing', context.vars)).toThrow(/undefined/i);
    expect(context.correlationId).toMatch(/^e2e-/);
  });
});
