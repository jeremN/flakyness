// What the dashboard's Runs page and the page of one run show, besides the
// stored rows. Read-only, like `health.ts`.
import { and, desc, eq, gt, gte, inArray, isNotNull, lt, max, ne, sql } from 'drizzle-orm';
import { db, projects, testResults, testRuns } from '../db';
import { resolveProjectConfig } from './flakiness';
import { loadLastRunAt } from './health';
import { DEFAULT_BRANCH } from './verdict';

/** Most branches returned to choose from, the most recently active first. */
export const BRANCHES_CAP = 100;
/** How many tests `loadSlowest` returns. */
export const SLOWEST_TESTS = 4;

export interface RunListOptions {
  limit: number;
  offset: number;
  /** `passed` is every run without a failed test, those with retries included. */
  outcome?: 'failed' | 'passed';
  branch?: string;
}

/** One page of runs, newest first, with what the filters of the page need. */
export async function listRuns(projectId: string, { limit, offset, outcome, branch }: RunListOptions) {
  const inScope = and(eq(testRuns.projectId, projectId), branch ? eq(testRuns.branch, branch) : undefined);
  const hasFailed = gt(testRuns.failed, 0);
  // `failed` is nullable: a run without a count has no known failure.
  const hasPassed = sql`coalesce(${testRuns.failed}, 0) = 0`;

  const [project, runs, [counts], branches, lastRunAt] = await Promise.all([
    db.query.projects.findFirst({ where: eq(projects.id, projectId), columns: { defaultBranch: true } }),
    db
      .select({
        id: testRuns.id,
        branch: testRuns.branch,
        commitSha: testRuns.commitSha,
        pipelineId: testRuns.pipelineId,
        startedAt: testRuns.startedAt,
        finishedAt: testRuns.finishedAt,
        totalTests: testRuns.totalTests,
        passed: testRuns.passed,
        failed: testRuns.failed,
        skipped: testRuns.skipped,
        flaky: testRuns.flaky,
        createdAt: testRuns.createdAt,
      })
      .from(testRuns)
      .where(and(inScope, outcome === 'failed' ? hasFailed : outcome === 'passed' ? hasPassed : undefined))
      // The id makes the order total, so that no run is on two pages.
      .orderBy(desc(testRuns.createdAt), desc(testRuns.id))
      .limit(limit)
      .offset(offset),
    db
      .select({
        all: sql<number>`count(*)::int`,
        failed: sql<number>`(count(*) filter (where ${hasFailed}))::int`,
      })
      .from(testRuns)
      .where(inScope),
    db
      .select({ branch: testRuns.branch })
      .from(testRuns)
      .where(eq(testRuns.projectId, projectId))
      .groupBy(testRuns.branch)
      .orderBy(desc(max(testRuns.createdAt)))
      .limit(BRANCHES_CAP),
    loadLastRunAt(projectId),
  ]);

  return {
    runs,
    counts: { ...counts, passed: counts.all - counts.failed },
    branches: branches.map((b) => b.branch),
    defaultBranch: project?.defaultBranch ?? DEFAULT_BRANCH,
    lastRunAt,
  };
}

/** What a test did on the same branch before a run, skipped results left out. */
export interface EarlierResults {
  runs: number;
  /** Results that failed or passed on retry. */
  problems: number;
  /** Failures in a row right before the run. */
  failedInARow: number;
}

/** Sum up the earlier results of each name. `rows` are newest first. */
export function summarizeEarlier(
  names: string[],
  rows: { testName: string; status: string }[]
): Map<string, EarlierResults> {
  const byName = new Map<string, EarlierResults & { streak: boolean }>(
    names.map((name) => [name, { runs: 0, problems: 0, failedInARow: 0, streak: true }])
  );
  for (const { testName, status } of rows) {
    const entry = byName.get(testName);
    if (!entry || status === 'skipped') continue;
    entry.runs++;
    if (status !== 'passed') entry.problems++;
    entry.streak &&= status === 'failed';
    if (entry.streak) entry.failedInARow++;
  }
  return new Map([...byName].map(([name, { runs, problems, failedInARow }]) => [name, { runs, problems, failedInARow }]));
}

/**
 * The results of `names` on the branch of `run`, before it, over the window of
 * the project. They tell a new failure from a known one, and stay the same
 * whatever happens after the run.
 */
export async function loadEarlier(
  projectId: string,
  run: { id: string; branch: string; createdAt: Date },
  names: string[]
): Promise<Map<string, EarlierResults>> {
  if (names.length === 0) return new Map();
  const project = await db.query.projects.findFirst({ where: eq(projects.id, projectId) });
  if (!project) return new Map();
  const windowStart = new Date(run.createdAt);
  windowStart.setDate(windowStart.getDate() - resolveProjectConfig(project).windowDays);

  const rows = await db
    .select({ testName: testResults.testName, status: testResults.status })
    .from(testResults)
    .innerJoin(testRuns, eq(testResults.testRunId, testRuns.id))
    .where(
      and(
        eq(testRuns.projectId, projectId),
        eq(testRuns.branch, run.branch),
        ne(testRuns.id, run.id),
        gte(testRuns.createdAt, windowStart),
        lt(testRuns.createdAt, run.createdAt),
        inArray(testResults.testName, names)
      )
    )
    .orderBy(desc(testRuns.createdAt));
  return summarizeEarlier(names, rows);
}

/** The tests that took the most time in a run, slowest first. */
export async function loadSlowest(runId: string): Promise<{ testName: string; durationMs: number | null }[]> {
  return db
    .select({ testName: testResults.testName, durationMs: testResults.durationMs })
    .from(testResults)
    .where(
      and(eq(testResults.testRunId, runId), isNotNull(testResults.durationMs), ne(testResults.status, 'skipped'))
    )
    .orderBy(desc(testResults.durationMs), testResults.testName)
    .limit(SLOWEST_TESTS);
}
