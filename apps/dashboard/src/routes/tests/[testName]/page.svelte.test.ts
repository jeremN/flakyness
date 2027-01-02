import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/tests/t?project=p1') } }));
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn() }));
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import type { TestHealth, TestHistory } from '../../../app.d';

const project = { id: 'p1', name: 'Proj', createdAt: '2026-01-01T00:00:00Z', teamId: null };
const run = (id: string, status: string, over: Partial<TestHistory['history'][number]> = {}) => ({
  id, runId: `run-${id}`, testFile: 'e2e/search.spec.ts', status, durationMs: 1200, retryCount: status === 'flaky' ? 1 : 0,
  errorMessage: null, tags: null, annotations: null, createdAt: '2026-07-10T11:48:00Z', branch: 'main',
  commitSha: 'abcdef1234', ...over,
});
const history = [
  run('1', 'failed', { errorMessage: 'Error: boom\n at x', tags: ['@search'], annotations: [{ type: 'issue', description: 'ABC-1' }] }),
  run('2', 'flaky'),
  ...Array.from({ length: 10 }, (_, i) => run(`p${i}`, 'passed')),
];
const health = (over: Partial<TestHealth> = {}): TestHealth => ({
  testName: 'search works', windowDays: 14, minRuns: 3, flakeThreshold: 0.05, defaultBranch: 'main',
  lastRunAt: '2026-07-10T11:48:00Z', verdict: 'flaky', unstableCommits: 2, totalCommits: 12, consecutiveFailures: 1,
  failingSince: null, slowdown: null, missing: null, recent: ['passed', 'flaky', 'failed'], totalRuns: 12, passed: 10, failed: 1, flaky: 1,
  flakeRate: 1 / 6, avgDurationMs: 1200, lastPassedAt: '2026-07-09T00:00:00Z', flakyTestId: 'f1', muted: null,
  latestFailure: {
    runId: 'run-1', branch: 'main', commitSha: 'abcdef1234', createdAt: '2026-07-10T11:48:00Z', status: 'failed',
    message: 'Error: boom', stack: 'Error: boom\n at search.spec.ts:3',
  },
  daily: [{ date: '2026-07-09', runs: 0, failed: null, retried: null }, { date: '2026-07-10', runs: 12, failed: 1, retried: 1 }],
  ...over,
});
const show = (over: { health?: TestHealth | null; history?: TestHistory['history']; canMute?: boolean } = {}) =>
  render(Page, {
    props: {
      data: {
        projects: [project], selectedProject: project, apiError: null, user: null, teams: [], activeTeam: null,
        projectId: 'p1', canMute: over.canMute ?? true, now: Date.parse('2026-07-10T12:00:00Z'),
        health: over.health === undefined ? health() : over.health,
        testHistory: {
          testName: 'search works', flakyInfo: null,
          stats: { totalRuns: 12, passed: 10, failed: 1, flaky: 1, skipped: 0, avgDuration: 1200 },
          history: over.history ?? history,
        },
      },
    },
  });

beforeEach(() => page.viewport(1280, 900));

describe('tests/[testName]/+page', () => {
  it('leads with the verdict, its reason and its numbers', async () => {
    await show();
    await expect.element(page.getByRole('heading', { name: 'search works' })).toBeInTheDocument();
    await expect.element(page.getByText('Unstable')).toBeInTheDocument();
    await expect.element(page.getByText('Mixed results on 2 of 12 commits over the last 14 days')).toBeInTheDocument();
    await expect.element(page.getByText('16.7%')).toBeInTheDocument();
    await expect.element(page.getByText('At or above the 5% limit of the project')).toBeInTheDocument();
    await expect.element(page.getByText('Jul 9: no runs')).toBeInTheDocument();
    await expect.element(page.getByText('@search')).toBeInTheDocument();
    await expect.element(page.getByText('ABC-1')).toBeInTheDocument();
  });

  it('adds what changed to the verdict', async () => {
    const screen = await show({ health: health({ slowdown: { beforeMs: 1000, nowMs: 3000, since: '2026-07-08T10:00:00Z' } }) });
    await expect.element(page.getByText(/Slower 1\.0s before, 3\.0s now, since Jul 8/)).toBeInTheDocument();
    await expect.element(page.getByText('Unstable')).toBeInTheDocument();
    screen.unmount();
    await show({ health: health({ missing: { lastSeen: '2026-07-07T10:00:00Z', missedRuns: 4 } }) });
    await expect.element(page.getByText(/Missing Absent from the last 4 runs of its suite, last seen Jul 7/)).toBeInTheDocument();
  });

  it('shows the error first, then its stack trace on demand', async () => {
    await show();
    const error = page.getByLabelText('Error', { exact: true });
    await expect.element(error).toHaveTextContent('Error: boom');
    await expect.element(error).not.toMatchTextContent(/search\.spec\.ts:3/);
    await page.getByRole('button', { name: 'Show stack trace' }).click();
    await expect.element(error).toMatchTextContent(/search\.spec\.ts:3/);
  });

  it('links each result to its run, and filters the problems', async () => {
    await show();
    await expect.element(page.getByRole('link', { name: /Failed.*Error: boom/ })).toHaveAttribute('href', '/runs/run-1?project=p1');
    await expect.element(page.getByRole('button', { name: 'Show 2 more results' })).toBeInTheDocument();
    await page.getByRole('button', { name: 'Problems 2' }).click();
    await expect.element(page.getByText('Passed on the first attempt')).not.toBeInTheDocument();
    await expect.element(page.getByText('Passed after 1 retry')).toBeInTheDocument();
  });

  it('offers to mute, and says what it does', async () => {
    await show();
    await expect.element(page.getByRole('button', { name: 'Mute search works' })).toBeInTheDocument();
    await expect.element(page.getByText('Muting skips this test in CI')).toBeInTheDocument();
  });

  it('says how long an automatic mute lasts', async () => {
    await show({ health: health({ muted: { at: '2026-07-08T00:00:00Z', automatic: true, until: '2026-07-22T00:00:00Z' } }) });
    await expect.element(page.getByRole('button', { name: 'Unmute search works' })).toBeInTheDocument();
    await expect.element(page.getByText('Muted automatically since Jul 8')).toBeInTheDocument();
    await expect.element(page.getByText(/until Jul 22/)).toBeInTheDocument();
  });

  it('hides the button from somebody who cannot mute', async () => {
    await show({ canMute: false });
    await expect.element(page.getByText('Unstable')).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: /mute/i })).not.toBeInTheDocument();
  });

  it('keeps the history when the health is missing', async () => {
    await show({ health: null });
    await expect.element(page.getByText("Couldn't load the health of this test.")).toBeInTheDocument();
    await expect.element(page.getByText('Passed after 1 retry')).toBeInTheDocument();
  });

  it('says that the project has no result for a test', async () => {
    await show({
      history: [],
      health: health({ verdict: 'insufficient-data', totalRuns: 0, flakeRate: null, recent: [], latestFailure: null, flakyTestId: null }),
    });
    await expect.element(page.getByText('No run in the last 14 days')).toBeInTheDocument();
    await expect.element(page.getByText('This project has no result for this test.')).toBeInTheDocument();
  });

  it('fits a phone without sideways scrolling', async () => {
    await page.viewport(390, 844);
    await show();
    await expect.element(page.getByRole('heading', { name: 'search works' })).toBeInTheDocument();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });
});
