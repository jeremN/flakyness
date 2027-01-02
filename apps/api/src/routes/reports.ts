import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { validationHook } from '../middleware/validation';
import { dispatchReport } from '../parsers/registry';
import { projectAuth } from '../middleware/auth';
import { reportPreAuthRateLimit, reportRateLimit } from '../middleware/rate-limit';
import { passwordChangeGate } from '../middleware/password-change';
import { db, testRuns, testResults, Project } from '../db';
import { reconcileAfterUpload, type Reconciled } from '../services/post-ingest';
import { reportsIngestedTotal, reportParseFailuresTotal } from '../metrics';

const BATCH_SIZE = 1000;

// Bound for the `?wait=true` reconcile below, which can wait behind the one of
// another upload. Past this many ms, the response's `reconcile` field reports a
// timeout error instead of blocking. The reconcile itself keeps running in the
// background.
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
 * other consumer already attached to it keeps observing its eventual outcome regardless of which side wins here.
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

    const reconciled = reconcileAfterUpload({
      project,
      run: { branch: testRun.branch, commitSha: testRun.commitSha },
    });
    // Already logged where it failed, and `wait` reports it below.
    reconciled.catch(() => {});

    // `reconcile` is present in the response ONLY when `?wait=true`.
    let reconcile: Reconciled | { error: string } | undefined;
    if (wait) {
      try {
        reconcile = await withTimeout(reconciled, RECONCILE_WAIT_TIMEOUT_MS);
      } catch (err) {
        // The ingest itself already committed successfully — a reconcile
        // failure or timeout under `wait=true` is reported in the body, it
        // never turns a successful upload into a 500.
        reconcile = { error: err instanceof Error ? err.message : 'Unknown error' };
      }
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
