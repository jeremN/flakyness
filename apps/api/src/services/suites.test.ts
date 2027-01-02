import { describe, expect, it } from 'vitest';
import type { Run } from './changes';
import { findStoppedSuites } from './suites';
import { TestDirectory } from './test-set';

const DAY = 86_400_000;
const at = (day: number) => new Date(Date.UTC(2026, 6, 1) + day * DAY);
const names = (prefix: string, count: number, from = 0) => Array.from({ length: count }, (_, i) => `${prefix}${from + i}`);
const directory = new TestDirectory();
const run = (day: number, tests: string[]): Run => ({ id: `${tests[0]}@${day}`, at: at(day), tests: directory.set(tests) });
const every = (days: number[], tests: string[]) => days.map((day) => run(day, tests));
const stopped = (runs: Run[]) =>
  findStoppedSuites([...runs].sort((a, b) => a.at.getTime() - b.at.getTime()), 3).map((s) => [s.firstTest, s.tests]);

const unit = names('unit', 10);
const browser = names('browser', 4);
const active = every([0, 1, 2, 3, 4, 5, 6], browser);

describe('findStoppedSuites', () => {
  it('finds a suite that went silent while another kept arriving', () => {
    const runs = [...every([0, 1, 2], unit), ...active].sort((a, b) => a.at.getTime() - b.at.getTime());
    expect(findStoppedSuites(runs, 3)).toEqual([
      { lastRunId: 'unit0@2', lastRunAt: at(2), tests: 10, firstTest: 'unit0' },
    ]);
  });

  it('waits three days, the limit included', () => {
    expect(stopped([...every([0, 1, 2], unit), ...every([0, 1, 4.99], browser)])).toEqual([]);
    expect(stopped([...every([0, 1, 2], unit), ...every([0, 1, 5], browser)])).toEqual([['unit0', 10]]);
  });

  it('gives a suite that is rarely sent more time', () => {
    const weekly = every([0, 7, 14], unit);
    expect(stopped([...weekly, run(24, browser)])).toEqual([]);
    expect(stopped([...weekly, run(24.6, browser)])).toEqual([['unit0', 10]]);
  });

  it('says nothing when the whole project is silent, or about a suite hardly seen', () => {
    expect(stopped(every([0, 1, 2], unit))).toEqual([]);
    expect(stopped([])).toEqual([]);
    expect(stopped([...every([0, 1], unit), ...active])).toEqual([]);
  });

  it('follows a suite that is renamed little by little, cut short, split or merged', () => {
    const changing = [0, 1, 2, 3, 4, 5, 6].map((day) => run(day, names('unit', 10, day * 3)));
    expect(stopped([...changing, ...active])).toEqual([]);
    expect(stopped([...every([0, 1, 2], unit), run(5, unit.slice(0, 2)), ...active])).toEqual([]);
    const shards = [unit.slice(0, 5), unit.slice(5)];
    const split = shards.flatMap((shard) => every([3, 4, 5, 6], shard));
    expect(stopped([...every([0, 1, 2], unit), ...split, ...active])).toEqual([]);
    const merged = [...shards.flatMap((shard) => every([0, 1, 2], shard)), ...every([5, 6], unit)];
    expect(stopped([...merged, ...active])).toEqual([]);
  });

  it('lists the largest first', () => {
    const runs = [...every([0, 1, 2], names('small', 2)), ...every([0, 1, 2], unit), ...active];
    expect(stopped(runs)).toEqual([['unit0', 10], ['small0', 2]]);
  });
});
