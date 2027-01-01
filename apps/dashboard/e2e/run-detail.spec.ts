import type { APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { readSeed } from './seed';

const API_URL = process.env.PUBLIC_API_URL ?? 'http://127.0.0.1:8080';

// This is the only place a spec in this suite talks to the API directly
// rather than through the dashboard, so it is the only one that must carry
// its own read credential. Empty on the default deployment (readAuth returns
// early when READ_TOKEN is unset); required on a hardened one, where the API
// 401s an anonymous read and this request would fail for a reason that has
// nothing to do with what the tests below assert. See global-setup.ts's poll
// for the same treatment.
const readHeaders: Record<string, string> = process.env.READ_TOKEN
  ? { Authorization: `Bearer ${process.env.READ_TOKEN}` }
  : {};

test.describe('run detail page (/runs/[runId])', () => {
  const latestRun = async (request: APIRequestContext, projectId: string): Promise<string> => {
    const res = await request.get(`${API_URL}/api/v1/projects/${projectId}/runs?limit=1`, { headers: readHeaders });
    expect(res.ok()).toBe(true);
    const { runs } = await res.json();
    expect(runs.length).toBeGreaterThan(0);
    return runs[0].id;
  };

  test('shows the problems of the run, with their errors', async ({ page, request }) => {
    const { projectId } = readSeed();
    await page.goto(`/runs/${await latestRun(request, projectId)}?project=${projectId}`);

    // apps/api/fixtures/real-report.json (ingested 3x by global setup) always
    // produces a 'failed' result ("should handle flaky network response",
    // both attempts fail) and a 'flaky' one ("should retry after transient
    // failure", fails then passes on retry).
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/failed, \d+ passed on retry/);
    const results = page.getByRole('region', { name: 'Results' });
    const failed = results.getByRole('listitem').filter({ hasText: 'should handle flaky network response' }).first();
    const retried = results.getByRole('listitem').filter({ hasText: 'should retry after transient failure' }).first();
    await expect(failed).toBeVisible();

    // The same report came twice before: nothing about this failure is new.
    await expect(failed).toContainText('Failed 3 runs in a row on');

    // A passed result is not a problem.
    await expect(results.getByText('should login with valid credentials')).toHaveCount(0);

    // The first problem is open. The others open on demand, without JavaScript too.
    await expect(failed.getByText('real message')).toBeVisible();
    await retried.getByText('should retry after transient failure').click();
    await retried.getByRole('button', { name: 'Show stack trace' }).click();
    await expect(retried.getByText(/at auth\.spec\.ts:20:5/)).toBeVisible();
  });

  test('a row of the list leads to its run', async ({ page }) => {
    const { projectId } = readSeed();
    await page.goto(`/runs?project=${projectId}`);

    // Commit prefixes are fixed by global-setup.ts's seed shas.
    await page.getByRole('link', { name: /e2e1000/ }).click();

    await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}\?project=/);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('e2e1000');
  });

  test('the filter shows every result, and back to the problems', async ({ page, request }) => {
    const { projectId } = readSeed();
    await page.goto(`/runs/${await latestRun(request, projectId)}?project=${projectId}`);
    const results = page.getByRole('region', { name: 'Results' });
    const passed = results.getByText('should login with valid credentials').first();

    await results.getByRole('link', { name: /^All/ }).click();
    await expect(page).toHaveURL(/status=all/);
    await expect(passed).toBeVisible();

    await results.getByRole('link', { name: /^Problems/ }).click();
    await expect(passed).not.toBeVisible();
  });
});
