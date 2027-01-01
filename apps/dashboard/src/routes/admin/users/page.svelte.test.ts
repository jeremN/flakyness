import { beforeEach, describe, it, expect, vi } from 'vitest';
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
const { appPage } = vi.hoisted(() => ({ appPage: { url: new URL('http://localhost/admin/users') } }));
vi.mock('$app/state', () => ({ page: appPage }));
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import type { AdminUser } from '../../../app.d';

// Layout half of PageData (root +layout.server.ts, Global Constraint 1):
// `data` for this route = { projects, selectedProject, apiError, user, teams,
// activeTeam } ∪ { users: AdminUser[] } from this page's own load.
const layoutData = {
  projects: [],
  selectedProject: { id: 'p1', name: 'Proj One', createdAt: '2026-01-01T00:00:00Z', teamId: null },
  apiError: null,
  user: { id: 'admin1', email: 'admin@x.test', displayName: 'Admin', isGlobalAdmin: true, mustChangePassword: false },
  teams: [],
  activeTeam: null,
  now: Date.parse('2027-01-01T12:00:00Z'),
};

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

const show = (users: AdminUser[], form: Record<string, unknown> | null = null) =>
  render(Page, { props: { data: { ...layoutData, users }, form } });
const openMenu = (name: string) => page.getByRole('button', { name: `Actions for ${name}` }).click();
const bob = user({ id: 'u2', email: 'bob@x.test', displayName: 'Bob' });

beforeEach(() => {
  appPage.url = new URL('http://localhost/admin/users');
});

describe('admin users page', () => {
  it('shows the empty state when there are no users', async () => {
    show([]);
    await expect.element(page.getByText('No users yet')).toBeInTheDocument();
  });

  it('shows the access, the teams and the last sign-in of each user', async () => {
    show([
      user({ teams: [{ id: 't1', name: 'Platform', role: 'team_admin' }], lastLoginAt: '2027-01-01T10:00:00Z' }),
      user({ id: 'u2', email: 'bob@x.test', displayName: null, isGlobalAdmin: true }),
    ]);
    await expect
      .element(page.getByRole('row', { name: /alice@x.test/ }))
      .toMatchTextContent(/Alice.*Team admin.*Platform.*2 h ago/);
    await expect.element(page.getByRole('row', { name: /bob@x.test/ })).toMatchTextContent(/Global admin.*None.*Never/);
  });

  it('shows an error on the page, or in the creation dialog when it is open', async () => {
    const form = { error: 'Cannot delete the last global admin' };
    show([user()], form);
    await expect.element(page.getByRole('alert')).toMatchTextContent(form.error);
    appPage.url = new URL('http://localhost/admin/users?new');
    show([user()], form);
    await expect.element(page.getByRole('dialog', { name: 'New user' }).getByRole('alert')).toMatchTextContent(form.error);
  });

  // The hidden field carries the state to reach, not the current one.
  it.each([[false, 'Make global admin', 'true'], [true, 'Remove global admin', 'false']])(
    'isGlobalAdmin=%s offers "%s"',
    async (isGlobalAdmin, label, value) => {
      show([user({ isGlobalAdmin })]);
      await openMenu('Alice');
      await expect.element(page.getByRole('button', { name: label })).toBeVisible();
      expect(document.querySelector<HTMLInputElement>('input[name=isGlobalAdmin]')?.value).toBe(value);
    }
  );
});

describe('admin users page: temporary password', () => {
  const warning = "It will not be shown again. All of this user's sessions have been revoked.";

  it('shows it once, with the warning of the API and the account it belongs to', async () => {
    show([user(), bob], { success: true, temporaryPassword: 'tmp_reset', warning, forUserId: 'u2' });
    await expect.element(page.getByRole('dialog', { name: 'Temporary password for bob@x.test' })).toBeVisible();
    await expect.element(page.getByTestId('token-reveal')).toMatchTextContent('tmp_reset');
    await expect.element(page.getByText(warning)).toBeVisible();
    await page.getByRole('button', { name: 'I saved it' }).click();
    await expect.element(page.getByTestId('token-reveal')).not.toBeInTheDocument();
  });

  it('names nobody when the user is not in the list', async () => {
    show([user()], { success: true, temporaryPassword: 'tmp_reset', warning, forUserId: 'gone' });
    await expect.element(page.getByRole('dialog', { name: 'Temporary password', exact: true })).toBeVisible();
  });

  it('is not there without a password in the result', async () => {
    show([user()], { success: true });
    await expect.element(page.getByTestId('token-reveal')).not.toBeInTheDocument();
  });
});

describe('admin users page: confirmations', () => {
  it('says that a reset signs the user out, before it happens', async () => {
    show([user(), bob]);
    await openMenu('Bob');
    await page.getByRole('button', { name: 'Reset password' }).click();
    const dialog = page.getByRole('dialog', { name: 'Reset the password of Bob?' });
    await expect.element(dialog).toMatchTextContent('Signs bob@x.test out everywhere and sets a new temporary password.');
    expect(document.querySelector<HTMLInputElement>('dialog input[name=userId]')?.value).toBe('u2');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it('asks for the email before a deletion, again each time', async () => {
    show([user()]);
    const dialog = page.getByRole('dialog', { name: 'Delete Alice?' });
    const confirm = dialog.getByRole('button', { name: 'Delete user' });
    for (let time = 0; time < 2; time++) {
      await openMenu('Alice');
      await page.getByRole('button', { name: 'Delete user' }).click();
      await expect.element(confirm).toBeDisabled();
      await dialog.getByLabelText('Type alice@x.test to confirm').fill('alice@x.test');
      await expect.element(confirm).toBeEnabled();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
    }
  });
});

// Backlog #37: your own row offers no demotion, no deletion and no reset.
describe('admin users page: your own row', () => {
  const me = user({ id: 'admin1', email: 'admin@x.test', displayName: 'Admin', isGlobalAdmin: true });

  it('only offers to change your password', async () => {
    show([me, { ...bob, isGlobalAdmin: true }]);
    await expect.element(page.getByText('Admin (you)')).toBeVisible();
    await openMenu('Admin');
    await expect.element(page.getByRole('link', { name: 'Change password' })).toHaveAttribute('href', '/change-password');
    expect(page.getByRole('button', { name: /global admin|Delete user|Reset password/ }).elements()).toHaveLength(0);
    await openMenu('Bob');
    await expect.element(page.getByRole('button', { name: 'Remove global admin' })).toBeVisible();
    expect(page.getByRole('button', { name: /global admin|Delete user|Reset password/ }).elements()).toHaveLength(3);
  });
});
