import { test, expect } from './fixtures';
import { readSeed } from './seed';

test.describe('runs page (/runs)', () => {
  test('lists the three ingested runs under today, and filters them', async ({ page }) => {
    const { projectId } = readSeed();
    await page.goto(`/runs?project=${projectId}`);

    // The seed project is created fresh by global setup and ingested into
    // exactly 3 times, no more, no less.
    const runs = page.getByRole('region', { name: 'Runs', exact: true });
    await expect(runs.getByRole('listitem')).toHaveCount(3);
    for (const commit of ['e2e1000', 'e2e2000', 'e2e3000']) {
      await expect(runs.getByRole('link', { name: new RegExp(commit) })).toBeVisible();
    }

    // Each of them has a failed test.
    await runs.getByRole('link', { name: 'Passed 0' }).click();
    await expect(runs.getByRole('listitem')).toHaveCount(0);
    await expect(page).toHaveURL(/status=passed/);
  });
});
