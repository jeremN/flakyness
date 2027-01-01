import type { TestHealth, TestHistory } from '../app.d';
import type { IconName } from './icons';
import { shortDay } from './verdict';

type Result = TestHistory['history'][number];

interface ResultLook {
  label: string;
  icon: IconName;
  text: string;
  tile: string;
}

const RESULTS: Record<string, ResultLook> = {
  failed: { label: 'Failed', icon: 'x', text: 'text-danger-text', tile: 'bg-danger-soft text-danger-text' },
  flaky: { label: 'On retry', icon: 'rotate-cw', text: 'text-warning-text', tile: 'bg-warning-soft text-warning-text' },
  passed: { label: 'Passed', icon: 'check', text: 'text-success-text', tile: 'bg-success-soft text-success-text' },
};
const SKIPPED: ResultLook = { label: 'Skipped', icon: 'minus', text: 'text-fg', tile: 'bg-subtle text-fg-muted' };

export function resultLook(status: string): ResultLook {
  return RESULTS[status] ?? SKIPPED;
}

/** The line under the outcome of one result. */
export function resultDetail(run: Pick<Result, 'status' | 'retryCount' | 'errorMessage'>): string {
  if (run.status === 'flaky') {
    return run.retryCount && run.retryCount > 1 ? `Passed after ${run.retryCount} retries` : 'Passed after 1 retry';
  }
  if (run.status === 'passed') return 'Passed on the first attempt';
  if (run.status !== 'failed') return 'Did not run';
  const line = run.errorMessage?.split('\n').map((l) => l.trim()).find(Boolean);
  return line ?? 'No error message';
}

/** Where the test stands against the limit from which a project calls it flaky. */
export function limitLabel(rate: number, threshold: number): string {
  const limit = `${Number((threshold * 100).toFixed(1))}%`;
  return rate >= threshold ? `At or above the ${limit} limit of the project` : `Below the ${limit} limit of the project`;
}

/** What muting does, or how long the current mute lasts. */
export function muteNote(muted: TestHealth['muted']): { title: string; text: string } {
  if (!muted) {
    return {
      title: 'Muting skips this test in CI',
      text: 'It stays muted until someone unmutes it. Its history is kept.',
    };
  }
  const since = muted.at ? ` since ${shortDay(muted.at)}` : '';
  if (muted.automatic) {
    return {
      title: `Muted automatically${since}`,
      text: muted.until
        ? `CI skips this test until ${shortDay(muted.until)}, or until someone unmutes it.`
        : 'CI skips this test until someone unmutes it.',
    };
  }
  return { title: `Muted${since}`, text: 'CI skips this test until someone unmutes it.' };
}
