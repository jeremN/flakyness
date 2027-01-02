import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ page: { url: new URL('http://localhost/tests?project=p1') } }));
vi.mock('$app/state', () => state);
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import type { ListedTest, ProjectTests } from '../../app.d';

const project = { id: 'p1', name: 'Proj', createdAt: '2026-01-01T00:00:00Z', teamId: null };
const test = (testName: string, over: Partial<ListedTest> = {}): ListedTest => ({
  testName, testFile: `e2e/${testName}.spec.ts`, verdict: 'healthy', unstableCommits: 0, totalCommits: 10,
  consecutiveFailures: 0, failingSince: null, slowdown: null, missing: null, recent: ['passed'], totalRuns: 10, flakeRate: 0,
  lastSeen: '2026-07-10T11:48:00Z', muted: false, mutedAt: null, flakyTestId: null, ...over,
});
const broken = test('invoice', { verdict: 'broken', consecutiveFailures: 4, flakeRate: 0.4, flakyTestId: 'id-invoice' });
const muted = test('slow', {
  verdict: 'insufficient-data', totalRuns: 0, flakeRate: null, recent: [], muted: true,
  mutedAt: '2026-06-01T00:00:00Z', flakyTestId: 'id-slow',
});
const tests = [broken, muted, ...Array.from({ length: 20 }, (_, i) => test(`ok ${i}`))];

const show = (over: { list?: Partial<ProjectTests> | null; canMute?: boolean } = {}, search = '') => {
  state.page.url = new URL(`http://localhost/tests?project=p1${search}`);
  return render(Page, {
    props: {
      data: {
        projects: [project], selectedProject: project, apiError: null, user: null, teams: [], activeTeam: null,
        list: over.list === null ? null : {
          windowDays: 14, minRuns: 3, defaultBranch: 'main', lastRunAt: '2026-07-10T11:48:00Z', tests, ...over.list,
        },
        canMute: over.canMute ?? true,
        now: Date.parse('2026-07-10T12:00:00Z'),
      },
    },
  });
};
const link = (name: string) => page.getByRole('link', { name, exact: true });

beforeEach(() => page.viewport(1280, 900));

describe('tests/+page', () => {
  it('explains each test and keeps the healthy ones short', async () => {
    await show();
    await expect.element(page.getByText(/Failed the last 4 runs on main/)).toBeInTheDocument();
    await expect.element(page.getByText(/No run in the last 14 days, muted since Jun 1/)).toBeInTheDocument();
    await expect.element(page.getByText(/^40\.0%/)).toBeInTheDocument();
    await expect.element(link('ok 7')).toBeInTheDocument();
    await expect.element(link('ok 8')).not.toBeInTheDocument();
    await page.getByRole('button', { name: 'Show 12 more healthy tests' }).click();
    await expect.element(link('ok 19')).toBeInTheDocument();
    await expect.element(link('invoice')).toHaveAttribute('href', '/tests/invoice?project=p1');
  });

  it('filters by the state in the address, and links to the others', async () => {
    await show({}, '&state=muted&q=s');
    await expect.element(link('slow')).toBeInTheDocument();
    await expect.element(link('invoice')).not.toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'Muted 1' })).toHaveAttribute('aria-current', 'true');
    await expect.element(page.getByRole('link', { name: 'Broken 1' })).toHaveAttribute('href', '/tests?project=p1&state=broken&q=s');
    await expect.element(page.getByRole('link', { name: 'All 22' })).toHaveAttribute('href', '/tests?project=p1&q=s');
  });

  it('shows the tests that changed before the healthy ones', async () => {
    const slower = test('search', { slowdown: { beforeMs: 1000, nowMs: 3000, since: '2026-07-08T10:00:00Z' } });
    await show({ list: { tests: [slower, ...tests] } });
    await expect.element(page.getByText(/Slower 1\.0s before, 3\.0s now, since Jul 8/)).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'Slower 1' })).toHaveAttribute('href', '/tests?project=p1&state=slower');
  });

  it('follows the search field while it is typed in', async () => {
    await show();
    const form = document.querySelector<HTMLFormElement>('form[role="search"]')!;
    form.requestSubmit = vi.fn();
    const field = page.getByRole('searchbox', { name: 'Name or file' });
    await field.fill('INVOICE.spec');
    await expect.element(link('invoice')).toBeInTheDocument();
    await expect.element(link('ok 0')).not.toBeInTheDocument();
    await field.fill('chekout');
    await expect.element(page.getByText('No test matches “chekout”')).toBeInTheDocument();
    await page.getByRole('button', { name: 'Clear the search' }).click();
    await expect.element(link('ok 0')).toBeInTheDocument();
    await vi.waitFor(() => expect(form.requestSubmit).toHaveBeenCalled());
  });

  it('offers Mute and Unmute only where they work', async () => {
    await show();
    await expect.element(page.getByRole('button', { name: 'Mute invoice' })).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Unmute slow' })).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Mute ok 0' })).not.toBeInTheDocument();
  });

  it('offers neither to somebody who cannot mute', async () => {
    await show({ canMute: false });
    await expect.element(link('invoice')).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: /mute/i })).not.toBeInTheDocument();
  });

  it('tells a project without reports from a quiet period', async () => {
    const screen = await show({ list: { tests: [], lastRunAt: null } });
    await expect.element(page.getByText('No tests yet')).toBeInTheDocument();
    screen.unmount();
    await show({ list: { tests: [] } });
    await expect.element(page.getByText('No test ran in the last 14 days')).toBeInTheDocument();
  });

  it('shows a period that is not in the usual list', async () => {
    await show({ list: { windowDays: 21 } });
    await expect.element(page.getByRole('combobox', { name: 'Period' })).toHaveValue('21');
  });

  it('fits a phone without sideways scrolling', async () => {
    await page.viewport(390, 844);
    await show();
    await expect.element(link('invoice')).toBeInTheDocument();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });
});
