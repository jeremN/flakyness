import { describe, expect, it } from 'vitest';
import { summarizeEarlier } from './runs';

const rows = (testName: string, ...statuses: string[]) => statuses.map((status) => ({ testName, status }));

describe('summarizeEarlier', () => {
  it('counts the failures in a row from the newest result, skipped ones left out', () => {
    const earlier = summarizeEarlier(['a', 'b'], [
      ...rows('a', 'failed', 'skipped', 'failed', 'flaky', 'failed', 'passed'),
      ...rows('b', 'passed', 'failed'),
    ]);
    expect(earlier.get('a')).toEqual({ runs: 5, problems: 4, failedInARow: 2 });
    expect(earlier.get('b')).toEqual({ runs: 2, problems: 1, failedInARow: 0 });
  });

  it('gives zeros to a test without an earlier result, and ignores other tests', () => {
    const earlier = summarizeEarlier(['new'], rows('other', 'failed'));
    expect([...earlier]).toEqual([['new', { runs: 0, problems: 0, failedInARow: 0 }]]);
  });
});
