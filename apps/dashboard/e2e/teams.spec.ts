import { test, expect } from './fixtures';

test('creates a team, adds someone, changes their role, renames and deletes it', async ({ page }) => {
  const name = `e2e-team-${Date.now()}`;

  await page.goto('/admin/teams?new');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create team' }).click();
  await expect(page).toHaveURL(/\?team=/);
  await expect(page.getByRole('heading', { name })).toBeVisible();

  const person = page.getByLabel('Add someone by name or email');
  await person.fill('nobody@example.test');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('No user has this name or email');

  // The account that runs the suite is a user like the others.
  const email = await page.locator('#available-users option').first().getAttribute('value');
  await person.fill(email!);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const role = page.getByRole('combobox', { name: /^Role of/ });
  await expect(role).toHaveValue('member');
  await expect(person).toHaveValue('');
  // Reloading at once would cancel the request that saves the role.
  const saved = page.waitForResponse((response) => response.url().includes('/setRole'));
  await role.selectOption('team_admin');
  await saved;
  await page.reload();
  await expect(role).toHaveValue('team_admin');

  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill(`${name}-2`);
  await page.getByRole('dialog').getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByRole('heading', { name: `${name}-2` })).toBeVisible();

  await page.getByRole('button', { name: 'Delete team' }).click();
  await page.getByRole('dialog').getByLabel(/to confirm$/).fill(`${name}-2`);
  await page.getByRole('dialog').getByRole('button', { name: 'Delete team' }).click();
  await expect(page.getByText('Team deleted. 0 projects are now unassigned.')).toBeVisible();
  await expect(page.getByRole('link', { name: `${name}-2` })).toHaveCount(0);
});
