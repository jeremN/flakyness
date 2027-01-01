import { test, expect } from './fixtures';

test.describe('admin console (/admin)', () => {
  test('creates a project, reveals its token once, then deletes it', async ({ page }) => {
    const name = `e2e-admin-${Date.now()}`;

    // Create
    await page.goto('/admin/new');
    await page.getByLabel('Name').fill(name);
    await page.getByRole('button', { name: 'Create project' }).click();

    // Token is revealed exactly once
    const tokenPanel = page.getByTestId('token-reveal');
    await expect(tokenPanel).toBeVisible();
    const tokenText = await tokenPanel.locator('code').textContent();
    expect(tokenText?.trim().length ?? 0).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'I saved it' }).click();
    await expect(page).toHaveURL(/\/admin$/);

    // Reload the create page — the token is gone (never re-fetchable)
    await page.goto('/admin/new');
    await expect(page.getByTestId('token-reveal')).not.toBeVisible();

    // The new project appears in the list
    await page.goto('/admin');
    const row = page.getByRole('row', { name: new RegExp(name) });
    await expect(row).toBeVisible();

    // Open detail, delete with typed confirmation
    await row.getByRole('link', { name }).click();
    await expect(page).toHaveURL(/\/admin\/[0-9a-f-]+$/);

    // The button of the top bar saves the form of the page, percentages included
    await page.getByLabel('Flaky from').fill('7.5');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Settings saved')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Flaky from')).toHaveValue('7.5');

    // A new token replaces the first one, after a confirmation
    await page.getByRole('button', { name: 'Create a new token' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Create a new token' }).click();
    await expect(tokenPanel.locator('code')).not.toHaveText(tokenText ?? '');
    await page.getByRole('button', { name: 'I saved it' }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole('button', { name: 'Delete project' }).click();
    const deleteBtn = dialog.getByRole('button', { name: 'Delete project' });
    await expect(deleteBtn).toBeDisabled();
    await dialog.getByLabel(/to confirm$/).fill(name);
    await expect(deleteBtn).toBeEnabled();
    await deleteBtn.click();

    // Redirected to the list; the project is gone
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole('row', { name: new RegExp(name) })).not.toBeVisible();
  });
});
