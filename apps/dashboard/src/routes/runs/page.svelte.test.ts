import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ page: { url: new URL('http://localhost/runs?project=p1') } }));
vi.mock('$app/state', () => state);
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import type { RunList, TestRun } from '../../app.d';
import '../../app.css';
import Page from './+page.svelte';

const project = { id: 'p1', name: 'Test Project', createdAt: '2026-01-01T00:00:00Z', teamId: null };
const now = Date.parse('2026-07-10T12:00:00Z');
const run = (id: string, hoursAgo: number, over: Partial<TestRun> = {}): TestRun => ({
  id, branch: 'main', commitSha: `${id}abcdef12345`, pipelineId: '41', startedAt: '2026-07-10T10:00:00Z',
  finishedAt: '2026-07-10T10:03:04Z', totalTests: 25, passed: 25, failed: 0, skipped: 0, flaky: 0,
  createdAt: new Date(now - hoursAgo * 3_600_000).toISOString(), ...over,
});
const runs = [run('r1', 0, { failed: 3, flaky: 1, passed: 21 }), run('r2', 72), run('r3', 73, { flaky: 1, passed: 24 })];

const show = (
  over: Partial<RunList> | null = {},
  filters: { status?: 'failed' | 'passed'; branch?: string; page?: number } = {},
  search = ''
) => {
  state.page.url = new URL(`http://localhost/runs?project=p1${search}`);
  return render(Page, {
    props: {
      data: {
        projects: [project], selectedProject: project, apiError: null, user: null, teams: [], activeTeam: null,
        list: over === null ? null : {
          runs, counts: { all: 3, failed: 1, passed: 2 }, branches: ['main', 'fix/cart'], defaultBranch: 'main',
          lastRunAt: runs[0].createdAt, ...over,
        },
        filters: { status: null, branch: null, page: 1, ...filters },
        now,
      },
    },
  });
};

beforeEach(() => page.viewport(1280, 900));

describe('runs/+page', () => {
  it('groups the runs by day and sums up each one', async () => {
    await show();
    await expect.element(page.getByRole('heading', { name: 'Today' })).toBeInTheDocument();
    await expect.element(page.getByText('1 run, 3 failures, 1 passed on retry')).toBeInTheDocument();
    await expect.element(page.getByText('2 runs, 1 passed on retry')).toBeInTheDocument();
    await expect.element(page.getByRole('img', { name: '3 failed, 1 on retry, 21 passed' })).toBeInTheDocument();
    const link = page.getByRole('link', { name: /3 failed.*r1abcde.*3 min 4 s/ });
    await expect.element(link).toHaveAttribute('href', '/runs/r1?project=p1');
  });

  it('filters by outcome from the newest run, and keeps the branch', async () => {
    await show({}, { branch: 'fix/cart', page: 2 }, '&branch=fix%2Fcart&page=2');
    await expect.element(page.getByRole('link', { name: 'Failed 1' })).toHaveAttribute('href', '/runs?project=p1&branch=fix%2Fcart&status=failed');
    await expect.element(page.getByLabelText('Branch', { exact: true })).toHaveValue('fix/cart');
  });

  it('pages through the runs, without a total for the days that are cut', async () => {
    await show({ counts: { all: 120, failed: 1, passed: 119 } }, { page: 2 }, '&page=2');
    await expect.element(page.getByRole('link', { name: 'Show newer runs' })).toHaveAttribute('href', '/runs?project=p1');
    await expect.element(page.getByRole('link', { name: 'Show older runs' })).toHaveAttribute('href', '/runs?project=p1&page=3');
    await expect.element(page.getByText('2 runs, 1 passed on retry')).not.toBeInTheDocument();
  });

  it('says why the list is empty', async () => {
    const screen = await show({ runs: [], lastRunAt: null, counts: { all: 0, failed: 0, passed: 0 } });
    await expect.element(page.getByText('No runs yet')).toBeInTheDocument();
    await screen.unmount();
    await show({ runs: [], counts: { all: 2, failed: 0, passed: 2 } }, { status: 'failed' }, '&status=failed');
    await expect.element(page.getByText('No run failed')).toBeInTheDocument();
  });

  it('keeps a long branch name inside a phone screen', async () => {
    await page.viewport(390, 800);
    await show({ runs: [run('r1', 0, { branch: 'feature/'.repeat(20) })] });
    await expect.element(page.getByText(/^All passed/)).toBeInTheDocument();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });
});
