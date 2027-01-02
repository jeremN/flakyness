import type { ListedTest, TestChanges, Verdict } from '../app.d';
import { formatDuration } from './format';
import type { IconName } from './icons';

interface Look {
  label: string;
  icon: IconName;
  text: string;
  tile: string;
}

// `flaky` reads "Unstable": the word "flaky" belongs to the flake rate, which
// also counts tests that fail every time.
const VERDICTS: Record<Verdict, Look> = {
  broken: { label: 'Broken', icon: 'circle-x', text: 'text-danger-text', tile: 'bg-danger-soft text-danger-text' },
  failing: { label: 'Failing', icon: 'circle-alert', text: 'text-danger-text', tile: 'bg-danger-soft text-danger-text' },
  flaky: { label: 'Unstable', icon: 'shuffle', text: 'text-warning-text', tile: 'bg-warning-soft text-warning-text' },
  'insufficient-data': { label: 'Not enough data', icon: 'circle-dashed', text: 'text-fg', tile: 'bg-subtle text-fg-muted' },
  healthy: { label: 'Healthy', icon: 'check', text: 'text-success-text', tile: 'bg-success-soft text-success-text' },
};
export const MUTED_LOOK: Look = { label: 'Muted', icon: 'bell-off', text: 'text-fg', tile: 'bg-subtle text-fg-muted' };

export const SLOWER_LOOK: Look = { label: 'Slower', icon: 'timer', text: 'text-warning-text', tile: 'bg-warning-soft text-warning-text' };
export const MISSING_LOOK: Look = { label: 'Missing', icon: 'search-x', text: 'text-warning-text', tile: 'bg-warning-soft text-warning-text' };

/** Most urgent first. */
export const ALL_VERDICTS = Object.keys(VERDICTS) as Verdict[];

export function verdictLook(verdict: Verdict): Look {
  return VERDICTS[verdict];
}

export function verdictLabel(verdict: Verdict): string {
  return VERDICTS[verdict].label;
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** "Dec 31". In UTC, like the API's days, so the server and the browser agree. */
export function shortDay(date: string): string {
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "1.0s before, 3.0s now, since Dec 31" */
export function slowdownReason({ beforeMs, nowMs, since }: NonNullable<TestChanges['slowdown']>): string {
  return `${formatDuration(beforeMs)} before, ${formatDuration(nowMs)} now, since ${shortDay(since)}`;
}

export function missingReason({ lastSeen, missedRuns }: NonNullable<TestChanges['missing']>): string {
  return `Absent from the last ${missedRuns} runs of its suite, last seen ${shortDay(lastSeen)}`;
}

type Evidence = Pick<
  ListedTest,
  'verdict' | 'unstableCommits' | 'totalCommits' | 'consecutiveFailures' | 'failingSince'
>;

/** Why a test that needs attention got its verdict. */
export function attentionReason(test: Evidence, defaultBranch: string): string {
  if (test.verdict === 'flaky') {
    return test.unstableCommits > 0
      ? `Mixed results on ${test.unstableCommits} of ${plural(test.totalCommits, 'commit')}`
      : `Keeps breaking and recovering on ${defaultBranch}`;
  }
  if (test.consecutiveFailures === 1) return `Failed the latest run on ${defaultBranch}`;
  const streak = `Failed the last ${test.consecutiveFailures} runs on ${defaultBranch}`;
  return test.failingSince ? `${streak}, since ${shortDay(test.failingSince)}` : streak;
}

/** Why a test got its verdict, whichever it is. */
export function verdictReason(
  test: Evidence & Pick<ListedTest, 'totalRuns' | 'flakeRate'>,
  context: { defaultBranch: string; minRuns: number; windowDays: number }
): string {
  switch (test.verdict) {
    case 'healthy':
      return test.flakeRate === 0 ? 'Passed every run' : 'No current problem';
    case 'insufficient-data':
      if (test.totalRuns === 0) return `No run in the last ${plural(context.windowDays, 'day')}`;
      return test.totalRuns < context.minRuns
        ? `Only ${plural(test.totalRuns, 'run')} so far, ${context.minRuns} needed`
        : `Failed only outside ${context.defaultBranch}`;
    default:
      return attentionReason(test, context.defaultBranch);
  }
}
