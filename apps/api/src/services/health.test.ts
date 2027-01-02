import { describe, it, expect } from 'vitest';
import { ATTENTION_CAP, dailyProblems, errorSummary, HealthTally, RECENT_RESULTS } from './health';
import type { VerdictConfig, VerdictRow } from './verdict';
import { groupByTest } from './window';

const config = { defaultBranch: 'main', flakeThreshold: 0.05, minRuns: 3 };
const at = (hour: number) => new Date(Date.UTC(2026, 6, 1, hour));

/** One result per status, an hour and a commit apart. */
function history(testName: string, statuses: string[], branch = 'main', from = 0): VerdictRow[] {
  return statuses.map((status, i) => ({
    testName, status, branch, commitSha: `${branch}-${from + i}`, createdAt: at(from + i),
  }));
}
const none = new Set<string>();
function summarizeHealth(rows: VerdictRow[], cfg: VerdictConfig, muted: ReadonlySet<string>) {
  const tally = new HealthTally(cfg, muted);
  for (const [testName, list] of groupByTest(rows)) tally.add(testName, list);
  return tally.summary();
}

describe('HealthTally', () => {
  it('orders attention broken, failing, then flaky, and counts every test', () => {
    const rows = [
      ...history('ok', ['passed', 'passed', 'passed']),
      ...history('new', ['passed']),
      ...history('wobbly', ['passed', 'flaky', 'passed']),
      ...history('just failed', ['passed', 'passed', 'failed']),
      ...history('down', ['passed', 'failed', 'failed', 'failed']),
    ];
    const health = summarizeHealth(rows, config, none);
    expect(health.attention.map((t) => t.testName)).toEqual(['down', 'just failed', 'wobbly']);
    expect(health.counts).toEqual({ broken: 1, failing: 1, flaky: 1, healthy: 1, 'insufficient-data': 1 });
    expect(health.totalTests).toBe(5);
  });

  it('puts the longest streak first, then the most unstable test', () => {
    const rows = [
      ...history('three', ['failed', 'failed', 'failed']),
      ...history('five', ['failed', 'failed', 'failed', 'failed', 'failed']),
      ...history('a third', ['flaky', 'passed', 'passed']),
      ...history('two thirds', ['flaky', 'flaky', 'passed']),
      ...history('a quarter', ['flaky', 'passed', 'passed', 'failed']),
    ];
    expect(summarizeHealth(rows, config, none).attention.map((t) => t.testName)).toEqual([
      'five', 'three', 'two thirds', 'a third', 'a quarter',
    ]);
  });

  it('keeps a muted test in the counts but out of the attention list', () => {
    const health = summarizeHealth(history('down', ['failed', 'failed', 'failed']), config, new Set(['down']));
    expect(health.counts.broken).toBe(1);
    expect(health.attentionCounts.broken).toBe(0);
    expect(health.attention).toEqual([]);
  });

  it('dates the current streak and ignores other branches for a broken test', () => {
    const rows = [
      ...history('down', ['failed', 'passed', 'failed', 'failed', 'failed']),
      ...history('down', ['passed', 'passed'], 'feature', 5),
    ];
    const [test] = summarizeHealth(rows.reverse(), config, none).attention;
    expect(test.failingSince).toEqual(at(2));
    expect(test.recent).toEqual(['failed', 'passed', 'failed', 'failed', 'failed']);
  });

  it('shows every branch for a flaky test, oldest first, without skipped results', () => {
    const rows = [
      ...history('wobbly', ['passed', 'skipped', 'passed']),
      ...history('wobbly', ['flaky'], 'feature', 3),
    ];
    const [test] = summarizeHealth(rows.reverse(), config, none).attention;
    expect(test.recent).toEqual(['passed', 'passed', 'flaky']);
    expect(test.failingSince).toBeNull();
  });

  it('keeps only the latest results and caps the list, not the counts', () => {
    const long = history('long', ['passed', ...Array(RECENT_RESULTS).fill('failed')]);
    expect(summarizeHealth(long, config, none).attention[0].recent).toEqual(Array(RECENT_RESULTS).fill('failed'));

    const many = Array.from({ length: ATTENTION_CAP + 2 }, (_, i) =>
      history(`t${i}`, ['failed', 'failed', 'failed'])
    ).flat();
    const health = summarizeHealth(many, config, none);
    expect(health.attention).toHaveLength(ATTENTION_CAP);
    expect(health.attentionCounts.broken).toBe(ATTENTION_CAP + 2);
  });
});

describe('dailyProblems', () => {
  it('adds up each UTC day and leaves a day without runs unknown', () => {
    const now = new Date('2026-07-03T10:00:00Z');
    const days = dailyProblems(
      [
        { createdAt: new Date('2026-07-01T00:00:00Z'), failed: 2, flaky: 1 },
        { createdAt: new Date('2026-07-01T23:59:00Z'), failed: 1, flaky: null },
        { createdAt: new Date('2026-07-03T09:00:00Z'), failed: 0, flaky: 0 },
        { createdAt: new Date('2026-06-30T23:59:00Z'), failed: 9, flaky: 9 },
      ],
      3,
      now
    );
    expect(days).toEqual([
      { date: '2026-07-01', runs: 2, failed: 3, retried: 1 },
      { date: '2026-07-02', runs: 0, failed: null, retried: null },
      { date: '2026-07-03', runs: 1, failed: 0, retried: 0 },
    ]);
  });
});

describe('errorSummary', () => {
  it('keeps the first line with text, without terminal colours', () => {
    expect(errorSummary('\n  \u001b[31mError: boom\u001b[39m\n  at x')).toBe('Error: boom');
  });
  it('cuts a very long line and returns null for an empty message', () => {
    expect(errorSummary('x'.repeat(400))).toBe(`${'x'.repeat(299)}…`);
    expect(errorSummary(' \n ')).toBeNull();
  });
});
