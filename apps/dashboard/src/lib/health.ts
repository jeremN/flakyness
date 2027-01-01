import type { AttentionTest, AttentionVerdict, ProjectHealth, TestRun } from '../app.d';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The one sentence at the top of the home page. It talks about the tests that
 * need somebody, so muted ones do not count; they only change the "all healthy"
 * wording, which would otherwise be false.
 */
export function healthHeadline(
  health: Pick<ProjectHealth, 'totalTests' | 'counts' | 'attentionCounts' | 'windowDays'>
): string {
  const { totalTests, counts, attentionCounts } = health;
  const { broken, failing, flaky } = attentionCounts;

  if (totalTests === 0) return `No test ran in the last ${health.windowDays} days`;
  if (broken && failing) return `${plural(broken, 'broken test')}, ${failing}\u00a0just started failing`;
  if (broken) return plural(broken, 'broken test');
  if (failing) return `${plural(failing, 'test')} just started failing`;
  if (flaky) return plural(flaky, 'unstable test');
  if (counts.broken + counts.failing + counts.flaky > 0) return 'Only muted tests have problems';
  if (counts['insufficient-data'] === totalTests) return 'Too early to tell';
  if (counts['insufficient-data'] > 0) return 'No known problems';
  return totalTests === 1 ? 'The only test is healthy' : `All ${totalTests} tests are healthy`;
}

/** Why a test needs attention, next to its verdict. */
export function attentionReason(test: AttentionTest, defaultBranch: string): string {
  if (test.verdict === 'flaky') {
    return test.unstableCommits > 0
      ? `Mixed results on ${test.unstableCommits} of ${plural(test.totalCommits, 'commit')}`
      : `Keeps breaking and recovering on ${defaultBranch}`;
  }
  if (test.consecutiveFailures === 1) return `Failed the latest run on ${defaultBranch}`;
  const streak = `Failed the last ${test.consecutiveFailures} runs on ${defaultBranch}`;
  return test.failingSince ? `${streak}, since ${shortDay(test.failingSince)}` : streak;
}

/** "Dec 31". In UTC, like the API's days, so the server and the browser agree. */
export function shortDay(date: string): string {
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "now", "12 min", "6 h", "3 d", then a date once a week has passed. */
export function shortAge(date: string, now: number): string {
  const minutes = Math.floor((now - new Date(date).getTime()) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))} d`;
  return shortDay(date);
}

export function lastRunLabel(lastRunAt: string, now: number): string {
  const age = shortAge(lastRunAt, now);
  if (age === 'now') return 'Last run just now';
  return now - new Date(lastRunAt).getTime() < 7 * 86_400_000 ? `Last run ${age} ago` : `Last run ${age}`;
}

export function runOutcome(run: Pick<TestRun, 'failed' | 'flaky'>): { label: string; ok: boolean } {
  if (run.failed > 0) return { label: `${run.failed} failed`, ok: false };
  if (run.flaky > 0) return { label: `${run.flaky} passed on retry`, ok: true };
  return { label: 'All passed', ok: true };
}

/** "Last 12 results: 6 passed, 6 failed", for people who cannot see the bars. */
export function recentLabel(recent: string[]): string {
  const count = (status: string) => recent.filter((s) => s === status).length;
  const parts = [
    [count('passed'), 'passed'],
    [count('flaky'), 'passed on retry'],
    [count('failed'), 'failed'],
  ].filter(([n]) => n);
  return `Last ${plural(recent.length, 'result')}: ${parts.map(([n, what]) => `${n} ${what}`).join(', ')}`;
}

export function dayLabel(day: ProjectHealth['daily'][number]): string {
  if (day.failed === null || day.retried === null) return `${shortDay(day.date)}: no runs`;
  return `${shortDay(day.date)}: ${plural(day.failed, 'failure')}, ${day.retried} passed on retry`;
}

export const ATTENTION_VERDICTS: AttentionVerdict[] = ['broken', 'failing', 'flaky'];
