import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import type { AuditRun } from '../../app.d';
import Page from './+page.svelte';

const project = { id: 'p1', name: 'Proj', createdAt: '2026-01-01T00:00:00Z', teamId: null };
const run = (id: string, over: Partial<AuditRun> = {}): AuditRun => ({
  id, branch: 'main', commitSha: 'abcdef1234567', pipelineId: '42', startedAt: null, finishedAt: null,
  createdAt: '2026-03-15T10:00:00Z', pageCount: 8, failedPages: 2, scores: { a11y: 0.9, seo: 1, perf: null }, ...over,
});
const show = (runs: AuditRun[], branches = ['main'], branch: string | null = 'main') =>
  render(Page, {
    props: {
      data: {
        projects: [project], selectedProject: project, apiError: null, user: null, teams: [], activeTeam: null,
        audits: { runs, branches, defaultBranch: 'main' }, branch,
      } as never,
    },
  });

it('shows the latest scores, how they moved and the audits', async () => {
  await show([run('a2'), run('a1', { scores: { a11y: 0.94, seo: 1, perf: 0.5 } })]);
  const a11y = page.getByRole('region', { name: 'Accessibility' });
  await expect.element(a11y.getByText('4 points lower than the previous audit')).toBeInTheDocument();
  // Oldest first.
  await expect.element(a11y.getByRole('listitem').first()).toMatchTextContent(/94 of 100/);
  const perf = page.getByRole('region', { name: 'Performance' });
  await expect.element(perf.getByText('Not measured', { exact: true })).toBeInTheDocument();
  await expect.element(perf.getByRole('listitem').last()).toMatchTextContent(/not measured/);
  const link = page.getByRole('link', { name: /8 page loads, 2 failed · abcdef1 · #42/ }).first();
  await expect.element(link).toHaveAttribute('href', '/audits/a2?project=p1');
});

it('explains audits when there is none, and keeps the filter on a branch without one', async () => {
  const screen = await show([], [], null);
  await expect.element(page.getByText('No audits yet')).toBeInTheDocument();
  await screen.unmount();
  await show([], ['main'], 'gone');
  await expect.element(page.getByText('No audit here')).toBeInTheDocument();
  await expect.element(page.getByRole('combobox', { name: 'Branch' })).toHaveValue('gone');
});
