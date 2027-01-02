import type { AttentionVerdict, ProjectHealth, TestRun } from '../app.d';
import { MISSING_LOOK, MUTED_LOOK, shortDay, SLOWER_LOOK } from './verdict';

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

export function stoppedSuitesTitle(count: number): string {
  return count === 1 ? 'A test suite no longer arrives' : `${count} test suites no longer arrive`;
}

/** The links under the problems of the home page: what changed, and what is muted. */
export function healthNotes({ slower, missing, muted }: Pick<ProjectHealth, 'slower' | 'missing' | 'muted'>) {
  const notes = [
    { state: 'slower', look: SLOWER_LOOK, ...slower, text: `${plural(slower.total, 'test')} got slower` },
    { state: 'missing', look: MISSING_LOOK, ...missing, text: `${plural(missing.total, 'test')} stopped running` },
    { state: 'muted', look: MUTED_LOOK, ...muted, text: plural(muted.total, 'test is muted', 'tests are muted') },
  ];
  return notes
    .filter((note) => note.total > 0)
    // With several tests, one name would read as if it were the only one.
    .map(({ state, look, text, total, firstName }) => ({ state, look, text, detail: total === 1 ? firstName : null }));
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

/** "just now", "6 h ago", then a date once a week has passed. */
export function longAge(date: string, now: number): string {
  const age = shortAge(date, now);
  if (age === 'now') return 'just now';
  return now - new Date(date).getTime() < 7 * 86_400_000 ? `${age} ago` : age;
}

export function lastRunLabel(lastRunAt: string, now: number): string {
  return `Last run ${longAge(lastRunAt, now)}`;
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
