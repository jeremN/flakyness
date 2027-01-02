import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import type { AttentionTest, ProjectHealth, TestRun } from '../app.d';

const NOW = Date.parse('2026-07-10T12:00:00Z');
const project = { id: 'p1', name: 'Proj', createdAt: '2026-01-01T00:00:00Z', teamId: null };

const attention = (testName: string, over: Partial<AttentionTest> = {}): AttentionTest => ({
  testName, verdict: 'flaky', unstableCommits: 2, totalCommits: 10, consecutiveFailures: 0, failingSince: null,
  recent: ['passed', 'flaky'], lastError: null, flakyTestId: `id-${testName}`, ...over,
});
const health = (over: Partial<ProjectHealth> = {}): ProjectHealth => ({
  windowDays: 14, minRuns: 3, defaultBranch: 'main', lastRunAt: '2026-07-10T11:48:00Z', totalTests: 5,
  counts: { broken: 0, failing: 0, flaky: 0, healthy: 5, 'insufficient-data': 0 },
  attentionCounts: { broken: 0, failing: 0, flaky: 0 }, attention: [], muted: { total: 0, firstName: null },
  slower: { total: 0, firstName: null }, missing: { total: 0, firstName: null }, stoppedSuites: [],
  daily: [
    { date: '2026-07-09', runs: 0, failed: null, retried: null },
    { date: '2026-07-10', runs: 2, failed: 1, retried: 2 },
  ],
  ...over,
});
const problems = health({
  counts: { broken: 1, failing: 0, flaky: 1, healthy: 3, 'insufficient-data': 0 },
  attentionCounts: { broken: 1, failing: 0, flaky: 1 },
  attention: [
    attention('invoice', { verdict: 'broken', consecutiveFailures: 4, lastError: 'TimeoutError: nope' }),
    attention('search'),
  ],
});
const run = (over: Partial<TestRun>): TestRun => ({
  id: 'r1', branch: 'main', commitSha: 'abcdef1234', pipelineId: null, startedAt: null, finishedAt: null,
  totalTests: 5, passed: 5, failed: 0, skipped: 0, flaky: 0, createdAt: '2026-07-10T06:00:00Z', ...over,
});
const data = (over: Record<string, unknown> = {}) => ({
  projects: [project], selectedProject: project, apiError: null, user: null, teams: [], activeTeam: null,
  health: health(), recentRuns: [run({})], latestAudit: null, canManage: true, now: NOW, ...over,
});
const show = (over: Record<string, unknown> = {}) => render(Page, { props: { data: data(over) } });

beforeEach(() => page.viewport(1280, 900));

