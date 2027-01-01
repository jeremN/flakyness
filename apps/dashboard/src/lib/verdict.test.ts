import { describe, it, expect } from 'vitest';
import { verdictBadgeClass, verdictLabel, verdictReason, verdictSummary } from './verdict';
import type { Verdict } from '../app.d';

const test = (verdict: Verdict, over = {}) => ({
  verdict, unstableCommits: 0, totalCommits: 10, consecutiveFailures: 0, ...over,
});

describe('verdict labels', () => {
  it.each([
    ['broken', 'Broken', 'badge-red'],
    ['failing', 'Failing', 'badge-red'],
    ['flaky', 'Unstable', 'badge-orange'],
    ['healthy', 'Healthy', 'badge-green'],
    ['insufficient-data', 'Not enough data', 'badge-gray'],
  ] as const)('%s', (verdict, label, badge) => {
    expect(verdictLabel(verdict)).toBe(label);
    expect(verdictBadgeClass(verdict)).toBe(badge);
  });
});

describe('verdictReason', () => {
  it('names the branch and the evidence', () => {
    expect(verdictReason(test('broken', { consecutiveFailures: 4 }), 'develop')).toBe('Last 4 results on develop failed');
    expect(verdictReason(test('failing', { consecutiveFailures: 1 }), 'main')).toBe('Latest result on main failed');
    expect(verdictReason(test('flaky', { unstableCommits: 2 }), 'main')).toBe('Mixed results on 2 of 10 commits');
    expect(verdictReason(test('flaky'), 'main')).toBe('Keeps breaking and recovering on main');
    expect(verdictReason(test('insufficient-data'), 'main')).toBe('Failed only outside main');
    expect(verdictReason(test('healthy'), 'main')).toBe('');
  });
});

describe('verdictSummary', () => {
  it('counts worst first and leaves absent verdicts out', () => {
    expect(verdictSummary([test('healthy'), test('flaky'), test('broken'), test('healthy')])).toBe(
      '1 Broken · 1 Unstable · 2 Healthy'
    );
    expect(verdictSummary([])).toBe('');
  });
});
