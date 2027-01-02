import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { validationHook } from '../middleware/validation';
import { dispatchReport } from '../parsers/registry';
import { projectAuth } from '../middleware/auth';
import { reportPreAuthRateLimit, reportRateLimit } from '../middleware/rate-limit';
import { passwordChangeGate } from '../middleware/password-change';
import { db, testRuns, testResults, Project } from '../db';
import { updateFlakyTests, resolveProjectConfig } from '../services/flakiness';
import { reconcileQuarantine, type QuarantineTransition } from '../services/quarantine';
import { deliverNotification, type FlakyTransitionEvent, type QuarantineEvent } from '../services/notifications';
import { autoPrune, isAutoPruneEnabled } from '../services/retention';
import { logger } from '../middleware/logger';
import { reportsIngestedTotal, reportParseFailuresTotal } from '../metrics';

const BATCH_SIZE = 1000;

// Bound for the `?wait=true` reconcile below. `updateFlakyTests` is DB-bound
// and normally fast, but a pathologically slow DB must not hang the request
// forever — past this many ms, the response's `reconcile` field reports a
// timeout error instead of blocking. The reconcile itself keeps running in
// the background regardless of which side of the race wins (same fate as
// the default, un-awaited path).
const RECONCILE_WAIT_TIMEOUT_MS = 10_000;

const reports = new Hono<{
  Variables: {
    project: Project;
  };
}>();

// Query params schema
const reportQuerySchema = z.object({
  branch: z.string().min(1).max(255).default('main'),
  commit: z.string().min(1).max(40),
  pipeline: z.string().max(100).optional(),
});

/**
 * Race `promise` against a timeout without cancelling `promise` itself — any
 * other consumer already attached to it (the fire-and-forget webhook chain)
 * keeps observing its eventual outcome regardless of which side wins here.
 *
 * Exported (only) so `reports.test.ts` can unit-test the bounded-wait
 * semantics directly, without needing to fault-inject a real DB failure.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Reconcile timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

// Apply auth and rate limiting to all routes. The per-IP limiter runs first, so
// an anonymous flood is throttled before projectAuth's token lookup (backlog
// #26). reportRateLimit keys on the authenticated project, so it must follow
// projectAuth.
reports.use('*', reportPreAuthRateLimit);
reports.use('*', projectAuth());
reports.use('*', reportRateLimit);
reports.use('*', passwordChangeGate());

/**
 * POST /api/v1/reports
 *
 * Ingest a JUnit XML, Playwright JSON or CTRF report. The format is detected from
 * the body content (not Content-Type) and dispatched by shape to the first
 * recognized parser: JUnit XML if the body starts with '<', Playwright JSON
 * if it is an object with a top-level `suites` key, CTRF if its `reportFormat`
 * says so (see `looksLikeCtrf`). Any other body returns 400 "Unrecognized report format".
 *
 * Query params:
 *   - branch: Git branch name (default: "main")
 *   - commit: Git commit SHA (required)
 *   - pipeline: CI pipeline ID (optional)
 *   - wait: "true" to await flakiness reconciliation before responding (see below)
 *
 * Body: Playwright JSON, JUnit XML or CTRF report
 *
 * Returns: Created test run with summary. By default, flakiness
 * reconciliation runs in the background and the response is sent before it
 * completes — `flaky_tests` is NOT guaranteed consistent yet when the
 * response arrives. Pass `?wait=true` to await it instead: the response is
 * only sent after `flaky_tests` reflects this ingest, and the response body
 * gains a `reconcile: { newlyFlaky, newlyResolved }` field reporting what
 * changed (or `reconcile: { error }` if the reconcile failed/timed out —
 * the ingest itself still succeeds and still returns 201).
 */
