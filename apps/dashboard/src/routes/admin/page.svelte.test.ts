import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import type { AdminProject } from '../../app.d';

const proj = (over: Partial<AdminProject> = {}): AdminProject => ({
  id: 'p1',
  name: 'Project One',
  gitlabProjectId: null,
  hasToken: true,
  createdAt: '2026-01-01T00:00:00Z',
  flakeThreshold: null,
  windowDays: null,
  minRuns: null,
  defaultBranch: null,
  webhookUrl: null,
  webhookKind: null,
  retentionDays: null,
  autoQuarantineEnabled: false,
  quarantineThreshold: null,
  quarantineMinRuns: null,
  quarantineTtlDays: null,
  teamId: null,
  stats: { totalRuns: 7, totalTests: 42, activeFlakyTests: 2, lastRunAt: '2027-01-01T11:48:00Z' },
  ...over,
});

// Layout half of PageData (Global Constraint 1): every page's `data` merges the
// layout load's { projects, selectedProject, apiError } with the page-load keys.
const layout = {
  projects: [],
  selectedProject: { id: 'p1', name: 'Project One', createdAt: '2026-01-01T00:00:00Z', teamId: null },
  apiError: null,
  // user/teams/activeTeam: added by plan 059 Task 6's +layout.server.ts — not
  // read by this page, present only so the fixture type-checks.
  user: null,
  teams: [],
  activeTeam: null,
  assignableTeams: [{ id: 't1', name: 'Boutique' }],
  now: Date.parse('2027-01-01T12:00:00Z'),
};

describe('admin/+page (list)', () => {
  it('says who to ask when the account cannot manage projects', async () => {
    render(Page, { props: { data: { ...layout, adminProjects: [], adminEnabled: false } } });
    await expect.element(page.getByRole('heading', { name: 'You cannot manage projects' })).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    render(Page, { props: { data: { ...layout, adminProjects: [], adminEnabled: true } } });
    await expect.element(page.getByText('No projects yet')).toBeInTheDocument();
  });

  it('shows the state of each project, and leads to its settings', async () => {
    const other = proj({ id: 'p2', name: 'Project Two', teamId: 't1', webhookUrl: 'https://hooks.slack.com/x' });
    render(Page, { props: { data: { ...layout, adminProjects: [proj(), other], adminEnabled: true } } });
    const row = page.getByRole('row', { name: /Project One/ });
    await expect.element(row).toMatchTextContent(/Last run 12 min ago.*Unassigned.*7.*2 tests.*Off/);
    await expect.element(page.getByRole('row', { name: /Project Two/ })).toMatchTextContent(/Boutique.*Slack/);
    await expect.element(page.getByRole('link', { name: 'Project One' })).toHaveAttribute('href', '/admin/p1');
  });
});
