import type { ListedTest, Verdict } from '../app.d';
import {
  ALL_VERDICTS, MISSING_LOOK, missingReason, MUTED_LOOK, shortDay, SLOWER_LOOK, slowdownReason, verdictLabel,
  verdictLook, verdictReason,
} from './verdict';

export type TestState = 'all' | Verdict | 'slower' | 'missing' | 'muted';

/** Tests listed before "Show more" is used. */
export const PAGE_SIZE = 50;
/** Healthy tests shown under the ones with a problem, as proof that they are there. */
export const HEALTHY_PREVIEW = 3;

export function parseState(raw: string | null): TestState {
  const states: readonly (string | null)[] = [...ALL_VERDICTS, 'slower', 'missing', 'muted'];
  return states.includes(raw) ? (raw as TestState) : 'all';
}

function inState(test: ListedTest, state: TestState): boolean {
  switch (state) {
    case 'all':
      return true;
    case 'muted':
      return test.muted;
    case 'slower':
      return test.slowdown !== null;
    case 'missing':
      return test.missing !== null;
    default:
      return test.verdict === state;
  }
}

/** The filters of the page. An empty state is left out, unless it is `current`. */
export function stateFilters(tests: ListedTest[], current: TestState) {
  const states: { value: TestState; label: string }[] = [
    { value: 'all', label: 'All' },
    ...ALL_VERDICTS.map((value) => ({ value, label: verdictLabel(value) })),
    { value: 'slower', label: SLOWER_LOOK.label },
    { value: 'missing', label: MISSING_LOOK.label },
    { value: 'muted', label: MUTED_LOOK.label },
  ];
  return states
    .map((state) => ({ ...state, count: tests.filter((t) => inState(t, state.value)).length }))
    .filter(({ value, count }) => count > 0 || value === 'all' || value === current);
}

export function filterTests(tests: ListedTest[], state: TestState, query: string): ListedTest[] {
  const wanted = query.trim().toLowerCase();
  return tests.filter(
    (test) => inState(test, state) && `${test.testName} ${test.testFile ?? ''}`.toLowerCase().includes(wanted)
  );
}

/** How many tests to show at first. `filtered` once the reader asked for something precise. */
export function firstPage(tests: ListedTest[], filtered: boolean): number {
  if (filtered) return PAGE_SIZE;
  const firstHealthy = tests.findIndex((t) => t.verdict === 'healthy' && !t.muted && !t.slowdown && !t.missing);
  return firstHealthy === -1 ? PAGE_SIZE : Math.min(PAGE_SIZE, Math.max(firstHealthy + HEALTHY_PREVIEW, 10));
}

export function moreLabel(hidden: ListedTest[]): string {
  if (hidden.length > PAGE_SIZE) return `Show ${PAGE_SIZE} more of ${hidden.length} tests`;
  const kind = hidden.every((t) => t.verdict === 'healthy') ? 'healthy ' : '';
  return `Show ${hidden.length} more ${kind}${hidden.length === 1 ? 'test' : 'tests'}`;
}

/**
 * The state and the reason shown for a test in the list. A problem comes before
 * a change, except in the list of that change, where the reader looks for it.
 */
export function listLook(
  test: ListedTest,
  state: TestState,
  context: { defaultBranch: string; minRuns: number; windowDays: number }
) {
  const quiet = test.verdict === 'healthy' || test.verdict === 'insufficient-data';
  if (!test.muted && test.missing && (quiet || state === 'missing')) {
    return { look: MISSING_LOOK, reason: missingReason(test.missing) };
  }
  if (!test.muted && test.slowdown && (quiet || state === 'slower')) {
    return { look: SLOWER_LOOK, reason: slowdownReason(test.slowdown) };
  }
  return { look: test.muted ? MUTED_LOOK : verdictLook(test.verdict), reason: listReason(test, context) };
}

/** What is beside the state of a test. A muted one says what it would be otherwise. */
export function listReason(
  test: ListedTest,
  context: { defaultBranch: string; minRuns: number; windowDays: number }
): string {
  if (!test.muted) return verdictReason(test, context);
  const state = test.totalRuns === 0 ? verdictReason(test, context) : verdictLabel(test.verdict);
  return test.mutedAt ? `${state}, muted since ${shortDay(test.mutedAt)}` : state;
}

/** "16.7%". `null` means the test did not run, which is not 0%. */
export function problemRate(rate: number | null): string {
  if (rate === null) return 'No runs';
  return rate === 0 ? '0%' : `${(rate * 100).toFixed(1)}%`;
}
