import { describe, expect, it } from 'vitest';
import type { TestRun } from '../app.d';
import {
  clockTime, dayAndTime, daySummary, groupByDay, isNewFailure, newFailuresLabel, parseOutcome, parsePage,
  resultErrors, resultReason, runCounts, runHeadline, runLook,
} from './runs';

const run = (over: Partial<TestRun> = {}): TestRun => ({
  id: 'r', branch: 'main', commitSha: 'a', pipelineId: null, startedAt: null, finishedAt: null,
  totalTests: 25, passed: 25, failed: 0, skipped: 0, flaky: 0, createdAt: '2027-01-01T12:00:00Z', ...over,
});
const earlier = (runs: number, problems: number, failedInARow = 0) => ({ runs, problems, failedInARow });
const failed = (e: ReturnType<typeof earlier> | null) => ({ status: 'failed', retryCount: 0, earlier: e });

it('reads the filters of the address, and ignores the rest', () => {
  expect(['failed', 'passed', 'x', null].map(parseOutcome)).toEqual(['failed', 'passed', null, null]);
  expect(['3', '0', 'x', null, '1e9', '99999999'].map(parsePage)).toEqual([3, 1, 1, 1, 1, 10_000]);
});

it('sums up a run', () => {
  const runs = [
    run({ failed: 3, flaky: 1, passed: 21 }), run({ failed: 1, passed: 24 }), run({ flaky: 1, passed: 24 }), run(),
    run({ totalTests: 1, passed: 1 }), run({ totalTests: 2, passed: 0, skipped: 2 }), run({ totalTests: 0, passed: 0 }),
  ];
  expect(runs.map(runHeadline)).toEqual([
    '3 tests failed, 1 passed on retry', '1 test failed', '1 test passed on retry', 'All 25 tests passed',
    '1 test passed', 'Every test was skipped', 'No test ran',
  ]);
  expect(runs.map((r) => runLook(r).icon)).toEqual(['x', 'x', 'rotate-cw', 'check', 'check', 'minus', 'minus']);
  expect(runs.map(runCounts)).toEqual([
    '3 failed, 1 on retry, 21 passed', '1 failed, 24 passed', '1 on retry, 24 passed', '25 passed', '1 passed',
    '2 skipped', 'No tests',
  ]);
});

describe('groupByDay', () => {
  const now = Date.parse('2027-01-01T20:00:00Z');
  const at = (createdAt: string) => run({ id: createdAt, createdAt });
  const runs = ['2027-01-01T19:00:00Z', '2027-01-01T00:30:00Z', '2026-12-31T22:30:00Z', '2026-12-30T10:00:00Z'].map(at);
  const labels = (zone: string) => groupByDay(runs, now, zone).map((d) => [d.label, d.runs.length]);

  it('names the days, with the year once they are far away', () => {
    expect(labels('UTC')).toEqual([['Today', 2], ['Yesterday', 1], ['Wednesday, Dec 30', 1]]);
    expect(groupByDay([at('2026-03-02T10:00:00Z')], now, 'UTC')[0].label).toBe('Monday, Mar 2, 2026');
  });
  it('follows the calendar of the reader', () => {
    expect(labels('Asia/Tokyo').map(([label]) => label)).toEqual(['Today', 'Yesterday', 'Wednesday, Dec 30']);
    expect(labels('Europe/Paris')).toEqual([['Today', 2], ['Yesterday', 1], ['Wednesday, Dec 30', 1]]);
    expect(labels('America/New_York')).toEqual([['Today', 1], ['Yesterday', 2], ['Wednesday, Dec 30', 1]]);
    expect(clockTime('2027-01-01T19:43:00Z', 'Europe/Paris')).toBe('20:43');
    expect(dayAndTime('2026-12-31T23:43:00Z', 'Europe/Paris')).toBe('Jan 1, 00:43');
  });
  it('sums up a day', () => {
    expect(daySummary([run({ failed: 3, flaky: 1 }), run({ failed: 1 })])).toBe('2 runs, 4 failures, 1 passed on retry');
    expect(daySummary([run()])).toBe('1 run');
  });
});

describe('new failures', () => {
  it('needs earlier runs, all without a problem', () => {
    expect([earlier(5, 0), earlier(5, 1), earlier(0, 0), null].map((e) => isNewFailure(failed(e)))).toEqual([true, false, false, false]);
    expect(isNewFailure({ status: 'flaky', earlier: earlier(5, 0) })).toBe(false);
  });
  it('are counted in one sentence', () => {
    const [fresh, known, first] = [failed(earlier(5, 0)), failed(earlier(5, 2)), failed(earlier(0, 0))];
    const label = (...results: ReturnType<typeof failed>[]) => newFailuresLabel(results, 'main');
    expect(label()).toBeNull();
    expect(newFailuresLabel([{ status: 'flaky', earlier: earlier(5, 0) }], 'main')).toBeNull();
    expect(label(fresh)).toBe('This failure is new');
    expect(label(known)).toBe('This test already had problems before this run');
    expect(label(first, first)).toBe('No earlier result on main to compare with');
    expect(label(fresh, known, first)).toBe('1 of these failures is new');
    expect(label(fresh, fresh, known)).toBe('2 of these failures are new');
    expect(label(fresh, fresh)).toBe('All these failures are new');
    expect(label(known, first)).toBe('None of these failures is new');
  });
  it('resultReason says what the test did before', () => {
    const reason = (e: ReturnType<typeof earlier>) => resultReason(failed(e), 'main');
    expect(reason(earlier(5, 0))).toBe('New failure');
    expect(reason(earlier(0, 0))).toBe('First result on main');
    expect(reason(earlier(9, 5, 5))).toBe('Failed 6 runs in a row on main');
    expect(reason(earlier(9, 2))).toBe('Had problems in 2 of 9 earlier runs');
    expect(reason(earlier(1, 1))).toBe('Had problems in 1 of 1 earlier run');
    expect(resultReason({ status: 'flaky', retryCount: 2, earlier: null }, 'main')).toBe('Passed after 2 retries');
    expect(resultReason({ status: 'flaky', retryCount: 1, earlier: null }, 'main')).toBe('Passed after 1 retry');
    expect(resultReason({ status: 'passed', retryCount: 0, earlier: null }, 'main')).toBe('');
  });
});

describe('resultErrors', () => {
  const esc = String.fromCharCode(27);
  const errors = (list: { message?: string; value?: string; snippet?: string; stack?: string }[]) =>
    resultErrors({ errorMessage: 'kept', failureDetail: { errors: list } });
  it('joins message and snippet, without terminal colours', () => {
    expect(errors([{ message: `${esc}[31mboom${esc}[39m`, snippet: '> 1 | x', stack: 'boom\n at x' }])).toEqual([
      { message: 'boom\n\n> 1 | x', stack: 'boom\n at x' },
    ]);
  });
  it('never repeats the message as a stack, and uses what there is', () => {
    expect(errors([{ value: 'thrown', stack: 'thrown' }, { stack: 'only' }, {}])).toEqual([
      { message: 'thrown', stack: null }, { message: 'only', stack: null },
    ]);
    expect(errors([])).toEqual([{ message: 'kept', stack: null }]);
    expect(resultErrors({ errorMessage: null, failureDetail: null })).toEqual([]);
  });
});
