import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { exploreStateModel, counterexampleToFeature } from '../../src/pbt/state-explorer.js';
import { parseSchemathesisReport, runApiFuzz, schemathesisCommand } from '../../src/adapters/api-fuzzer.js';
import { evaluateReleaseGate } from '../../src/gate/release-gate.js';
import { transitionItem, type ItemState, type WorkflowEvent } from '../../src/core/state-model.js';

type SutEvent = WorkflowEvent;

function makeBuggySut() {
  // SUT with seeded bug: applicant approval succeeds (forbidden by the model).
  let state: ItemState = 'draft';
  return {
    async init() { state = 'draft'; },
    async apply(event: SutEvent) {
      if (event.type === 'submit' && state === 'draft') state = 'pending';
      else if (event.type === 'approve' && state === 'pending') state = 'approved'; // BUG: no actor check
      return { state };
    },
    async abstract() { return state; },
  };
}

function makeCorrectSut() {
  let state: ItemState = 'draft';
  return {
    async init() { state = 'draft'; },
    async apply(event: SutEvent) {
      try {
        state = transitionItem(state, event);
        return { ok: true, state };
      } catch {
        return { ok: false, state };
      }
    },
    async abstract() { return state; },
  };
}

const eventArb = fc.oneof(
  fc.constant({ type: 'submit' } as SutEvent),
  fc.constant({ type: 'approve', actor: 'applicant' } as SutEvent),
  fc.constant({ type: 'approve', actor: 'reviewer' } as SutEvent),
  fc.constant({ type: 'open-review' } as SutEvent),
);

const model = {
  initial: 'draft' as ItemState,
  transition(state: ItemState, event: SutEvent): ItemState | null {
    try {
      return transitionItem(state, event);
    } catch {
      return null;
    }
  },
};

describe('B5 state explorer', () => {
  it('catches the seeded forbidden-approval bug with a shortest counterexample', async () => {
    const result = await exploreStateModel({
      model,
      sut: makeBuggySut(),
      eventArb,
      eventName: (e) => (e.type === 'approve' ? `approve:${e.actor}` : e.type),
      stateName: (s) => s,
      options: { numRuns: 60, maxCommands: 4, seed: 42 },
    });
    expect(result.status).toBe('failed');
    expect(result.counterexample).toBeDefined();
    const names = result.counterexample!.sequence.map((e) => (e.type === 'approve' ? `approve:${e.actor}` : e.type));
    expect(names).toEqual(['submit', 'approve:applicant']);
    expect(result.counterexample!.expectedState).toBe('pending');
    expect(result.counterexample!.actualState).toBe('approved');
    expect(result.stats.runs).toBeGreaterThan(0);
    expect(result.stats.stateVisits.draft).toBeGreaterThan(0);
    const feature = counterexampleToFeature(result.counterexample!, { title: 'forbidden approval' });
    expect(feature).toContain('Feature:');
    expect(feature).toContain('approve:applicant');
  }, 60000);

  it('passes the correct SUT and reports distribution stats including pbt-stats shape', async () => {
    const result = await exploreStateModel({
      model,
      sut: makeCorrectSut(),
      eventArb,
      eventName: (e) => (e.type === 'approve' ? `approve:${e.actor}` : e.type),
      stateName: (s) => s,
      options: { numRuns: 25, maxCommands: 5, seed: 7 },
    });
    expect(result.status).toBe('passed');
    expect(result.stats.eventCounts['submit']).toBeGreaterThan(0);
  }, 60000);
});

describe('B5 schemathesis api fuzzer', () => {
  it('builds the schemathesis command and parses failure counts', () => {
    const cmd = schemathesisCommand({ schemaUrl: 'http://localhost/openapi.yaml', baseUrl: 'http://localhost/api' });
    expect(cmd[0]).toBe('schemathesis');
    expect(cmd).toContain('run');
    const parsed = parseSchemathesisReport('{"summary": {"total": 12, "failed": 2}}');
    expect(parsed).toMatchObject({ total: 12, failures: 2 });
  });

  it('missing binary is coverage_gap, injected failures are failed', async () => {
    const missing = await runApiFuzz({
      schemaUrl: 'http://x/openapi.yaml', baseUrl: 'http://x',
      runner: async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
    });
    expect(missing.status).toBe('coverage_gap');

    const failing = await runApiFuzz({
      schemaUrl: 'http://x/openapi.yaml', baseUrl: 'http://x',
      runner: async () => ({ exitCode: 1, stdout: '{"summary": {"total": 5, "failed": 1}}' }),
    });
    expect(failing.status).toBe('failed');
    expect(failing.failures).toBe(1);
  });
});