describe('+page (overview)', () => {
  it('invites to create a project when there is none', async () => {
    await show({ selectedProject: null, health: null, recentRuns: null });
    await expect.element(page.getByText('No projects yet')).toBeInTheDocument();
  });

  it('explains how to send a first report instead of calling an empty project healthy', async () => {
    await show({ health: health({ lastRunAt: null, totalTests: 0 }), recentRuns: [] });
    await expect.element(page.getByText('Waiting for the first report')).toBeInTheDocument();
    await expect.element(page.getByText(/project-id: p1/)).toBeInTheDocument();
    await expect.element(page.getByText(/healthy/)).not.toBeInTheDocument();
  });

  it('says the health could not be loaded', async () => {
    await show({ health: null });
    await expect.element(page.getByText("Couldn't load the health of this project.")).toBeInTheDocument();
  });

  it('shows that nothing needs attention', async () => {
    await show();
    await expect.element(page.getByText('All 5 tests are healthy')).toBeInTheDocument();
    await expect.element(page.getByText('Nothing needs attention')).toBeInTheDocument();
  });

  it('lists the problems with their reason, error and history', async () => {
    await show({ health: problems });
    await expect.element(page.getByRole('heading', { name: '1 broken test' })).toBeInTheDocument();
    await expect.element(page.getByText(/Failed the last 4 runs on main/)).toBeInTheDocument();
    await expect.element(page.getByText('TimeoutError: nope')).toBeInTheDocument();
    await expect.element(page.getByText(/Mixed results on 2 of 10 commits/)).toBeInTheDocument();
    await expect
      .element(page.getByRole('img', { name: 'Last 2 results: 1 passed, 1 passed on retry' }).first())
      .toBeInTheDocument();
  });

  it('filters by verdict', async () => {
    await show({ health: problems });
    await page.getByRole('button', { name: 'Unstable 1' }).click();
    await expect.element(page.getByRole('link', { name: 'invoice' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'search' })).toBeInTheDocument();
  });

  it('shows five tests, then all of them on demand', async () => {
    const many = Array.from({ length: 7 }, (_, i) => attention(`test ${i}`));
    await show({
      health: health({ attention: many, attentionCounts: { broken: 0, failing: 0, flaky: 7 } }),
    });
    await expect.element(page.getByRole('link', { name: 'test 4' })).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'test 5' })).not.toBeInTheDocument();
    await page.getByRole('button', { name: 'Show all 7 tests' }).click();
    await expect.element(page.getByRole('link', { name: 'test 6' })).toBeInTheDocument();
  });

  it('offers Mute only to somebody who can, on a test that can be', async () => {
    const some = { ...problems, attention: [attention('a'), attention('b', { flakyTestId: null })] };
    const screen = await show({ health: some });
    await expect.element(page.getByRole('button', { name: 'Mute a' })).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Mute b' })).not.toBeInTheDocument();
    await screen.rerender({ data: data({ health: some, canManage: false }) });
    await expect.element(page.getByRole('button', { name: 'Mute a' })).not.toBeInTheDocument();
  });

  it('tells a day without runs from a day without problems', async () => {
    await show();
    await expect.element(page.getByText('Jul 9: no runs')).toBeInTheDocument();
    await expect.element(page.getByText('Jul 10: 1 failure, 2 passed on retry')).toBeInTheDocument();
  });

  it('warns about the suites that no longer arrive, and links their last run', async () => {
    const suite = {
      lastRunId: 'r7', lastRunAt: '2026-07-05T02:00:00Z', tests: 200, firstTest: 'adds', firstFile: 'src/add.test.ts',
    };
    const screen = await show({ health: health({ stoppedSuites: [suite] }) });
    await expect.element(page.getByRole('heading', { name: 'A test suite no longer arrives' })).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: /200 tests, last received Jul 5 src\/add\.test\.ts/ }))
      .toHaveAttribute('href', '/runs/r7?project=p1');
    screen.unmount();
    await show();
    await expect.element(page.getByText(/no longer arrive/)).not.toBeInTheDocument();
  });

  it('links the tests that changed, only when there are some', async () => {
    await show({
      health: health({ slower: { total: 1, firstName: 'search' }, missing: { total: 12, firstName: 'login' } }),
    });
    await expect.element(page.getByRole('link', { name: /1 test got slower search/ }))
      .toHaveAttribute('href', '/tests?state=slower&project=p1');
    await expect.element(page.getByRole('link', { name: '12 tests stopped running' }))
      .toHaveAttribute('href', '/tests?state=missing&project=p1');
    await expect.element(page.getByRole('link', { name: /muted/ })).not.toBeInTheDocument();
  });

  it('links the latest runs and the muted tests', async () => {
    await show({
      recentRuns: [run({ failed: 2 })],
      health: health({ muted: { total: 1, firstName: 'slow one' } }),
    });
    await expect.element(page.getByRole('link', { name: /2 failed/ })).toHaveAttribute('href', '/runs/r1?project=p1');
    await expect
      .element(page.getByRole('link', { name: /1 test is muted/ }))
      .toHaveAttribute('href', '/tests?state=muted&project=p1');
  });

  it('fits a phone without sideways scrolling', async () => {
    await page.viewport(390, 844);
    await show({ health: problems });
    await expect.element(page.getByRole('link', { name: 'invoice' })).toBeInTheDocument();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });

  it('shows the scores of the latest audit only when there is one', async () => {
    const screen = await show();
    await expect.element(page.getByText('Latest audit')).not.toBeInTheDocument();
    await screen.unmount();
    await show({
      latestAudit: { id: 'a1', branch: 'main', createdAt: '2026-07-10T11:00:00Z', scores: { a11y: 0.93, seo: 1, perf: null } },
    });
    await expect.element(page.getByRole('link', { name: /Accessibility 93 SEO 100/ })).toHaveAttribute('href', '/audits/a1?project=p1');
  });

  it('shows the latest audit of a project that has no test report', async () => {
    await show({
      health: health({ lastRunAt: null, totalTests: 0 }), recentRuns: [],
      latestAudit: {
        id: 'a1', branch: 'main', createdAt: '2026-07-10T11:00:00Z', pageCount: 12, failedPages: 0,
        scores: { a11y: 1, seo: 0.99, perf: 0.5 },
      },
    });
    await expect.element(page.getByText('On main, 1 h ago. 12 page loads.')).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'See this audit' })).toHaveAttribute('href', '/audits/a1?project=p1');
    await expect.element(page.getByText('Waiting for the first report')).not.toBeVisible();
    await page.getByText(/How to send one/).click();
    await expect.element(page.getByText('Waiting for the first report')).toBeVisible();
  });
});
