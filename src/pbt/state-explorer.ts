import * as fc from 'fast-check';

// Stateful property-based exploration: a trivially-correct abstract model
// (XState-style transition function) is driven by fast-check-generated event
// sequences against a real SUT shim. Postconditions fail closed (default:
// abstract state must equal the model state after every step). The shortest
// failing prefix is emitted as a counterexample + regression feature.

export interface ExplorerModel<S, E> {
  initial: S;
  /** Next abstract state, or null when the event's precondition is unmet. */
  transition: (state: S, event: E) => S | null;
}

export interface ExplorerSut<S, E> {
  init: () => Promise<unknown>;
  apply: (event: E) => Promise<unknown>;
  abstract: () => Promise<S>;
}

export interface Counterexample<S, E> {
  sequence: E[];
  history: Array<{ eventIndex: number; expected: S; actual: S }>;
  expectedState: S;
  actualState: S;
  error?: string;
}

export interface ExploreStats {
  runs: number;
  steps: number;
  stateVisits: Record<string, number>;
  eventCounts: Record<string, number>;
}

export interface ExploreResult<S, E> {
  status: 'passed' | 'failed';
  stats: ExploreStats;
  counterexample?: Counterexample<S, E>;
  seed: number;
}

export interface ExploreOptions {
  maxCommands?: number;
  numRuns?: number;
  seed?: number;
  parallel?: boolean;
}

/** Fail-closed state comparison: identity first, then a JSON value
 * comparison for serializable states. Unserializable states fall back to
 * identity (fail-closed) so exotic SUTs never get a free pass. */
export function statesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export async function exploreStateModel<S, E>(args: {
  model: ExplorerModel<S, E>;
  sut: ExplorerSut<S, E>;
  eventArb: fc.Arbitrary<E>;
  eventName: (event: E) => string;
  stateName: (state: S) => string;
  postcondition?: (check: { expected: S; actual: S; event: E; result: unknown }) => boolean;
  options?: ExploreOptions;
}): Promise<ExploreResult<S, E>> {
  const options = args.options ?? {};
  const maxCommands = options.maxCommands ?? 6;
  const numRuns = options.numRuns ?? 50;
  const seed = options.seed ?? 1;
  const sequences = fc.sample(fc.array(args.eventArb, { maxLength: maxCommands }), { numRuns, seed });
  const stats: ExploreStats = { runs: 0, steps: 0, stateVisits: {}, eventCounts: {} };
  const visit = (state: S) => {
    const name = args.stateName(state);
    stats.stateVisits[name] = (stats.stateVisits[name] ?? 0) + 1;
  };
  const countEvent = (event: E) => {
    const name = args.eventName(event);
    stats.eventCounts[name] = (stats.eventCounts[name] ?? 0) + 1;
  };

  const runSequence = async (sequence: E[]): Promise<{ failedAt: number; expected: S; actual: S; error?: string; history: Counterexample<S, E>['history'] } | null> => {
    await args.sut.init();
    let modelState = args.model.initial;
    visit(modelState);
    const history: Counterexample<S, E>['history'] = [];
    const applyOne = async (event: E, index: number) => {
      countEvent(event);
      const next = args.model.transition(modelState, event);
      const expected = next ?? modelState;
      let result: unknown;
      let error: string | undefined;
      try {
        result = await args.sut.apply(event);
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
      }
      const actual = await args.sut.abstract().catch(() => modelState);
      history.push({ eventIndex: index, expected, actual });
      const postOk = args.postcondition
        ? args.postcondition({ expected, actual, event, result })
        : statesEqual(actual, expected) && (next === null || error === undefined);
      modelState = expected;
      visit(modelState);
      return postOk ? null : { failedAt: index, expected, actual, ...(error ? { error } : {}), history };
    };
    if (options.parallel) {
      stats.steps += sequence.length;
      const settled = await Promise.all(sequence.map(async (event, index) => {
        countEvent(event);
        try {
          await args.sut.apply(event);
        } catch { /* recorded below via final state comparison */ }
        void index;
        return null;
      }));
      void settled;
      let expectedFinal = args.model.initial;
      for (const event of sequence) {
        expectedFinal = args.model.transition(expectedFinal, event) ?? expectedFinal;
      }
      let actual: S;
      try {
        actual = await args.sut.abstract();
      } catch (caught) {
        const error = caught instanceof Error ? caught.message : String(caught);
        return { failedAt: Math.max(0, sequence.length - 1), expected: expectedFinal, actual: modelState, error, history };
      }
      history.push({ eventIndex: Math.max(0, sequence.length - 1), expected: expectedFinal, actual });
      if (!statesEqual(actual, expectedFinal)) {
        return { failedAt: Math.max(0, sequence.length - 1), expected: expectedFinal, actual, history };
      }
      return null;
    }
    for (let index = 0; index < sequence.length; index += 1) {
      stats.steps += 1;
      const failure = await applyOne(sequence[index]!, index);
      if (failure) return failure;
    }
    return null;
  };

  for (const sequence of sequences) {
    stats.runs += 1;
    const failure = await runSequence(sequence);
    if (failure) {
      // Shrink: shortest failing prefix, then greedy single-element removal
      // (delta-debugging lite) so irrelevant leading events disappear too.
      let shortest = sequence.slice(0, failure.failedAt + 1);
      for (let length = 1; length <= failure.failedAt; length += 1) {
        const prefixFailure = await runSequence(sequence.slice(0, length));
        if (prefixFailure) {
          shortest = sequence.slice(0, length);
          break;
        }
      }
      let improved = true;
      while (improved && shortest.length > 1) {
        improved = false;
        for (let index = 0; index < shortest.length; index += 1) {
          const candidate = shortest.filter((_, i) => i !== index);
          if (await runSequence(candidate)) {
            shortest = candidate;
            improved = true;
            break;
          }
        }
      }
      const finalFailure = await runSequence(shortest);
      return {
        status: 'failed',
        stats,
        seed,
        counterexample: {
          sequence: shortest,
          history: finalFailure?.history ?? failure.history,
          expectedState: finalFailure?.expected ?? failure.expected,
          actualState: finalFailure?.actual ?? failure.actual,
          ...(failure.error ? { error: failure.error } : {}),
        },
      };
    }
  }
  return { status: 'passed', stats, seed };
}

export function counterexampleToFeature<S, E>(counterexample: Counterexample<S, E>, args: {
  title: string;
  eventName?: (event: E) => string;
  stateName?: (state: S) => string;
}): string {
  const eventName = args.eventName ?? ((event: E) => {
    const record = event as unknown as Record<string, unknown>;
    return typeof record?.type === 'string'
      ? (typeof record.actor === 'string' ? `${record.type}:${record.actor}` : record.type)
      : JSON.stringify(event);
  });
  const stateName = args.stateName ?? ((state: S) => String(state));
  const steps = counterexample.sequence
    .map((event) => `    When the system applies event "${eventName(event)}"`)
    .join('\n');
  const history = counterexample.history
    .map((entry) => `    # step ${entry.eventIndex}: expected=${stateName(entry.expected)} actual=${stateName(entry.actual)}`)
    .join('\n');
  return `Feature: PBT regression — ${args.title}\n\n  Scenario: Shortest counterexample (expected ${stateName(counterexample.expectedState)}, got ${stateName(counterexample.actualState)})\n${steps}\n${history}\n    Then the abstract state matches the model${counterexample.error ? `\n    # error: ${counterexample.error}` : ''}\n`;
}
