import { describe, it, expect, vi } from 'vitest';
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
import type { ComponentProps } from 'svelte';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import type { AdminProject } from '../../../app.d';

const project = (over: Partial<AdminProject> = {}): AdminProject => ({
  id: 'p1',
  name: 'Proj One',
  gitlabProjectId: null,
  hasToken: true,
  createdAt: '2026-01-01T00:00:00Z',
  flakeThreshold: 0.1,
  windowDays: 14,
  minRuns: 5,
  defaultBranch: null,
  webhookUrl: null,
  webhookKind: null,
  retentionDays: 30,
  autoQuarantineEnabled: false,
  quarantineThreshold: null,
  quarantineMinRuns: null,
  quarantineTtlDays: null,
  teamId: null,
  stats: { totalRuns: 3, totalTests: 9, activeFlakyTests: 1, lastRunAt: null },
  ...over,
});

// Layout half of PageData (Global Constraint 1). `data` for this route =
// { projects, selectedProject, apiError, user, teams, activeTeam } ∪
// { project, assignableTeams }. The page key is `assignableTeams`, not
// `teams` (backlog #35): the layout's `teams` (TeamSummary[], the caller's
// own memberships) stays visible instead of being shadowed.
const layout = {
  projects: [],
  selectedProject: { id: 'p1', name: 'Proj One', createdAt: '2026-01-01T00:00:00Z', teamId: null },
  apiError: null,
  user: null,
  teams: [],
  activeTeam: null,
  ruleCount: 2,
};

const globalAdmin = {
  id: 'admin1',
  email: 'admin@x.test',
  displayName: 'Admin',
  isGlobalAdmin: true,
  mustChangePassword: false,
};
const teamAdmin = {
  id: 'ta1',
  email: 'ta@x.test',
  displayName: 'Team Admin',
  isGlobalAdmin: false,
  mustChangePassword: false,
};
const adminTeams = [
  { id: 't1', name: 'Team One', createdAt: 'x', memberCount: 1, projectCount: 1 },
  { id: 't2', name: 'Team Two', createdAt: 'x', memberCount: 1, projectCount: 1 },
];

type Form = ComponentProps<typeof Page>['form'];
const show = (form: Form = null, over: Partial<AdminProject> = {}) =>
  render(Page, { props: { data: { ...layout, assignableTeams: [], project: project(over) }, form } });

describe('admin/[projectId]/+page settings', () => {
  it('fills the fields, in percent, and shows the default of an empty one', async () => {
    show();
    await expect.element(page.getByLabelText('Flaky from')).toHaveValue('10');
    await expect.element(page.getByLabelText('Period')).toHaveValue('14');
    await expect.element(page.getByLabelText('Mute from')).toHaveValue('');
    await expect.element(page.getByLabelText('Mute from')).toHaveAttribute('placeholder', '20');
    await expect.element(page.getByLabelText('Unmute after')).toHaveAttribute('placeholder', '7');
    // An empty minimum before a mute uses the one of the detection.
    await expect
      .element(page.getByRole('region', { name: 'Automatic mute' }).getByLabelText('Minimum runs'))
      .toHaveAttribute('placeholder', '5');
  });

  it('ties each error to its field', async () => {
    show({ action: 'patch', errors: { windowDays: 'must be between 1 and 90' } });
    const field = page.getByLabelText('Period');
    await expect.element(field).toHaveAttribute('aria-invalid', 'true');
    await expect.element(field).toHaveAccessibleDescription('Only runs from this period count. must be between 1 and 90');
    await expect.element(page.getByRole('alert')).toMatchTextContent('Nothing was saved.');
  });

  it('confirms a successful save', async () => {
    show({ action: 'patch', success: true });
    await expect.element(page.getByRole('status')).toMatchTextContent('Settings saved');
  });

  it('saves the duration of old runs with the settings, before a preview', async () => {
    show();
    const field = page.getByLabelText('Keep for');
    const preview = page.getByRole('button', { name: 'Preview' });
    await expect.element(field).toHaveAttribute('form', 'project-settings');
    await expect.element(preview).toBeEnabled();
    await field.fill('60');
    await expect.element(preview).toBeDisabled();
    await expect.element(page.getByText('Save your changes to preview with this duration.')).toBeVisible();
  });
});

