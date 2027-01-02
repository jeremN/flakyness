import { describe, expect, it } from 'vitest';
import { ChangeTracker, judgeMissing, judgeSlowdown, presenceOf, type ChangeRow, type MuteState } from './changes';
import { groupByTest } from './window';

const HOUR = 3_600_000;
const at = (hour: number) => new Date(Date.UTC(2026, 6, 1) + hour * HOUR);
const passes = (...durations: number[]) => durations.map((ms, i) => ({ at: at(i), ms }));
const hours = (...list: number[]) => list.map(at);

describe('judgeSlowdown', () => {
  const usual = [1000, 1100, 900, 1000, 1000];

  it('says since when, and by how much', () => {
    expect(judgeSlowdown(passes(...usual, 2000, 2200, 1900))).toEqual({ beforeMs: 1000, nowMs: 2000, since: at(5) });
  });

  it('keeps the start of a streak that is longer than the runs it needs', () => {
    expect(judgeSlowdown(passes(...usual, 2000, 2000, 2000, 2000))?.since).toEqual(at(5));
  });

  it.each([
    ['one fast run among the latest', [...usual, 2000, 1000, 2000]],
    ['slow runs that are over', [...usual, 3000, 3000, 3000, 1000]],
    ['too little history', [1000, 1000, 1000, 1000, 2000, 2000, 2000]],
    ['less than half as much again', [...usual, 1499, 1600, 1600]],
    ['a few milliseconds more on a quick test', [5, 5, 5, 5, 5, 400, 400, 400]],
  ])('ignores %s', (_, durations) => {
    expect(judgeSlowdown(passes(...durations))).toBeNull();
  });

  it('needs both the ratio and the extra time, limits included', () => {
    expect(judgeSlowdown(passes(...Array(5).fill(1000), 1500, 1500, 1500))).not.toBeNull();
    expect(judgeSlowdown(passes(...Array(5).fill(0), 500, 500, 500))).not.toBeNull();
    expect(judgeSlowdown(passes(...Array(5).fill(10_000), 14_999, 15_000, 15_000))).toBeNull();
  });
});

describe('judgeMissing', () => {
  it('counts the later runs without the test', () => {
    expect(judgeMissing(presenceOf(hours(0, 1, 2)), hours(3, 4), 3)).toEqual({ lastSeen: at(2), missedRuns: 2 });
  });

  it.each([
    ['a single missed run', hours(0, 1, 2), hours(30)],
    ['a test hardly seen', hours(0, 1), hours(2, 3, 4)],
    ['a nightly test between two nights', hours(0, 24, 48), hours(50, 60, 84)],
  ])('ignores %s', (_, seen, missed) => {
    expect(judgeMissing(presenceOf(seen), missed, 3)).toBeNull();
  });

  it('flags a nightly test once it misses its night', () => {
    expect(judgeMissing(presenceOf(hours(0, 24, 48)), hours(50, 60, 85), 3)).toEqual({ lastSeen: at(48), missedRuns: 3 });
  });
});

describe('ChangeTracker', () => {
  const config = { defaultBranch: 'main', minRuns: 3 };
  const run = (hour: number, names: string[], over: Partial<ChangeRow> = {}): ChangeRow[] =>
    names.map((testName) => ({
      testName, testRunId: `${over.branch ?? 'main'}-${hour}-${names.length}`, status: 'passed', branch: 'main',
      durationMs: 10, createdAt: at(hour), ...over,
    }));
  const changed = (rows: ChangeRow[], mutes: [string, MuteState][] = []) => {
    const tracker = new ChangeTracker(config, new Map(mutes));
    for (const [testName, list] of groupByTest([...rows].reverse())) tracker.add(testName, list);
    return tracker.changes();
  };
  const full = ['a', 'b', 'c', 'gone'];
  const before = [0, 1, 2].flatMap((h) => run(h, full));

  it('finds a test that left its suite', () => {
    const changes = changed([...before, ...run(3, ['a', 'b', 'c']), ...run(4, ['a', 'b', 'c'])]);
    expect([...changes]).toEqual([['gone', { slowdown: null, missing: { lastSeen: at(2), missedRuns: 2 } }]]);
  });

  it('ignores the runs of another suite, and those cut short', () => {
    expect(changed([...before, ...run(3, ['x', 'y', 'z', 'a']), ...run(4, ['a']), ...run(5, ['a'])]).size).toBe(0);
  });

  it('ignores the other branches', () => {
    const branch = { branch: 'feature' };
    expect(changed([...before, ...run(3, ['a', 'b', 'c'], branch), ...run(4, ['a', 'b', 'c'], branch)]).size).toBe(0);
  });

  it('counts a skipped test as present, and never reports one that was only skipped', () => {
    const skipped = (h: number) => run(h, full).map((r) => (r.testName === 'gone' ? { ...r, status: 'skipped' } : r));
    expect(changed([...before, ...skipped(3), ...skipped(4)]).size).toBe(0);
    const only = [0, 1, 2].flatMap(skipped);
    expect(changed([...only, ...run(3, ['a', 'b', 'c']), ...run(4, ['a', 'b', 'c'])]).size).toBe(0);
  });

  it('expects nothing from a muted test, and gives it time to come back after', () => {
    const rows = [...before, ...[3, 4, 5, 6].flatMap((h) => run(h, ['a', 'b', 'c']))];
    expect(changed(rows, [['gone', { muted: true, releasedAt: null }]]).size).toBe(0);
    expect(changed(rows, [['gone', { muted: false, releasedAt: at(5) }]]).size).toBe(0);
    expect(changed(rows, [['gone', { muted: false, releasedAt: at(4) }]]).get('gone')?.missing?.missedRuns).toBe(2);
  });

  it('times only first-attempt passes, one per run', () => {
    const timed = (hour: number, ms: number, over: Partial<ChangeRow> = {}) => run(hour, ['t'], { durationMs: ms, ...over });
    const usual = [0, 1, 2, 3, 4].flatMap((h) => timed(h, 1000));
    expect(changed([...usual, ...timed(5, 9000, { status: 'failed' }), ...timed(6, 9000), ...timed(7, 9000)]).size).toBe(0);
    // The same run holds a quick pass too.
    expect(changed([...usual, ...timed(5, 9000), ...timed(6, 9000), ...timed(7, 9000), ...timed(7, 1000)]).size).toBe(0);
    expect(changed([...usual, ...timed(5, 9000), ...timed(6, 9000), ...timed(7, 9000)]).get('t')?.slowdown).toEqual({
      beforeMs: 1000, nowMs: 9000, since: at(5),
    });
  });
});