reports.post(
  '/',
  zValidator('query', reportQuerySchema, validationHook),
  async (c) => {
    const project = c.get('project');
    const { branch, commit, pipeline } = c.req.valid('query');
    // Strict `=== 'true'` match, same idiom as the codebase's other boolean
    // query params — anything else (absent, "1", "yes") takes the default,
    // un-awaited path.
    const wait = c.req.query('wait') === 'true';

    // Read the body once as text, then dispatch by content shape — not
    // Content-Type, since CI uploaders can send an inaccurate header. The
    // parser registry recognizes JUnit XML, Playwright JSON and CTRF; a body no
    // parser recognizes is rejected as unrecognized.
    const bodyText = await c.req.text();
    const dispatched = dispatchReport(bodyText);
    if (!dispatched.ok) {
      reportParseFailuresTotal.inc();
      if (dispatched.kind === 'unrecognized') {
        return c.json({ error: 'Unrecognized report format' }, 400);
      }
      return c.json({ error: `Failed to parse ${dispatched.parser} report: ${dispatched.message}` }, 400);
    }
    const parsed = dispatched.report;

    // Insert test run and results in a single transaction for atomicity
    const testRun = await db.transaction(async (tx) => {
      const [run] = await tx
        .insert(testRuns)
        .values({
          projectId: project.id,
          branch,
          commitSha: commit,
          pipelineId: pipeline || null,
          startedAt: parsed.startedAt,
          finishedAt: parsed.finishedAt,
          totalTests: parsed.totalTests,
          passed: parsed.passed,
          failed: parsed.failed,
          skipped: parsed.skipped,
          flaky: parsed.flaky,
        })
        .returning();

      // Insert test results in chunks to avoid exceeding PostgreSQL parameter limit (~65535)
      if (parsed.results.length > 0) {
        const rows = parsed.results.map((result) => ({
          testRunId: run.id,
          testName: result.testName,
          testFile: result.testFile,
          status: result.status,
          durationMs: result.durationMs,
          retryCount: result.retryCount,
          errorMessage: result.errorMessage,
          tags: result.tags.length > 0 ? result.tags : null,
          annotations: result.annotations.length > 0 ? result.annotations : null,
          failureDetail: result.failureDetail,
        }));

        for (let i = 0; i < rows.length; i += BATCH_SIZE) {
          await tx.insert(testResults).values(rows.slice(i, i + BATCH_SIZE));
        }
      }

      return run;
    });

    reportsIngestedTotal.inc({ project: project.name });

    // Trigger flakiness detection exactly ONCE per ingest — this single
    // promise is the source of truth for both the fire-and-forget webhook
    // branch below and the optional `?wait=true` await further down. Do not
    // call updateFlakyTests a second time for the waited path: that would
    // double every ingest's DB work.
    const reconcilePromise = updateFlakyTests(project.id, resolveProjectConfig(project));

    // Auto-quarantine reconcile runs AFTER detection settles (release+promote
    // operate on the freshly-reconciled flaky_tests), in BOTH modes. Kept as
    // its own promise so wait=true can await the DB settle while webhook
    // delivery stays fire-and-forget.
    const quarantinePromise = reconcilePromise.then(
      () => reconcileQuarantine(project.id, project),
      // Detect failed → nothing to quarantine; the flaky .catch already logged it.
      (): QuarantineTransition[] => []
    );

    // Best-effort quarantine webhooks — fire-and-forget in both modes, exactly
    // like the flaky webhook above: a slow/failed receiver must never block
    // wait=true nor fail the ingest (already committed).
    quarantinePromise
      .then(async (transitions) => {
        if (!project.webhookUrl || transitions.length === 0) return;
        const baseUrl = process.env.DASHBOARD_BASE_URL ?? null;
        for (const t of transitions) {
          const event: QuarantineEvent = {
            kind: 'quarantine',
            transition: t.event,
            project: { id: project.id, name: project.name },
            testName: t.testName,
            flakeRate: t.flakeRate,
            expiresAt: t.expiresAt,
          };
          const delivered = await deliverNotification({
            url: project.webhookUrl,
            storedKind: project.webhookKind,
            baseUrl,
            event,
          });
          if (!delivered) {
            logger.error('Quarantine webhook delivery failed', {
              projectId: project.id,
              projectName: project.name,
              testName: t.testName,
            });
          }
        }
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'Unknown error';
        logger.error('Quarantine reconcile failed', {
          projectId: project.id,
          error: { name: err instanceof Error ? err.name : 'Error', message },
        });
      });

    // Opt-in retention (AUTO_PRUNE). After both reconciles, so they read the
    // full history, and never awaited: not even `?wait=true` waits for a
    // delete. A failure is logged and the next ingest tries again.
    if (isAutoPruneEnabled()) {
      const prune = () => autoPrune(project.id);
      quarantinePromise.then(prune, prune).catch((err) => {
        logger.error('Automatic prune failed', {
          projectId: project.id,
          error: {
            name: err instanceof Error ? err.name : 'Error',
            message: err instanceof Error ? err.message : 'Unknown error',
          },
        });
      });
    }

    // Deliver a best-effort webhook notification off the same result, in
    // BOTH modes, always fire-and-forget: awaiting a network POST here (which
    // can hang on a slow/unreachable receiver) would turn `?wait=true` into
    // an unbounded-latency request. `wait=true` only waits for the reconcile
    // itself (below), never for webhook delivery.
    reconcilePromise
      .then(async ({ newlyFlaky, newlyResolved }) => {
        if (!project.webhookUrl || (newlyFlaky.length === 0 && newlyResolved.length === 0)) {
          return;
        }
        const event: FlakyTransitionEvent = {
          kind: 'flaky_transition',
          project: { id: project.id, name: project.name },
          newlyFlaky,
          newlyResolved,
          run: { branch: testRun.branch, commitSha: testRun.commitSha },
        };
        const delivered = await deliverNotification({
          url: project.webhookUrl,
          storedKind: project.webhookKind,
          baseUrl: process.env.DASHBOARD_BASE_URL ?? null,
          event,
        });
        if (!delivered) {
          logger.error('Flaky transition webhook delivery failed', {
            projectId: project.id,
            projectName: project.name,
          });
        }
      })
      .catch((err) => {
        const errorMessage = err instanceof Error ? err.message : 'Unknown error';
        logger.error('Flakiness detection failed', {
          projectId: project.id,
          error: {
            name: err instanceof Error ? err.name : 'Error',
            message: errorMessage,
          },
        });
      });

    // `reconcile` is present in the response ONLY when `?wait=true` — the
    // default (fire-and-forget) response shape below is otherwise unchanged.
    let reconcile: { newlyFlaky: string[]; newlyResolved: string[] } | { error: string } | undefined;
    if (wait) {
      try {
        const { newlyFlaky, newlyResolved } = await withTimeout(
          reconcilePromise,
          RECONCILE_WAIT_TIMEOUT_MS
        );
        reconcile = { newlyFlaky, newlyResolved };
      } catch (err) {
        // The ingest itself already committed successfully — a reconcile
        // failure or timeout under `wait=true` is reported in the body, it
        // never turns a successful upload into a 500.
        const message = err instanceof Error ? err.message : 'Unknown error';
        reconcile = { error: message };
      }

      // Await the quarantine DB reconcile too, so an immediate GET
      // /projects/:id/quarantine reflects promotion/release with no poll —
      // honoring the same wait=true consistency contract as flaky detection.
      //
      // Bound the quarantine DB settle by the same timeout as detection — a
      // slow reconcile must not hang wait=true past RECONCILE_WAIT_TIMEOUT_MS.
      // The background quarantinePromise keeps running (its fire-and-forget
      // .catch remains its durable consumer); we only stop AWAITING it here.
      await withTimeout(quarantinePromise, RECONCILE_WAIT_TIMEOUT_MS).catch(() => {});
    }

    return c.json({
      success: true,
      testRun: {
        id: testRun.id,
        projectId: project.id,
        project: project.name,
        branch,
        commit,
        pipeline,
        summary: {
          total: parsed.totalTests,
          passed: parsed.passed,
          failed: parsed.failed,
          flaky: parsed.flaky,
          skipped: parsed.skipped,
        },
      },
      ...(reconcile !== undefined ? { reconcile } : {}),
    }, 201);
  }
);

export default reports;
