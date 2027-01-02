import { expect, it, vi } from 'vitest';
vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn() }));
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import type { AuditDetail } from '../../../app.d';
import Page from './+page.svelte';

const url = 'https://x.test/cart';
const detail: AuditDetail = {
  run: {
    id: 'a2', branch: 'main', commitSha: null, pipelineId: null, createdAt: '2026-03-15T10:00:00Z',
    startedAt: '2026-03-15T09:58:00Z', finishedAt: '2026-03-15T10:00:00Z', pageCount: 2, failedPages: 1,
    scores: { a11y: 0.5, seo: 1, perf: null }, toolName: 'auditor', toolVersion: '1',
    pageErrors: [{ url: 'https://x.test/down', device: 'mobile', error: 'refused' }],
  },
  results: [
    { url, device: 'mobile', category: 'a11y', score: '0.5000', metrics: null,
      issues: [{ id: 'label', severity: 'critical', message: 'Needs a label', count: 3 }] },
    { url, device: 'mobile', category: 'seo', score: '1.0000', metrics: null, issues: [] },
  ],
  truncated: false, previousRunId: 'a1', previousScores: { a11y: 1, seo: 1, perf: null },
  regressions: [{ kind: 'score', url, device: 'mobile', category: 'a11y', previous: 1, current: 0.5 }],
};
const show = (auditDetail: AuditDetail | null, over = {}) =>
  render(Page, {
    props: {
      data: {
        projects: [], selectedProject: null, apiError: null, user: null, teams: [], activeTeam: null,
        projectId: 'p1', loadFailed: false, now: Date.parse('2026-03-15T10:12:00Z'), auditDetail, ...over,
      } as never,
    },
  });

it('leads with what got worse, and where', async () => {
  await show(detail);
  await expect.element(page.getByRole('heading', { name: '1 page got worse, 1 did not load' })).toBeInTheDocument();
  await expect.element(page.getByText('Audit of x.test on main, 12 min ago')).toBeInTheDocument();
  await expect.element(page.getByRole('link', { name: 'See the previous audit' })).toHaveAttribute('href', '/audits/a1?project=p1');
  const worse = page.getByRole('region', { name: 'What got worse' });
  await worse.getByText('Accessibility score dropped').click();
  await expect.element(worse.getByText('mobile, from 100 to 50')).toBeVisible();
  await expect.element(page.getByText('Did not load: refused')).toBeInTheDocument();
});

it('filters the issues by category', async () => {
  await show(detail);
  const issues = page.getByRole('region', { name: 'Issues' });
  await issues.getByText('Needs a label').click();
  await expect.element(issues.getByText('mobile, 3 elements')).toBeVisible();
  await issues.getByRole('button', { name: 'SEO 0' }).click();
  await expect.element(issues.getByText('No issue found.')).toBeInTheDocument();
  await expect.element(issues.getByText('Needs a label')).not.toBeInTheDocument();
});

it('offers a retry when the audit cannot be loaded', async () => {
  await show(null, { loadFailed: true });
  await expect.element(page.getByText("Couldn't load this audit.")).toBeInTheDocument();
});
