import { test, expect } from './fixtures';
import { readSeed } from './seed';

// The seed fixture (apps/api/fixtures/real-report.json) records this exact spec
// with Playwright's own "flaky" status on every one of the 3 ingests, so it is
// unstable whatever happens to the other tests.
const UNSTABLE = 'should retry after transient failure';

test.describe('tests pages (/tests)', () => {
  test('lists, filters and searches the tests, then opens one', async ({ page }) => {
    const { projectId } = readSeed();
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));

    await page.goto(`/tests?project=${projectId}`);
    const row = page.getByRole('listitem').filter({ hasText: UNSTABLE });
    await expect(row.getByText('Unstable', { exact: true })).toBeVisible();

    // A filter and a search both end up in the address, so a list can be shared.
    await page.getByRole('link', { name: /^Unstable \d+$/ }).click();
    await expect(page).toHaveURL(/state=flaky/);
    await expect(row).toBeVisible();
    await page.getByRole('searchbox', { name: 'Name or file' }).fill('transient');
    await expect(page).toHaveURL(/q=transient/);
    await expect(page).toHaveURL(/state=flaky/);
    await expect(page.getByRole('region', { name: 'Tests', exact: true }).getByRole('listitem')).toHaveCount(1);

    await row.getByRole('link').click();
    await expect(page.getByRole('heading', { level: 1, name: new RegExp(UNSTABLE) })).toBeVisible();
    await expect(page.getByText(/Mixed results on \d+ of \d+ commit/)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Run history' }).getByRole('listitem')).toHaveCount(3);

    expect(pageErrors, pageErrors.map((e) => e.message).join('; ')).toHaveLength(0);
  });

  test('the old addresses still lead there', async ({ page }) => {
    const { projectId } = readSeed();
    await page.goto(`/flaky?status=ignored&project=${projectId}`);
    await expect(page).toHaveURL(`/tests?project=${projectId}&state=muted`);
    await page.goto(`/analysis?q=transient&project=${projectId}`);
    await expect(page).toHaveURL(`/tests?project=${projectId}&q=transient`);
  });
});
