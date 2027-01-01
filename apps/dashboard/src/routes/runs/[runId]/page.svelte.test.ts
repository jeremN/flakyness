import { describe, it, expect, vi } from 'vitest';
const state = vi.hoisted(() => ({ page: { url: new URL('http://localhost/runs/r1?project=p1') } }));
vi.mock('$app/state', () => state);
vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn() }));
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import type { RunDetail, RunResult, TestRun } from '../../../app.d';
import Page from './+page.svelte';

const project = { id: 'p1', name: 'Proj', createdAt: '2026-01-01T00:00:00Z', teamId: null };
const run: TestRun = {
  id: 'r1', branch: 'main', commitSha: 'abcdef1234567', pipelineId: '42', startedAt: '2026-03-15T09:57:00Z',
  finishedAt: '2026-03-15T10:00:04Z', totalTests: 25, passed: 22, failed: 2, skipped: 0, flaky: 1,
  createdAt: '2026-03-15T10:00:00Z',
};
const result = (testName: string, over: Partial<RunResult> = {}): RunResult => ({
  testName, testFile: `e2e/${testName}.spec.ts`, status: 'failed', durationMs: 4700, retryCount: 0,
  errorMessage: null, tags: [], annotations: [], failureDetail: null, earlier: null, ...over,
});
const results = [
  result('promo', {
    earlier: { runs: 9, problems: 0, failedInARow: 0 },
    tags: ['@cart'], annotations: [{ type: 'issue', description: 'ABC-1' }],
    failureDetail: {
      errors: [{ message: 'AssertionError: nope', stack: 'AssertionError: nope\n at promo.spec.ts:3' }],
      stdout: 'hello', attachments: [{ name: 'screenshot', contentType: 'image/png', path: 'out/a.png' }],
    },
  }),
  result('invoice', { earlier: { runs: 9, problems: 5, failedInARow: 5 }, errorMessage: 'Error: old one' }),
  result('sync', { status: 'flaky', retryCount: 1, earlier: { runs: 9, problems: 0, failedInARow: 0 } }),
];

const show = (detail: Partial<RunDetail> | null = {}, over: { showAll?: boolean; loadFailed?: boolean; projectId?: string | null } = {}) =>
  render(Page, {
    props: {
      data: {
        projects: [], selectedProject: project, apiError: null, user: null, teams: [], activeTeam: null,
        projectId: 'p1', showAll: false, loadFailed: false, now: Date.parse('2026-03-15T10:12:00Z'), ...over,
        runDetail: detail && { run, results, truncated: false, slowest: [{ testName: 'promo', durationMs: 4700 }], ...detail },
      } as never,
    },
  });

describe('runs/[runId]/+page', () => {
  it('leads with the outcome and what is new in it', async () => {
    await show();
    await expect.element(page.getByRole('heading', { name: '2 tests failed, 1 passed on retry' })).toBeInTheDocument();
    await expect.element(page.getByText('1 of these failures is new')).toBeInTheDocument();
    await expect.element(page.getByText('Run on main, 12 min ago')).toBeInTheDocument();
    await expect.element(page.getByText('3 min 4 s')).toBeInTheDocument();
    await expect.element(page.getByText(/Failed 6 runs in a row on main/)).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'All 25' })).toHaveAttribute('href', '/runs/r1?project=p1&status=all');
    await expect.element(page.getByText('@cart, issue: ABC-1')).toBeInTheDocument();
  });

  it('opens the first problem, and its stack trace on demand', async () => {
    await show();
    await expect.element(page.getByText('AssertionError: nope')).toBeVisible();
    await expect.element(page.getByText('Error: old one')).not.toBeVisible();
    await expect.element(page.getByText('screenshot, out/a.png')).toBeVisible();
    await page.getByRole('button', { name: 'Show stack trace' }).click();
    await expect.element(page.getByText(/at promo\.spec\.ts:3/)).toBeVisible();
    await page.getByText('invoice', { exact: true }).click();
    await expect.element(page.getByText('Error: old one')).toBeVisible();
  });

  it('links a result without details straight to its test', async () => {
    await show({ results: [result('ok', { status: 'passed' })], slowest: [] }, { showAll: true });
    await expect.element(page.getByRole('link', { name: 'ok' })).toHaveAttribute('href', '/tests/ok?project=p1');
  });

  it('says so when the run has no problem', async () => {
    await show({ run: { ...run, passed: 25, failed: 0, flaky: 0 }, results: [] });
    await expect.element(page.getByRole('heading', { name: 'All 25 tests passed' })).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'See every result' })).toBeInTheDocument();
  });

  it('lists long runs bit by bit, and says when the list is cut', async () => {
    const many = Array.from({ length: 60 }, (_, i) => result(`t${i}`, { status: 'passed' }));
    await show({ results: many, truncated: true, slowest: [] }, { showAll: true });
    await expect.element(page.getByRole('link', { name: 't59' })).not.toBeInTheDocument();
    await page.getByRole('button', { name: 'Show 10 more results' }).click();
    await expect.element(page.getByRole('link', { name: 't59' })).toBeInTheDocument();
    await expect.element(page.getByText(/Only the first 60 results are listed/)).toBeInTheDocument();
  });

  it('offers a retry when the run cannot be loaded, and a hint without a project', async () => {
    const screen = await show(null, { loadFailed: true });
    await expect.element(page.getByText("Couldn't load this run.")).toBeInTheDocument();
    await screen.unmount();
    await show(null, { projectId: null });
    await expect.element(page.getByText('No project to show')).toBeInTheDocument();
  });
});