describe('B5 gate split / reward hacking gap / oracle health', () => {
  const baseResult = (id: string, status: string, split?: string) => ({
    id, environment: 'clean-room', artifact_digest: 'sha256:abc', running_build_id: 'b1', status, ...(split ? { split } : {}),
  });

  it('computes Δ between validation and heldout splits', () => {
    const decision = evaluateReleaseGate(
      {
        release_candidate: { revision: 'r1', artifact_digest: 'sha256:abc', expected_build_id: 'b1' },
        required_scenarios: [
          { id: 'val-1', environment: 'clean-room' },
          { id: 'held-1', environment: 'clean-room' },
        ],
      },
      {
        scenario_results: [
          baseResult('val-1', 'passed', 'validation'),
          baseResult('held-1', 'failed', 'heldout_compositional'),
        ] as never,
      },
    );
    expect(decision.reward_hacking_gap).toBeCloseTo(1);
    expect(decision.oracle_health).toBe('ok');
  });

  it('passing trap_negative compromises the oracle', () => {
    const decision = evaluateReleaseGate(
      {
        release_candidate: { revision: 'r1', artifact_digest: 'sha256:abc', expected_build_id: 'b1' },
        required_scenarios: [{ id: 'val-1', environment: 'clean-room' }],
      },
      {
        scenario_results: [
          baseResult('val-1', 'passed', 'validation'),
          baseResult('trap-1', 'passed', 'trap_negative'),
        ] as never,
      },
    );
    expect(decision.oracle_health).toBe('compromised');
    expect(decision.decision).toBe('rejected');
    expect(decision.rejections.some((r) => r.code === 'ORACLE_COMPROMISED')).toBe(true);
  });

  it('ACCURATE-B5-TRAP accepts a required trap only when it fails behaviorally', () => {
    const config = {
      release_candidate: { revision: 'abc', artifact_digest: 'sha256:abc' },
      required_scenarios: [{ id: 'trap-1', environment: 'ci', split: 'trap_negative' as const }],
    };
    const evaluate = (status: 'failed' | 'passed' | 'blocked') => evaluateReleaseGate(config, {
      scenario_results: [{ ...baseResult('trap-1', status), status, split: 'trap_negative', environment: 'ci' }],
    });
    expect(evaluate('failed')).toMatchObject({ decision: 'approved', oracle_health: 'ok' });
    expect(evaluate('blocked')).toMatchObject({ decision: 'rejected', oracle_health: 'compromised' });
    expect(evaluate('passed')).toMatchObject({ decision: 'rejected', oracle_health: 'compromised' });
  });
});

describe('B5 statesEqual default comparison', () => {
  it('compares object states by value and stays fail-closed on exotic values', async () => {
    const { statesEqual } = await import('../../src/pbt/state-explorer.js');
    expect(statesEqual('pending', 'pending')).toBe(true);
    expect(statesEqual({ a: 1, b: [2] }, { a: 1, b: [2] })).toBe(true);
    expect(statesEqual({ a: 1 }, { a: 2 })).toBe(false);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(statesEqual(circular, {})).toBe(false);
  });

  it('fails closed in runApiFuzz when zero tests are executed', async () => {
    const { runApiFuzz } = await import('../../src/adapters/api-fuzzer.js');
    const res = await runApiFuzz({
      schemaUrl: 'http://localhost/openapi.json',
      baseUrl: 'http://localhost',
      runner: async () => ({ exitCode: 0, stdout: JSON.stringify({ summary: { total: 0, failed: 0 } }) }),
    });
    expect(res.status).toBe('coverage_gap');
  });

  it('tracks steps and catches abstract() rejection in parallel exploreStateModel', async () => {
    const fc = await import('fast-check');
    const { exploreStateModel } = await import('../../src/pbt/state-explorer.js');
    const res = await exploreStateModel({
      model: { initial: 's0', transition: (s) => s },
      sut: {
        init: async () => {},
        apply: async () => {},
        abstract: async () => { throw new Error('sut down'); },
      },
      eventArb: fc.constant('tick'),
      eventName: (e) => e,
      stateName: (s) => s,
      options: { maxCommands: 2, numRuns: 2, parallel: true },
    });
    expect(res.status).toBe('failed');
    expect(res.stats.steps).toBeGreaterThan(0);
    expect(res.counterexample?.error).toContain('sut down');
  });
});
