import { describe, it, expect, vi } from 'vitest';
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Page from './+page.svelte';

const data = {
  projects: [],
  selectedProject: { id: 'p1', name: 'Project One', createdAt: '2026-01-01T00:00:00Z', teamId: null },
  apiError: null,
  user: null,
  teams: [],
  activeTeam: null,
  adminProjects: [],
  adminEnabled: true,
  assignableTeams: [{ id: 't1', name: 'Boutique' }, { id: 't2', name: 'Platform' }],
  now: 0,
};

describe('admin/new/+page', () => {
  it('shows the create form by default', async () => {
    render(Page, { props: { data, form: null } });
    await expect.element(page.getByRole('dialog', { name: 'New project' })).toBeVisible();
    await expect.element(page.getByLabelText('Name')).toHaveFocus();
    await expect.element(page.getByLabelText('Team')).toHaveValue('');
  });

  it('shows the show-once token instead of the form after a successful create', async () => {
    render(Page, { props: { data, form: { created: true, token: 'flk_xyz', warning: 'w', projectName: 'proj' } } });
    await expect.element(page.getByRole('dialog', { name: 'Copy the token of proj' })).toBeVisible();
    await expect.element(page.getByText('flk_xyz')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Create project' })).not.toBeInTheDocument();
  });

  it('keeps what was typed when the name is refused', async () => {
    render(Page, { props: { data, form: { message: 'Name already taken', name: 'dup', teamId: 't2' } } });
    await expect.element(page.getByRole('alert')).toMatchTextContent('Name already taken');
    await expect.element(page.getByLabelText('Name')).toHaveValue('dup');
    await expect.element(page.getByLabelText('Team')).toHaveValue('t2');
  });
});
