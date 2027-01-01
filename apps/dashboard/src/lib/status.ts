import type { IconName } from './icons';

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

/** How the status of one test result looks, on the page of a test and of a run. */
export function resultLook(status: string): ResultLook {
  return RESULTS[status] ?? SKIPPED;
}
