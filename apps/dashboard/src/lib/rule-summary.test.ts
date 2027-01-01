import { describe, it, expect } from 'vitest';
import { describeEffect, describeRule } from './rule-summary';
import type { QuarantineRule } from '../app.d';

function rule(overrides: Partial<QuarantineRule> = {}): QuarantineRule {
  return {
    id: 'r1', projectId: 'p1', position: 0, name: null, enabled: true,
    selectorBranch: null, selectorFile: null, selectorTag: null,
    action: 'quarantine', conditionType: 'flake_rate', flakeThreshold: 0.3,
    minRuns: 5, windowDays: 14, consecutiveFailures: null, ttlDays: null,
    createdAt: 'x', updatedAt: 'x', ...overrides,
  };
}

const exempt = { action: 'exempt', conditionType: null, flakeThreshold: null, minRuns: null, windowDays: null } as const;
const inARow = { conditionType: 'consecutive', flakeThreshold: null, minRuns: null } as const;

describe('describeRule', () => {
  it.each<[string, Partial<QuarantineRule>]>([
    ['Any test, from 30% of problem runs over 5 runs in 14 days', {}],
    ['Any test, from 7.5% of problem runs over 1 run in 1 day', { flakeThreshold: 0.075, minRuns: 1, windowDays: 1 }],
    ['Any test, from 30% of problem runs', { minRuns: null, windowDays: null }],
    ['Tests on branch main, from 30% of problem runs', { selectorBranch: 'main', minRuns: null, windowDays: null }],
    [
      'Tests in e2e/*, tagged smoke, on branch main, after 3 failures in a row over 7 days',
      { ...inARow, selectorFile: 'e2e/*', selectorTag: 'smoke', selectorBranch: 'main', consecutiveFailures: 3, windowDays: 7 },
    ],
    ['Any test, after 1 failure', { ...inARow, consecutiveFailures: 1, windowDays: null }],
    ['Tests in e2e/checkout/*', { ...exempt, selectorFile: 'e2e/checkout/*' }],
    ['Any test', exempt],
    ['Any test, without a condition', { conditionType: null, flakeThreshold: null }],
  ])('%s', (text, overrides) => expect(describeRule(rule(overrides))).toBe(text));
});

describe('describeEffect', () => {
  it('uses the duration of the rule, then the one of the project', () => {
    expect(describeEffect(rule({ ttlDays: 1 }), 7)).toBe('Mute for 1 day');
    expect(describeEffect(rule(), 7)).toBe('Mute for 7 days');
    expect(describeEffect(rule(exempt), 7)).toBe('Never mute');
  });
});
