import { describe, expect, it } from 'vitest';
import type { AdminProject } from '../app.d';
import { lastRun, notificationChannel, problemTests } from './admin-projects';

const now = Date.parse('2027-01-01T12:00:00Z');
const withStats = (stats: Partial<AdminProject['stats']>) =>
  ({ stats: { totalRuns: 3, totalTests: 9, activeFlakyTests: 0, lastRunAt: null, ...stats } }) as AdminProject;

describe('what the lists say about a project', () => {
  it('gives the age of the last run, or says that none came', () => {
    expect(lastRun(withStats({ lastRunAt: '2027-01-01T11:48:00Z' }), now)).toBe('Last run 12 min ago');
    expect(lastRun(withStats({}), now)).toBe('Waiting for the first report');
  });

  it('does not call a project without a run healthy', () => {
    expect(problemTests(withStats({ totalRuns: 0 }))).toEqual({ label: 'Unknown', some: false });
    expect(problemTests(withStats({}))).toEqual({ label: 'None', some: false });
    expect(problemTests(withStats({ activeFlakyTests: 1 }))).toEqual({ label: '1 test', some: true });
    expect(problemTests(withStats({ activeFlakyTests: 5 })).label).toBe('5 tests');
  });

  it.each([
    ['Off', null, null],
    ['Off', null, 'slack'],
    ['Slack', 'https://hooks.slack.com/services/x', null],
    ['Webhook', 'https://example.test/hooks.slack.com', null],
    ['Webhook', 'https://hooks.slack.com/services/x', 'generic'],
    ['Slack', 'https://proxy.test/x', 'slack'],
    ['Webhook', 'not an address', null],
  ] as const)('%s for %s (%s)', (label, webhookUrl, webhookKind) => {
    expect(notificationChannel({ webhookUrl, webhookKind })).toBe(label);
  });
});
