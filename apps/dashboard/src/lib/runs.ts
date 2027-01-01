import type { RunOutcome, RunResult, TestRun } from '../app.d';
import type { IconName } from './icons';
import { resultLook } from './status';

/** Runs on one page of the list. */
export const RUNS_PAGE = 50;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function parseOutcome(raw: string | null): RunOutcome | null {
  return raw === 'failed' || raw === 'passed' ? raw : null;
}

/** Page number of the list, from 1. */
export function parsePage(raw: string | null): number {
  const page = parseInt(raw ?? '', 10);
  return Number.isNaN(page) ? 1 : Math.min(Math.max(page, 1), 10_000);
}

type Counts = Pick<TestRun, 'passed' | 'failed' | 'flaky'>;

/** Status whose look sums up a run. */
function runStatus(run: Counts): string {
  if (run.failed > 0) return 'failed';
  if (run.flaky > 0) return 'flaky';
  return run.passed > 0 ? 'passed' : 'skipped';
}

export function runLook(run: Counts): { icon: IconName; tile: string } {
  return resultLook(runStatus(run));
}

/** The one sentence at the top of the page of a run. */
export function runHeadline(run: Counts & Pick<TestRun, 'skipped'>): string {
  const retried = run.flaky > 0 ? `${run.flaky} passed on retry` : null;
  if (run.failed > 0) return [`${plural(run.failed, 'test')} failed`, retried].filter(Boolean).join(', ');
  if (run.flaky > 0) return `${plural(run.flaky, 'test')} passed on retry`;
  if (run.passed === 0) return run.skipped > 0 ? 'Every test was skipped' : 'No test ran';
  return run.passed === 1 ? '1 test passed' : `All ${run.passed} tests passed`;
}

/** "3 failed, 1 on retry, 21 passed", under the bar of a run. */
export function runCounts(run: Pick<TestRun, 'failed' | 'flaky' | 'passed' | 'skipped'>): string {
  const parts = [
    [run.failed, 'failed'],
    [run.flaky, 'on retry'],
    [run.passed, 'passed'],
    [run.skipped, 'skipped'],
  ].filter(([n]) => n);
  return parts.map(([n, what]) => `${n} ${what}`).join(', ') || 'No tests';
}

export interface RunDay {
  /** `YYYY-MM-DD` in the time zone of the reader. */
  date: string;
  label: string;
  runs: TestRun[];
}

// en-CA writes dates as YYYY-MM-DD.
const isoDay = (date: number | string, timeZone: string) => new Date(date).toLocaleDateString('en-CA', { timeZone });

/** Runs, newest first, grouped by day as the reader's calendar has it. */
export function groupByDay(runs: TestRun[], now: number, timeZone: string): RunDay[] {
  const today = isoDay(now, timeZone);
  // Days are compared as dates, so that a day of 23 or 25 hours changes nothing.
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  const days: RunDay[] = [];
  for (const run of runs) {
    const date = isoDay(run.createdAt, timeZone);
    if (days.at(-1)?.date !== date) {
      const label =
        date === today
          ? 'Today'
          : date === yesterday
            ? 'Yesterday'
            : new Date(date).toLocaleDateString('en-US', {
                timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric',
                ...(Date.parse(today) - Date.parse(date) < 180 * 86_400_000 ? {} : { year: 'numeric' }),
              });
      days.push({ date, label, runs: [] });
    }
    days[days.length - 1].runs.push(run);
  }
  return days;
}

/** "4 runs, 7 failures, 6 passed on retry" */
export function daySummary(runs: Pick<TestRun, 'failed' | 'flaky'>[]): string {
  const sum = (key: 'failed' | 'flaky') => runs.reduce((total, run) => total + (run[key] ?? 0), 0);
  const [failed, flaky] = [sum('failed'), sum('flaky')];
  return [
    plural(runs.length, 'run'),
    failed ? plural(failed, 'failure') : null,
    flaky ? `${flaky} passed on retry` : null,
  ].filter(Boolean).join(', ');
}

/** "20:43" */
export function clockTime(date: string, timeZone: string): string {
  return new Date(date).toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' });
}

/** "Jan 1, 20:43" */
export function dayAndTime(date: string, timeZone: string): string {
  const day = new Date(date).toLocaleDateString('en-US', { timeZone, month: 'short', day: 'numeric' });
  return `${day}, ${clockTime(date, timeZone)}`;
}

type Problem = Pick<RunResult, 'status' | 'earlier'>;

/** A failure of a test that had no problem in its earlier runs on the branch. */
export function isNewFailure({ status, earlier }: Problem): boolean {
  return status === 'failed' && earlier !== null && earlier.runs > 0 && earlier.problems === 0;
}

/** How many of the failures are new. `null` when the run has no failure. */
export function newFailuresLabel(results: Problem[], branch: string): string | null {
  const failures = results.filter((r) => r.status === 'failed');
  if (failures.length === 0) return null;
  if (failures.every((r) => !r.earlier?.runs)) return `No earlier result on ${branch} to compare with`;
  const fresh = failures.filter(isNewFailure).length;
  if (failures.length === 1) return fresh ? 'This failure is new' : 'This test already had problems before this run';
  if (fresh === 0) return 'None of these failures is new';
  if (fresh === failures.length) return 'All these failures are new';
  return fresh === 1 ? '1 of these failures is new' : `${fresh} of these failures are new`;
}

/** What is beside the status of one result of a run. */
export function resultReason(result: Pick<RunResult, 'status' | 'retryCount' | 'earlier'>, branch: string): string {
  const { status, earlier, retryCount } = result;
  if (status === 'flaky') {
    return retryCount && retryCount > 1 ? `Passed after ${retryCount} retries` : 'Passed after 1 retry';
  }
  if (status !== 'failed' || !earlier) return '';
  if (earlier.runs === 0) return `First result on ${branch}`;
  if (earlier.problems === 0) return 'New failure';
  if (earlier.failedInARow > 0) return `Failed ${earlier.failedInARow + 1} runs in a row on ${branch}`;
  return `Had problems in ${earlier.problems} of ${plural(earlier.runs, 'earlier run')}`;
}

export interface ResultError {
  message: string;
  /** Only when it says more than the message. */
  stack: string | null;
}

// Test runners colour their errors for a terminal.
const COLOURS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');
export const plainText = (text: string) => text.replace(COLOURS, '').trim();

/** The errors of one result, ready to be shown. */
export function resultErrors(result: Pick<RunResult, 'errorMessage' | 'failureDetail'>): ResultError[] {
  const errors = result.failureDetail?.errors.length
    ? result.failureDetail.errors
    : [{ message: result.errorMessage ?? undefined }];
  return errors.flatMap((error: { message?: string; value?: string; snippet?: string; stack?: string }) => {
    const message = [error.message ?? error.value, error.snippet].filter(Boolean).map((t) => plainText(t!)).join('\n\n');
    const stack = error.stack ? plainText(error.stack) : '';
    if (!message) return stack ? [{ message: stack, stack: null }] : [];
    return [{ message, stack: stack && stack !== message ? stack : null }];
  });
}
