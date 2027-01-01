import { beforeEach, describe, it, expect, vi } from 'vitest';
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
const { appPage } = vi.hoisted(() => ({ appPage: { url: new URL('http://localhost/admin/p1/rules') } }));
vi.mock('$app/state', () => ({ page: appPage }));
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Page from './+page.svelte';

const project = { id: 'p1', name: 'Proj', stats: { totalRuns: 0, activeFlakyTests: 0 } } as any;

// Layout half of PageData (root +layout.server.ts, Global Constraint 1):
// `data` for this route = { projects, selectedProject, apiError } ∪ { project, rules }.
const layout = {
  projects: [],
  selectedProject: { id: 'p1', name: 'Proj', createdAt: '2026-01-01T00:00:00Z', teamId: null },
  apiError: null,
  // user/teams/activeTeam: added by plan 059 Task 6's +layout.server.ts — not
  // read by this page, present only so the fixture type-checks.
  user: null,
  teams: [],
  activeTeam: null,
  fallback: { enabled: true, percent: 30, days: 7 },
};

function rule(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'r1', projectId: 'p1', position: 0, name: null, enabled: true,
    selectorBranch: 'main', selectorFile: null, selectorTag: null,
    action: 'quarantine', conditionType: 'flake_rate', flakeThreshold: 0.3,
    minRuns: 5, windowDays: 14, consecutiveFailures: null, ttlDays: null,
    createdAt: 'x', updatedAt: 'x', ...overrides,
  };
}

const exempt = (over: Record<string, unknown> = {}) =>
  rule({ id: 'r2', action: 'exempt', conditionType: null, flakeThreshold: null, minRuns: null, windowDays: null, selectorBranch: null, ...over });
const show = (rules: unknown[], over: Record<string, unknown> = {}) =>
  render(Page, { props: { data: { ...layout, project, rules, ...over } as any, form: null } });
const open = (id: string) => (appPage.url = new URL(`http://localhost/admin/p1/rules?rule=${id}`));

beforeEach(() => {
  appPage.url = new URL('http://localhost/admin/p1/rules');
});

describe('admin rules page', () => {
  it('lists the rules in order, in plain words', async () => {
    show([rule(), exempt({ name: 'Releases', selectorFile: 'release/*' })]);
    const items = page.getByRole('region', { name: 'Rules' }).getByRole('listitem');
    await expect.element(items.nth(0)).toMatchTextContent(/Tests on branch main, from 30% of problem runs over 5 runs in 14 days.*Mute for 7 days/);
    await expect.element(items.nth(1)).toMatchTextContent(/Releases.*Tests in release\/\*.*Never mute/);
    await expect.element(page.getByText('When no rule matches, a test is muted from 30% of problem runs.')).toBeVisible();
  });

  it('says that the rules do nothing while automatic mute is off', async () => {
    show([rule()], { fallback: { enabled: false, percent: 20, days: 7 } });
    await expect.element(page.getByText('Automatic mute is off, so these rules are not used.')).toBeVisible();
  });

  it('shows the empty state when there are no rules', async () => {
    show([]);
    await expect.element(page.getByText(/No rules yet/)).toBeInTheDocument();
  });

  it('edits a rule in percent, and asks what its condition needs', async () => {
    open('r1');
    show([rule()]);
    await expect.element(page.getByRole('region', { name: 'Edit rule 1' })).toBeVisible();
    await expect.element(page.getByLabelText('From', { exact: true })).toHaveValue('30');
    await page.getByLabelText('When').selectOptions('consecutive');
    await expect.element(page.getByLabelText('Failures')).toBeVisible();
    await expect.element(page.getByLabelText('From', { exact: true })).not.toBeInTheDocument();
  });

  it('asks for no condition when a rule never mutes', async () => {
    open('r2');
    show([exempt()]);
    await expect.element(page.getByLabelText('Then')).toHaveValue('exempt');
    await expect.element(page.getByLabelText('When')).not.toBeInTheDocument();
    await expect.element(page.getByLabelText('Mute for')).not.toBeInTheDocument();
  });

  // The editor has no switch of its own: without this field, a save would turn
  // the rule off, and a rule that is off must stay off.
  it.each([[true, 1], [false, 0]])('an edit keeps a rule enabled=%s', async (enabled, fields) => {
    open('r1');
    show([rule({ enabled })]);
    await expect.element(page.getByRole('region', { name: 'Edit rule 1' })).toBeVisible();
    expect(document.querySelectorAll('form[action="?/update"] input[name=enabled]')).toHaveLength(fields);
  });

  it('cannot move the first rule up', async () => {
    show([rule(), exempt()]);
    await page.getByRole('button', { name: /^More actions/ }).first().click();
    await expect.element(page.getByRole('button', { name: 'Move up' })).toBeDisabled();
    await expect.element(page.getByRole('button', { name: 'Move down' })).toBeEnabled();
  });
});
