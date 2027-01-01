import { beforeEach, describe, it, expect, vi } from 'vitest';
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
const { appPage } = vi.hoisted(() => ({ appPage: { url: new URL('http://localhost/admin/teams') } }));
vi.mock('$app/state', () => ({ page: appPage }));
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import type { AdminTeam, AdminUser } from '../../../app.d';

// Layout half of PageData (root +layout.server.ts, Global Constraint 1):
// `data` for this route = { projects, selectedProject, apiError, user, teams,
// activeTeam } ∪ { teams: AdminTeam[], users: AdminUser[] } from this page's
// own load. Note the name collision: the layout's `teams` (TeamSummary[], the
// signed-in user's own memberships) is shadowed by this page's `teams`
// (AdminTeam[], every team) in the merged PageData — this page only ever
// reads its own.
const layoutData = {
  projects: [],
  selectedProject: { id: 'p1', name: 'Proj One', createdAt: '2026-01-01T00:00:00Z', teamId: null },
  apiError: null,
  user: { id: 'admin1', email: 'admin@x.test', displayName: 'Admin', isGlobalAdmin: true, mustChangePassword: false },
  activeTeam: null,
  adminProjects: [],
};

function team(overrides: Partial<AdminTeam> = {}): AdminTeam {
  return { id: 't1', name: 'Team One', createdAt: '2026-01-01T00:00:00Z', memberCount: 3, projectCount: 7, ...overrides };
}

function user(overrides: Partial<AdminUser> = {}): AdminUser {
  return {
    id: 'u1',
    email: 'alice@x.test',
    displayName: 'Alice',
    isGlobalAdmin: false,
    mustChangePassword: false,
    createdAt: '2026-01-01T00:00:00Z',
    lastLoginAt: null,
    teams: [],
    ...overrides,
  };
}

const show = (over: Record<string, unknown> = {}, form: Record<string, unknown> | null = null) =>
  render(Page, { props: { data: { ...layoutData, teams: [team()], users: [], ...over } as any, form } });

const two = team({ id: 't2', name: 'Team Two', memberCount: 1, projectCount: 1 });
const alice = user({ teams: [{ id: 't2', name: 'Team Two', role: 'team_admin' }] });
const project = (id: string, teamId: string | null, activeFlakyTests: number) =>
  ({ id, name: `Project ${id}`, teamId, stats: { totalRuns: 3, totalTests: 9, activeFlakyTests, lastRunAt: null } });

beforeEach(() => {
  appPage.url = new URL('http://localhost/admin/teams');
});

describe('admin teams page', () => {
  it('shows the empty state when there are no teams', async () => {
    show({ teams: [] });
    await expect.element(page.getByText('No teams yet')).toBeInTheDocument();
  });

  it('lists the teams with their counts, and opens the first one', async () => {
    show({ teams: [team(), two] });
    await expect.element(page.getByRole('link', { name: /Team One/ })).toMatchTextContent('3 members, 7 projects');
    await expect.element(page.getByRole('link', { name: /Team Two/ })).toHaveAttribute('href', '/admin/teams?team=t2');
    await expect.element(page.getByRole('heading', { name: 'Team One' })).toBeVisible();
  });

  it('shows the members and the projects of the team in the address', async () => {
    appPage.url = new URL('http://localhost/admin/teams?team=t2');
    show({ teams: [team(), two], users: [alice], adminProjects: [project('a', 't2', 5), project('b', 't1', 0), project('c', null, 0)] });
    await expect.element(page.getByRole('list', { name: 'Members' })).toMatchTextContent(/Alice.*alice@x.test/);
    await expect.element(page.getByLabelText('Role of Alice')).toHaveValue('team_admin');
    const projects = page.getByRole('region', { name: 'Projects' });
    expect(projects.getByRole('listitem').elements()).toHaveLength(1);
    await expect.element(projects.getByRole('link')).toMatchTextContent(/Project a.*5 problem tests/);
    await expect.element(page.getByText('Its project becomes unassigned. It is not deleted.')).toBeVisible();
  });

  // The server adds by id: the typed text must give the id of the right person.
  it('sends the id of the person whose email was typed', async () => {
    show({ users: [user(), user({ id: 'u2', email: 'bob@x.test', displayName: 'Bob' })] });
    const id = () => document.querySelector<HTMLInputElement>('form[action="?/addMember"] input[name=userId]')?.value;
    await page.getByLabelText('Add someone by name or email').fill('bob@x.test');
    expect(id()).toBe('u2');
    await page.getByLabelText('Add someone by name or email').fill('bo');
    expect(id()).toBe('');
  });

  it('distinguishes "no users at all" from "everyone is already a member"', async () => {
    const { rerender } = await show();
    await expect.element(page.getByText('No users exist yet.')).toBeVisible();
    const everyone = [user({ teams: [{ id: 't1', name: 'Team One', role: 'member' }] })];
    await rerender({ data: { ...layoutData, teams: [team()], users: everyone } });
    await expect.element(page.getByText('Every user is already in this team.')).toBeVisible();
  });

  it('keeps the delete button disabled until the exact team name is typed', async () => {
    show();
    await page.getByRole('button', { name: 'Delete team' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete Team One?' });
    await expect.element(dialog.getByRole('button', { name: 'Delete team' })).toBeDisabled();
    await dialog.getByLabelText('Type Team One to confirm').fill('Team One');
    await expect.element(dialog.getByRole('button', { name: 'Delete team' })).toBeEnabled();
  });

  it('says how many projects lost their team after a deletion', async () => {
    show({}, { success: true, orphanedProjects: 4 });
    await expect.element(page.getByRole('status')).toMatchTextContent('Team deleted. 4 projects are now unassigned.');
  });

  it('shows an error on the page, or in the creation dialog when it is open', async () => {
    const form = { error: 'A team with this name already exists' };
    show({}, form);
    await expect.element(page.getByRole('alert')).toMatchTextContent(form.error);
    appPage.url = new URL('http://localhost/admin/teams?new');
    show({}, form);
    await expect.element(page.getByRole('dialog', { name: 'New team' }).getByRole('alert')).toMatchTextContent(form.error);
  });
});
