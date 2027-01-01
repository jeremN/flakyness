import { describe, expect, it } from 'vitest';
import {
  attentionReason, dayLabel, healthHeadline, lastRunLabel, recentLabel, runOutcome, shortAge,
} from './health';
import type { AttentionTest, ProjectHealth } from '../app.d';

const NOW = Date.parse('2026-07-10T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

describe('healthHeadline', () => {
  const headline = (
    counts: Partial<ProjectHealth['counts']>,
    attentionCounts: Partial<ProjectHealth['attentionCounts']> = counts
  ) => {
    const all = { broken: 0, failing: 0, flaky: 0, healthy: 0, 'insufficient-data': 0, ...counts };
    return healthHeadline({
      windowDays: 14,
      totalTests: Object.values(all).reduce((a, b) => a + b, 0),
      counts: all,
      attentionCounts: { broken: 0, failing: 0, flaky: 0, ...attentionCounts },
    }).replace('\u00a0', ' ');
  };

  it('leads with the most urgent problem', () => {
    expect(headline({ broken: 1, failing: 1, flaky: 4, healthy: 9 })).toBe('1 broken test, 1 just started failing');
    expect(headline({ broken: 2, flaky: 4 })).toBe('2 broken tests');
    expect(headline({ failing: 1, flaky: 4 })).toBe('1 test just started failing');
    expect(headline({ flaky: 4, healthy: 9 })).toBe('4 unstable tests');
  });

  it('never calls a project healthy without proof', () => {
    expect(headline({ healthy: 25 })).toBe('All 25 tests are healthy');
    expect(headline({ healthy: 1 })).toBe('The only test is healthy');
    expect(headline({ healthy: 3, 'insufficient-data': 2 })).toBe('No known problems');
    expect(headline({ 'insufficient-data': 2 })).toBe('Too early to tell');
    expect(headline({})).toBe('No test ran in the last 14 days');
    expect(headline({ broken: 1, healthy: 3 }, {})).toBe('Only muted tests have problems');
  });
});

describe('attentionReason', () => {
  const test = (over: Partial<AttentionTest>): AttentionTest => ({
    testName: 't', verdict: 'broken', unstableCommits: 0, totalCommits: 10, consecutiveFailures: 0,
    failingSince: null, recent: [], lastError: null, flakyTestId: null, ...over,
  });

  it('dates a streak, but not a single failure', () => {
    const failingSince = '2026-07-08T23:30:00Z';
    expect(attentionReason(test({ consecutiveFailures: 6, failingSince }), 'main')).toBe(
      'Failed the last 6 runs on main, since Jul 8'
    );
    expect(attentionReason(test({ verdict: 'failing', consecutiveFailures: 1, failingSince }), 'dev')).toBe(
      'Failed the latest run on dev'
    );
  });

  it('explains instability', () => {
    expect(attentionReason(test({ verdict: 'flaky', unstableCommits: 1, totalCommits: 1 }), 'main')).toBe(
      'Mixed results on 1 of 1 commit'
    );
    expect(attentionReason(test({ verdict: 'flaky' }), 'main')).toBe('Keeps breaking and recovering on main');
  });
});

describe('ages', () => {
  it.each([
    [0, 'now', 'Last run just now'],
    [12, '12 min', 'Last run 12 min ago'],
    [60, '1 h', 'Last run 1 h ago'],
    [24 * 60, '1 d', 'Last run 1 d ago'],
    [7 * 24 * 60, 'Jul 3', 'Last run Jul 3'],
  ])('%i minutes', (minutes, short, long) => {
    expect(shortAge(ago(minutes), NOW)).toBe(short);
    expect(lastRunLabel(ago(minutes), NOW)).toBe(long);
  });
});

it('says what a day and a run held', () => {
  expect(dayLabel({ date: '2026-07-01', runs: 0, failed: null, retried: null })).toBe('Jul 1: no runs');
  expect(dayLabel({ date: '2026-07-01', runs: 2, failed: 1, retried: 0 })).toBe('Jul 1: 1 failure, 0 passed on retry');
  expect(runOutcome({ failed: 2, flaky: 1 })).toEqual({ label: '2 failed', ok: false });
  expect(runOutcome({ failed: 0, flaky: 1 })).toEqual({ label: '1 passed on retry', ok: true });
  expect(runOutcome({ failed: 0, flaky: 0 })).toEqual({ label: 'All passed', ok: true });
  expect(recentLabel(['passed', 'failed', 'passed'])).toBe('Last 3 results: 2 passed, 1 failed');
});
