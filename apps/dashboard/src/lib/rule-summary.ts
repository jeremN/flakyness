// A mute rule in plain words, for the list of a project's rules.
import type { QuarantineRule } from '../app.d';
import { toPercent } from './admin-validation';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** "Tests in e2e/*, from 20% of problem runs over 10 runs" */
export function describeRule(rule: QuarantineRule): string {
  const tests = describeTests(rule);
  return rule.action === 'exempt' ? tests : `${tests}, ${describeCondition(rule)}`;
}

/** "Never mute", "Mute for 7 days". `defaultDays` applies when the rule sets none. */
export function describeEffect(rule: QuarantineRule, defaultDays: number): string {
  return rule.action === 'exempt' ? 'Never mute' : `Mute for ${plural(rule.ttlDays ?? defaultDays, 'day')}`;
}

function describeTests(rule: QuarantineRule): string {
  const where = [
    rule.selectorFile && `in ${rule.selectorFile}`,
    rule.selectorTag && `tagged ${rule.selectorTag}`,
    rule.selectorBranch && `on branch ${rule.selectorBranch}`,
  ].filter(Boolean);
  return where.length ? `Tests ${where.join(', ')}` : 'Any test';
}

function describeCondition(rule: QuarantineRule): string {
  const period = rule.windowDays != null ? plural(rule.windowDays, 'day') : null;
  if (rule.conditionType === 'consecutive') {
    const failures = rule.consecutiveFailures ?? 1;
    return `after ${plural(failures, 'failure')}${failures > 1 ? ' in a row' : ''}${period ? ` over ${period}` : ''}`;
  }
  if (rule.conditionType === 'flake_rate' && rule.flakeThreshold != null) {
    const runs = rule.minRuns != null ? ` over ${plural(rule.minRuns, 'run')}` : '';
    return `from ${toPercent(rule.flakeThreshold)}% of problem runs${runs}${period ? ` in ${period}` : ''}`;
  }
  return 'without a condition';
}
