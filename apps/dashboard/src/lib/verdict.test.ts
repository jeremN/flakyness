import { describe, expect, it } from 'vitest';
import {
  ALL_VERDICTS, attentionReason, MISSING_LOOK, missingReason, SLOWER_LOOK, slowdownReason, verdictLabel, verdictLook,
  verdictReason,
} from './verdict';
import { icons } from './icons';
import type { ListedTest } from '../app.d';

const test = (over: Partial<ListedTest>): ListedTest => ({
  testName: 't', testFile: null, verdict: 'broken', unstableCommits: 0, totalCommits: 10, consecutiveFailures: 0,
  failingSince: null, slowdown: null, missing: null, recent: [], totalRuns: 10, flakeRate: 0.5, lastSeen: null, muted: false, mutedAt: null,
  flakyTestId: null, ...over,
});

it('names every verdict, and gives it an icon that exists', () => {
  expect(ALL_VERDICTS.map(verdictLabel)).toEqual(['Broken', 'Failing', 'Unstable', 'Not enough data', 'Healthy']);
  for (const verdict of ALL_VERDICTS) expect(icons).toHaveProperty(verdictLook(verdict).icon);
});

it('says how a test changed', () => {
  expect(slowdownReason({ beforeMs: 1000, nowMs: 3000, since: '2026-07-08T10:00:00Z' })).toBe('1.0s before, 3.0s now, since Jul 8');
  expect(missingReason({ lastSeen: '2026-07-07T10:00:00Z', missedRuns: 4 })).toBe(
    'Absent from the last 4 runs of its suite, last seen Jul 7'
  );
  for (const look of [SLOWER_LOOK, MISSING_LOOK]) expect(icons).toHaveProperty(look.icon);
});

describe('attentionReason', () => {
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

describe('verdictReason', () => {
  const reason = (over: Partial<ListedTest>) =>
    verdictReason(test(over), { defaultBranch: 'main', minRuns: 3, windowDays: 14 });

  it('claims that every run passed only when it is true', () => {
    expect(reason({ verdict: 'healthy', flakeRate: 0 })).toBe('Passed every run');
    expect(reason({ verdict: 'healthy', flakeRate: 0.02 })).toBe('No current problem');
  });

  it('says why there is no verdict', () => {
    const verdict = 'insufficient-data';
    expect(reason({ verdict, totalRuns: 0, flakeRate: null })).toBe('No run in the last 14 days');
    expect(reason({ verdict, totalRuns: 1 })).toBe('Only 1 run so far, 3 needed');
    expect(reason({ verdict, totalRuns: 3 })).toBe('Failed only outside main');
  });

  it('explains a problem like the home page does', () => {
    expect(reason({ verdict: 'broken', consecutiveFailures: 4 })).toBe('Failed the last 4 runs on main');
  });
});
