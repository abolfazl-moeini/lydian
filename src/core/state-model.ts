import { createActor, createMachine } from 'xstate';

export type ItemState = 'draft' | 'pending' | 'approved';
export type WorkflowEvent = { type: 'submit' } | { type: 'approve'; actor: string } | { type: 'open-review' };

export const workflowMachine = createMachine({
  id: 'item-workflow',
  initial: 'draft',
  states: {
    draft: { on: { submit: 'pending' } },
    pending: { on: { approve: 'approved', 'open-review': 'pending' } },
    approved: { on: { 'open-review': 'approved' } },
  },
});

export function transitionItem(state: ItemState, event: WorkflowEvent): ItemState {
  if (event.type === 'approve' && event.actor !== 'reviewer') throw new Error('Forbidden: only reviewer can approve');
  if (event.type === 'open-review' && state === 'draft') throw new Error('Prerequisite X is required before opening page C');
  const actor = createActor(workflowMachine);
  actor.start();
  if (state === 'pending' || state === 'approved') actor.send({ type: 'submit' });
  if (state === 'approved') actor.send({ type: 'approve' });
  const before = actor.getSnapshot().value as ItemState;
  actor.send(event.type === 'approve' ? { type: 'approve' } : { type: event.type });
  const after = actor.getSnapshot().value as ItemState;
  actor.stop();
  if (before === after && event.type !== 'open-review') throw new Error(`Cannot ${event.type} item from ${state}`);
  return after;
}
