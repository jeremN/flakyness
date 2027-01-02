import { test, expect } from './fixtures';
import { readSeed } from './seed';

test('audits: from the list to what got worse', async ({ page }) => {
  const { projectId } = readSeed();
  await page.goto(`/audits?project=${projectId}`);

  // Global setup sends two audits; the second one has worse pages.
  const audits = page.getByRole('region', { name: 'All audits' });
  await expect(audits.getByRole('listitem')).toHaveCount(2);
  await audits.getByRole('link').first().click();

  await expect(page.getByRole('heading', { level: 1, name: /got worse/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'What got worse' }).getByText('Images must have alternative text')).toBeVisible();
});
