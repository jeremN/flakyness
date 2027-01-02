// What follows an upload once its results are stored: detect flaky tests,
// quarantine, notify, and delete old runs. The upload does not wait for it,
// unless it asked to (`?wait=true`).
import { logger } from '../middleware/logger';
import type { Project } from '../db';
import { resolveProjectConfig, updateFlakyTests } from './flakiness';
import { deliverNotification, type NotificationEvent } from './notifications';
import { reconcileQuarantine, type QuarantineTransition } from './quarantine';
import { autoPrune, isAutoPruneEnabled } from './retention';

/**
 * Run `work` once at a time per key. A call made while it runs waits for the
 * next turn, and all the calls that wait share that turn, with the latest
 * input: one turn after the last upload is enough to see them all.
 */
export function oneAtATime<Input, Output>(work: (input: Input) => Promise<Output>) {
  interface Turn {
    input: Input;
    result: Promise<Output>;
  }
  const states = new Map<string, { running: Promise<unknown>; waiting: Turn | null }>();

  function start(key: string, input: Input): Promise<Output> {
    const running = work(input);
    const state = { running: running.then(() => {}, () => {}), waiting: null };
    states.set(key, state);
    state.running.then(() => {
      if (!state.waiting) states.delete(key);
    });
    return running;
  }

  return function run(key: string, input: Input): Promise<Output> {
    const state = states.get(key);
    if (!state) return start(key, input);
    if (state.waiting) {
      state.waiting.input = input;
      return state.waiting.result;
    }
    const turn = { input } as Turn;
    turn.result = state.running.then(() => start(key, turn.input));
    state.waiting = turn;
    return turn.result;
  };
}

interface Upload {
  project: Project;
  run: { branch: string; commitSha: string };
}

export interface Reconciled {
  newlyFlaky: string[];
  newlyResolved: string[];
}

const errorFields = (err: unknown) => ({
  name: err instanceof Error ? err.name : 'Error',
  message: err instanceof Error ? err.message : 'Unknown error',
});

async function notify(project: Project, event: NotificationEvent, failure: string): Promise<void> {
  if (!project.webhookUrl) return;
  const delivered = await deliverNotification({
    url: project.webhookUrl,
    storedKind: project.webhookKind,
    baseUrl: process.env.DASHBOARD_BASE_URL ?? null,
    event,
  });
  if (!delivered) logger.error(failure, { projectId: project.id, projectName: project.name });
}

async function notifyAll(
  { project, run }: Upload,
  { newlyFlaky, newlyResolved }: Reconciled,
  transitions: QuarantineTransition[]
): Promise<void> {
  const eventProject = { id: project.id, name: project.name };
  if (newlyFlaky.length > 0 || newlyResolved.length > 0) {
    await notify(
      project,
      { kind: 'flaky_transition', project: eventProject, newlyFlaky, newlyResolved, run },
      'Flaky transition webhook delivery failed'
    );
  }
  for (const { testName, event, flakeRate, expiresAt } of transitions) {
    await notify(
      project,
      { kind: 'quarantine', transition: event, project: eventProject, testName, flakeRate, expiresAt },
      'Quarantine webhook delivery failed'
    );
  }
}

/**
 * Detection, then quarantine, which works on the rows detection just wrote.
 * Webhooks and the prune start afterwards and hold nobody up: neither the
 * caller nor the next upload. Rejects only when detection fails.
 */
const reconcile = oneAtATime(async (upload: Upload): Promise<Reconciled> => {
  const { project } = upload;
  const prune = isAutoPruneEnabled();
  let detected: Reconciled | null = null;
  let transitions: QuarantineTransition[] = [];
  try {
    detected = await updateFlakyTests(project.id, resolveProjectConfig(project));
    transitions = await reconcileQuarantine(project.id, project);
  } catch (err) {
    logger.error(detected ? 'Quarantine reconcile failed' : 'Flakiness detection failed', {
      projectId: project.id,
      error: errorFields(err),
    });
    if (!detected) throw err;
  } finally {
    // After both, so that they read the full history, and even if one failed.
    if (prune) {
      autoPrune(project.id).catch((err) => {
        logger.error('Automatic prune failed', { projectId: project.id, error: errorFields(err) });
      });
    }
  }

  notifyAll(upload, detected, transitions).catch((err) => {
    logger.error('Notification failed', { projectId: project.id, error: errorFields(err) });
  });
  return { newlyFlaky: detected.newlyFlaky, newlyResolved: detected.newlyResolved };
});

/** Call it once the results of `upload` are committed. Failures are logged here. */
export function reconcileAfterUpload(upload: Upload): Promise<Reconciled> {
  return reconcile(upload.project.id, upload);
}
