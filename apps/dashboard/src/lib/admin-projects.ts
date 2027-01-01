// What the administration lists say about a project.
import type { AdminProject } from '../app.d';
import { lastRunLabel } from './health';

export function lastRun(project: AdminProject, now: number): string {
  const { lastRunAt } = project.stats;
  return lastRunAt ? lastRunLabel(lastRunAt, now) : 'Waiting for the first report';
}

/** Tests above the project's threshold that nobody muted. Unknown before the first report. */
export function problemTests(project: AdminProject): { label: string; some: boolean } {
  const { totalRuns, activeFlakyTests } = project.stats;
  if (totalRuns === 0) return { label: 'Unknown', some: false };
  if (activeFlakyTests === 0) return { label: 'None', some: false };
  return { label: `${activeFlakyTests} ${activeFlakyTests === 1 ? 'test' : 'tests'}`, some: true };
}

/** Same rule as the API's `resolveWebhookKind`: the setting wins over the address. */
export function notificationChannel(project: Pick<AdminProject, 'webhookUrl' | 'webhookKind'>): string {
  const { webhookUrl, webhookKind } = project;
  if (!webhookUrl) return 'Off';
  const slack = webhookKind ? webhookKind === 'slack' : URL.parse(webhookUrl)?.hostname === 'hooks.slack.com';
  return slack ? 'Slack' : 'Webhook';
}
