import { test, expect } from './fixtures';
import { readSeed } from './seed';

test.describe('overview page (/)', () => {
  test('renders the health of the seeded project, including via SSR', async ({ request, page, workerForwardedFor }) => {
    const { projectId, projectName } = readSeed();

    // SSR check: the seeded health must be present in the raw HTML response —
    // before any browser JS runs. A component that only renders correctly
    // after client-side hydration would pass a `page.goto()` assertion but
    // fail this one (this is the class of bug plan 008 found).
    //
    // Unlike `page`/`context` (see ./fixtures.ts), the standalone `request`
    // fixture is its own independent APIRequestContext, not derived from the
    // browser context — fixtures.ts's context.setExtraHTTPHeaders() override
    // does not reach it. The dashboard runs with ADDRESS_HEADER=x-forwarded-for
    // (playwright.config.ts), so a request with no such header 500s instead
    // of the 200 this test expects — pass it explicitly on this one call.
    const ssrResponse = await request.get(`/?project=${projectId}`, {
      headers: { 'x-forwarded-for': workerForwardedFor },
    });
    expect(ssrResponse.status()).toBe(200);
    const html = await ssrResponse.text();
    expect(html).toContain(projectName);
    expect(html).toContain('Needs attention');

    await page.goto(`/?project=${projectId}`);
    await expect(page.getByText('Health on main')).toBeVisible();

    // The seed ingests the same report 3 times. This test passed on retry every
    // time, so it can only be here as an unstable one.
    const attention = page.getByRole('region', { name: 'Needs attention' });
    const flaky = attention.getByRole('listitem').filter({ hasText: 'should retry after transient failure' });
    await expect(flaky).toBeVisible();
    await expect(flaky.getByText('Unstable')).toBeVisible();

    // Exactly 3 runs were seeded for this project, and this project is
    // freshly created per test run — no other spec or run can add to it.
    await expect(page.getByRole('region', { name: 'Latest runs' }).getByRole('listitem')).toHaveCount(3);
  });
});