describe('admin/[projectId]/+page lifecycle', () => {
  it('confirms before replacing the token, then shows the new one once', async () => {
    const { rerender } = await show();
    await page.getByRole('button', { name: 'Create a new token' }).click();
    await expect.element(page.getByRole('dialog', { name: 'Create a new token?' })).toBeVisible();
    await rerender({ form: { action: 'rotate', token: 'rot_tok' } });
    await expect.element(page.getByText('rot_tok')).toBeVisible();
    await page.getByRole('button', { name: 'I saved it' }).click();
    await expect.element(page.getByText('rot_tok')).not.toBeInTheDocument();
  });

  it('shows what would be deleted before deleting old runs', async () => {
    show({ action: 'prune', prune: { dryRun: true, cutoff: '2026-01-01T12:00:00Z', runsToDelete: 5, resultsToDelete: 2000 } });
    await expect.element(page.getByRole('dialog', { name: 'Delete 5 old runs?' })).toBeVisible();
    await expect.element(page.getByText('5 runs and 2,000 results from before Jan 1, 2026 are deleted for good.')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Delete old runs' })).toBeEnabled();
  });

  it('has nothing to confirm when no run is old enough', async () => {
    show({ action: 'prune', prune: { dryRun: true, cutoff: '2026-01-01T12:00:00Z', runsToDelete: 0, resultsToDelete: 0 } });
    await expect.element(page.getByRole('status')).toMatchTextContent('No run is old enough to be deleted');
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  });

  it('cannot preview without a duration', async () => {
    show(null, { retentionDays: null });
    await expect.element(page.getByRole('button', { name: 'Preview' })).toBeDisabled();
    await expect.element(page.getByText(/Runs are kept forever/)).toBeVisible();
  });

  it('keeps Delete disabled until the exact name is typed', async () => {
    show();
    await page.getByRole('button', { name: 'Delete project' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete Proj One?' });
    const confirm = dialog.getByRole('button', { name: 'Delete project' });
    await expect.element(confirm).toBeDisabled();
    await dialog.getByLabelText('Type Proj One to confirm').fill('Proj One');
    await expect.element(confirm).toBeEnabled();
  });
});

describe('admin/[projectId]/+page team assignment (Task 7b)', () => {
  it('shows a team select, pre-selected to the project team, for a global admin', async () => {
    render(Page, {
      props: {
        data: { ...layout, project: project({ teamId: 't2' }), assignableTeams: adminTeams, user: globalAdmin },
        form: null,
      },
    });
    const select = page.getByLabelText('Team');
    await expect.element(select).toBeInTheDocument();
    await expect.element(select).toHaveValue('t2');
  });

  it('pre-selects "Unassigned" when the project has no team', async () => {
    render(Page, {
      props: {
        data: { ...layout, project: project({ teamId: null }), assignableTeams: adminTeams, user: globalAdmin },
        form: null,
      },
    });
    await expect.element(page.getByLabelText('Team')).toHaveValue('');
  });

  it('hides the team select for a team_admin', async () => {
    render(Page, {
      props: {
        data: { ...layout, project: project(), assignableTeams: [], user: teamAdmin },
        form: null,
      },
    });
    await expect.element(page.getByLabelText('Team')).not.toBeInTheDocument();
  });

  it('hides the team select for an anonymous/absent user', async () => {
    render(Page, {
      props: {
        data: { ...layout, project: project(), assignableTeams: [], user: null },
        form: null,
      },
    });
    await expect.element(page.getByLabelText('Team')).not.toBeInTheDocument();
  });
});
