import { test, expect } from './fixtures';

test.describe('mute rules console', () => {
  test('adds, reorders, edits, turns off and deletes rules', async ({ page }) => {
    const name = `e2e-rules-${Date.now()}`;

    await page.goto('/admin/new');
    await page.getByLabel('Name').fill(name);
    await page.getByRole('button', { name: 'Create project' }).click();
    await page.getByRole('button', { name: 'I saved it' }).click();
    await page.getByRole('link', { name }).click();
    await page.getByRole('link', { name: 'Mute rules 0' }).click();
    await expect(page.getByText(/No rules yet/)).toBeVisible();

    // Scoped to the list: the sidebar has list items of its own.
    const rules = page.getByRole('region', { name: 'Rules' }).getByRole('listitem');
    const editor = page.getByRole('region', { name: /^(New rule|Edit rule)/ });
    const menu = (text: string) => rules.filter({ hasText: text }).getByRole('button', { name: /^More actions/ });

    await page.getByRole('link', { name: 'Add a rule' }).click();
    await editor.getByLabel('Branch').fill('main');
    await editor.getByLabel('From').fill('30');
    await editor.getByRole('button', { name: 'Add rule' }).click();
    await expect(rules).toHaveText([/Tests on branch main, from 30% of problem runs/]);
    await expect(editor).toBeHidden();

    await page.getByRole('link', { name: 'Add a rule' }).click();
    await editor.getByLabel('Then').selectOption('exempt');
    await editor.getByLabel('File').fill('release/*');
    await editor.getByRole('button', { name: 'Add rule' }).click();
    await expect(rules).toHaveText([/branch main/, /release\/\*.*Never mute/]);

    // Move with the menu, then back with the mouse.
    await menu('release/*').click();
    await page.getByRole('button', { name: 'Move up' }).click();
    await expect(rules).toHaveText([/release\/\*/, /branch main/]);
    await rules.nth(0).locator('[draggable=true]').dragTo(rules.nth(1));
    await expect(rules).toHaveText([/branch main/, /release\/\*/]);

    // Turned off, then edited: the edit keeps it off.
    const toggle = rules.nth(0).getByRole('switch');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await rules.nth(0).getByRole('link', { name: /branch main/ }).click();
    await editor.getByLabel('From').fill('50');
    await editor.getByRole('button', { name: 'Save rule' }).click();
    await expect(rules.nth(0)).toContainText('from 50% of problem runs');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    await menu('release/*').click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete rule' }).click();
    await expect(rules).toHaveCount(1);
  });
});
