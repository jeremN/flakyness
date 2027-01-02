import { describe, expect, it } from 'vitest';
import type { ListedTest } from '../app.d';
import {
  filterTests, firstPage, listLook, listReason, moreLabel, PAGE_SIZE, parseState, problemRate, stateFilters,
} from './test-list';

const test = (testName: string, over: Partial<ListedTest> = {}): ListedTest => ({
  testName, testFile: `e2e/${testName}.spec.ts`, verdict: 'healthy', unstableCommits: 0, totalCommits: 10,
  consecutiveFailures: 0, failingSince: null, slowdown: null, missing: null, recent: [], totalRuns: 10, flakeRate: 0, lastSeen: null, muted: false,
  mutedAt: null, flakyTestId: null, ...over,
});
const healthy = (count: number) => Array.from({ length: count }, (_, i) => test(`h${i}`));
const broken = test('invoice', { verdict: 'broken' });
const muted = test('slow', { verdict: 'flaky', muted: true, mutedAt: '2026-12-30T10:00:00Z' });

describe('states', () => {
  it('reads only known ones from the address', () => {
    expect(['broken', 'muted', 'flaky', 'x', '', null].map(parseState)).toEqual([
      'broken', 'muted', 'flaky', 'all', 'all', 'all',
    ]);
  });

  it('counts a muted test in its own state too, and hides the empty states', () => {
    const counts = (current: Parameters<typeof stateFilters>[1]) =>
      stateFilters([broken, muted, test('ok')], current).map((f) => [f.label, f.count]);
    expect(counts('all')).toEqual([['All', 3], ['Broken', 1], ['Unstable', 1], ['Healthy', 1], ['Muted', 1]]);
    expect(counts('failing')).toContainEqual(['Failing', 0]);
    expect(stateFilters([], 'all')).toEqual([{ value: 'all', label: 'All', count: 0 }]);
  });
});

it('filterTests matches the name or the file, within a state', () => {
  const all = [broken, muted, test('ok')];
  const names = (...args: [Parameters<typeof filterTests>[1], string]) =>
    filterTests(all, ...args).map((t) => t.testName);
  expect(names('all', ' INVOICE ')).toEqual(['invoice']);
  expect(names('all', 'e2e/')).toHaveLength(3);
  expect(names('muted', '')).toEqual(['slow']);
  expect(names('broken', 'slow')).toEqual([]);
});

describe('tests that changed', () => {
  const context = { defaultBranch: 'main', minRuns: 3, windowDays: 14 };
  const slowdown = { beforeMs: 1000, nowMs: 3000, since: '2026-07-08T10:00:00Z' };
  const missing = { lastSeen: '2026-07-07T10:00:00Z', missedRuns: 4 };
  const shown = (over: Partial<ListedTest>, state: Parameters<typeof listLook>[1] = 'all') => {
    const { look, reason } = listLook(test('t', over), state, context);
    return [look.label, reason];
  };

  it('have their own filters, whatever their verdict', () => {
    const all = [test('a', { slowdown }), test('b', { missing, verdict: 'broken' }), test('c')];
    expect(stateFilters(all, 'all').map((f) => [f.value, f.count])).toEqual([
      ['all', 3], ['broken', 1], ['healthy', 2], ['slower', 1], ['missing', 1],
    ]);
    expect(filterTests(all, 'missing', '').map((t) => t.testName)).toEqual(['b']);
    expect(['slower', 'missing'].map(parseState)).toEqual(['slower', 'missing']);
  });

  it('say what changed, after a problem and before a healthy state', () => {
    const slower = ['Slower', '1.0s before, 3.0s now, since Jul 8'];
    const absent = ['Missing', 'Absent from the last 4 runs of its suite, last seen Jul 7'];
    expect(shown({ slowdown })).toEqual(slower);
    expect(shown({ missing })).toEqual(absent);
    const broken = { verdict: 'broken', consecutiveFailures: 4 } as const;
    expect(shown({ ...broken, slowdown, missing })[0]).toBe('Broken');
    expect(shown({ ...broken, slowdown }, 'slower')).toEqual(slower);
    expect(shown({ ...broken, missing }, 'missing')).toEqual(absent);
    expect(shown({ missing, muted: true })[0]).toBe('Muted');
    expect(shown({})).toEqual(['Healthy', 'Passed every run']);
  });

  it('are not hidden with the healthy ones', () => {
    const changed = Array.from({ length: 20 }, (_, i) => test(`s${i}`, { slowdown }));
    expect(firstPage([...changed, ...healthy(200)], false)).toBe(23);
  });
});

describe('paging', () => {
  it('keeps healthy tests short until the reader asks for them', () => {
    const problems = Array.from({ length: 9 }, (_, i) => test(`b${i}`, { verdict: 'broken' }));
    expect(firstPage([...problems, ...healthy(200)], false)).toBe(12);
    expect(firstPage(healthy(200), false)).toBe(10);
    expect(firstPage(healthy(200), true)).toBe(PAGE_SIZE);
    expect(firstPage([...Array(60).fill(broken), ...healthy(5)], false)).toBe(PAGE_SIZE);
    expect(firstPage([broken], false)).toBe(PAGE_SIZE);
  });

  it('says what is hidden', () => {
    expect(moreLabel(healthy(16))).toBe('Show 16 more healthy tests');
    expect(moreLabel([broken])).toBe('Show 1 more test');
    expect(moreLabel(healthy(80))).toBe('Show 50 more of 80 tests');
  });
});

it('listReason says what a muted test would be', () => {
  const context = { defaultBranch: 'main', minRuns: 3, windowDays: 14 };
  expect(listReason(test('ok'), context)).toBe('Passed every run');
  expect(listReason(muted, context)).toBe('Unstable, muted since Dec 30');
  expect(listReason({ ...muted, mutedAt: null }, context)).toBe('Unstable');
  expect(listReason({ ...muted, verdict: 'insufficient-data', totalRuns: 0, flakeRate: null }, context)).toBe(
    'No run in the last 14 days, muted since Dec 30'
  );
});

it('problemRate never shows an absence of runs as 0%', () => {
  expect([null, 0, 1 / 6, 1].map(problemRate)).toEqual(['No runs', '0%', '16.7%', '100.0%']);
});
