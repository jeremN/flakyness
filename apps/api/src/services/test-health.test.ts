import { describe, it, expect } from 'vitest';
import { TestListing, type TrackedTest } from './test-health';
import type { VerdictConfig } from './verdict';
import { groupByTest, type WindowRow } from './window';

const config = { defaultBranch: 'main', flakeThreshold: 0.05, minRuns: 3 };
const at = (hour: number) => new Date(Date.UTC(2026, 6, 1, hour));

function history(testName: string, statuses: string[], branch = 'main'): WindowRow[] {
  return statuses.map((status, i) => ({
    testName, testFile: `${testName}.spec.ts`, status, branch, commitSha: `${branch}-${i}`, createdAt: at(i),
    testRunId: `run-${i}`, durationMs: 10,
  }));
}
const tracked = (testName: string, over: Partial<TrackedTest> = {}): TrackedTest => ({
  id: `id-${testName}`, testName, testFile: 'old.spec.ts', lastSeen: at(0), status: 'active', quarantineReleasedAt: null, ...over,
});

function listTests(rows: WindowRow[], cfg: VerdictConfig, known: TrackedTest[]) {
  const listing = new TestListing(cfg, known);
  for (const [testName, list] of groupByTest(rows)) listing.add({ testName, testFile: list[0].testFile, rows: list });
  return listing.list();
}

describe('TestListing', () => {
  it('lists every test, most urgent first, healthy last', () => {
    const rows = [
      ...history('fine', ['passed', 'passed', 'passed']),
      ...history('new', ['passed']),
      ...history('wobbly', ['passed', 'flaky', 'passed']),
      ...history('muted', ['failed', 'failed', 'failed', 'failed']),
      ...history('down', ['failed', 'failed', 'failed']),
    ];
    const tests = listTests(rows, config, [tracked('muted', { status: 'ignored' }), tracked('down')]);
    expect(tests.map((t) => t.testName)).toEqual(['down', 'wobbly', 'muted', 'new', 'fine']);
    expect(tests[0]).toMatchObject({
      testFile: 'down.spec.ts', verdict: 'broken', failingSince: at(0), flakeRate: 1, totalRuns: 3,
      lastSeen: at(2), muted: false, flakyTestId: 'id-down',
    });
    expect(tests[2]).toMatchObject({ verdict: 'broken', muted: true });
    expect(tests[3]).toMatchObject({ verdict: 'insufficient-data', totalRuns: 1, flakeRate: 0, flakyTestId: null });
  });

  it('keeps a muted test that CI no longer runs, and says nothing is known about it', () => {
    const tests = listTests([], config, [tracked('skipped', { status: 'ignored' }), tracked('gone')]);
    expect(tests).toEqual([
      {
        testName: 'skipped', testFile: 'old.spec.ts', verdict: 'insufficient-data', unstableCommits: 0,
        totalCommits: 0, consecutiveFailures: 0, failingSince: null, recent: [], slowdown: null, missing: null, totalRuns: 0, flakeRate: null,
        lastSeen: at(0), muted: true, flakyTestId: 'id-skipped',
      },
    ]);
  });

  it('puts a test that changed after the problems and before the muted ones', () => {
    const rows = [
      ...history('a fine', Array(8).fill('passed')),
      ...history('down', Array(8).fill('failed')),
      ...history('slower', Array(8).fill('passed')).map((row, i) => ({ ...row, durationMs: i < 5 ? 1000 : 4000 })),
      ...history('gone', ['passed', 'passed', 'passed']),
    ];
    const tests = listTests(rows, config, [tracked('muted', { status: 'ignored' })]);
    expect(tests.map((t) => t.testName)).toEqual(['down', 'gone', 'slower', 'muted', 'a fine']);
    expect(tests[1]).toMatchObject({ verdict: 'healthy', slowdown: null, missing: { lastSeen: at(2), missedRuns: 5 } });
    expect(tests[2]).toMatchObject({ missing: null, slowdown: { beforeMs: 1000, nowMs: 4000, since: at(5) } });
    expect(tests[4]).toMatchObject({ slowdown: null, missing: null });
  });

  it('shows the other branches of a test that never ran on the default one', () => {
    const [test] = listTests(history('wip', ['passed', 'failed', 'skipped', 'passed'], 'feature'), config, []);
    expect(test.recent).toEqual(['passed', 'failed', 'passed']);
  });
});
