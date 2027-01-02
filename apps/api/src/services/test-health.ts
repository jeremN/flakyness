// What the dashboard's Tests page and the page of one test show, built from
// the same verdict and the same results as the home page (`health.ts`).
// Read-only: it does not feed `flaky_tests`, quarantine or notifications.
import { stripVTControlCharacters } from 'node:util';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { db, flakyTests, projects, quarantineEvents, testResults, testRuns } from '../db';
import { computeChanges, loadTestChanges, NO_CHANGES, type ChangeRow, type TestChanges } from './changes';
import { computeFlakiness, loadWindowResults, resolveProjectConfig, type ResultRow } from './flakiness';
import { byUrgency, dailyProblems, explainVerdict, loadLastRunAt, muteStates, RECENT_RESULTS } from './health';
import { computeVerdicts, DEFAULT_BRANCH, type TestVerdict, type VerdictConfig, type VerdictRow } from './verdict';

/** Most results returned in `recent` for the page of one test. */
export const DETAIL_RESULTS = 40;
/** Most days in `daily` for the page of one test, today included. */
export const DETAIL_MAX_DAYS = 30;

/** The verdict of a test without a single result in the window. */
const NO_RESULTS: TestVerdict = {
  verdict: 'insufficient-data', unstableCommits: 0, totalCommits: 0, consecutiveFailures: 0,
};

/** A `flaky_tests` row, as far as these pages need it. */
export interface TrackedTest {
  id: string;
  testName: string;
  testFile: string | null;
  lastSeen: Date | null;
  status: string | null;
  /** When its latest mute ended. */
  quarantineReleasedAt: Date | null;
}

export interface ListedTest extends TestVerdict, TestChanges {
  testName: string;
  testFile: string | null;
  failingSince: Date | null;
  /** Latest results, oldest first. */
  recent: string[];
  /** Results in the window, skipped ones left out. */
  totalRuns: number;
  /** Share of runs that failed or passed on retry. `null`, never `0`, without runs. */
  flakeRate: number | null;
  lastSeen: Date | null;
  muted: boolean;
  flakyTestId: string | null;
}

/**
 * Judge every test in `rows`, most urgent first, muted ones after the tests
 * that need attention or changed. A muted test is listed even without results: CI skips
 * it, so its results leave the window while it stays muted.
 */
export function listTests(
  rows: (ResultRow & VerdictRow & ChangeRow)[],
  config: VerdictConfig,
  tracked: TrackedTest[]
): ListedTest[] {
  const verdicts = computeVerdicts(rows, config);
  // `minRuns: 1`: a test with too few results for a verdict is still listed.
  const stats = new Map(computeFlakiness(rows, { ...config, windowDays: 0, minRuns: 1 }).map((t) => [t.testName, t]));
  const changes = computeChanges(rows, config, muteStates(tracked));
  const trackedByName = new Map(tracked.map((t) => [t.testName, t]));

  const rowsByTest = new Map<string, VerdictRow[]>([...verdicts.keys()].map((name) => [name, []]));
  for (const row of rows) rowsByTest.get(row.testName)?.push(row);

  const names = new Set([
    ...verdicts.keys(),
    ...tracked.filter((t) => t.status === 'ignored').map((t) => t.testName),
  ]);
  return [...names]
    .map((testName) => ({
      testName,
      judged: verdicts.get(testName) ?? NO_RESULTS,
      muted: trackedByName.get(testName)?.status === 'ignored',
      changes: changes.get(testName) ?? NO_CHANGES,
    }))
    .sort((a, b) => group(a) - group(b) || byUrgency(a, b))
    .map(({ testName, judged, muted, changes }) => {
      const stat = stats.get(testName);
      const record = trackedByName.get(testName);
      return {
        testName,
        testFile: stat?.testFile || record?.testFile || null,
        ...judged,
        ...explainVerdict(rowsByTest.get(testName) ?? [], judged, config.defaultBranch, RECENT_RESULTS),
        ...changes,
        totalRuns: stat?.totalRuns ?? 0,
        flakeRate: stat?.flakeRate ?? null,
        lastSeen: stat?.lastSeen ?? record?.lastSeen ?? null,
        muted,
        flakyTestId: record?.id ?? null,
      };
    });
}

// 0: needs attention, 1: slower or missing, 2: muted, 3: nothing to do.
function group({ judged, muted, changes }: { judged: TestVerdict; muted: boolean; changes: TestChanges }): number {
  if (muted) return 2;
  if (judged.verdict !== 'healthy' && judged.verdict !== 'insufficient-data') return 0;
  return changes.slowdown || changes.missing ? 1 : 3;
}

/** When each of these muted tests was muted. Legacy mutes have no event. */
async function loadMutedAt(projectId: string, names: string[]): Promise<Map<string, Date>> {
  if (names.length === 0) return new Map();
  const events = await db
    .selectDistinctOn([quarantineEvents.testName], {
      testName: quarantineEvents.testName,
      createdAt: quarantineEvents.createdAt,
    })
    .from(quarantineEvents)
    .where(
      and(
        eq(quarantineEvents.projectId, projectId),
        inArray(quarantineEvents.testName, names),
        inArray(quarantineEvents.event, ['entered', 'manual_mute'])
      )
    )
    .orderBy(quarantineEvents.testName, desc(quarantineEvents.createdAt));
  return new Map(events.map((e) => [e.testName, e.createdAt]));
}

/** Every test of a project. `days` replaces the project's own window. */
export async function getProjectTests(projectId: string, days?: number) {
  const project = await db.query.projects.findFirst({ where: eq(projects.id, projectId) });
  if (!project) return null;

  const config = resolveProjectConfig(project);
  const windowDays = days ?? config.windowDays;
  const defaultBranch = project.defaultBranch ?? DEFAULT_BRANCH;

  const [rows, tracked, lastRunAt] = await Promise.all([
    loadWindowResults(projectId, windowDays),
    db
      .select({
        id: flakyTests.id,
        testName: flakyTests.testName,
        testFile: flakyTests.testFile,
        lastSeen: flakyTests.lastSeen,
        status: flakyTests.status,
        quarantineReleasedAt: flakyTests.quarantineReleasedAt,
      })
      .from(flakyTests)
      .where(eq(flakyTests.projectId, projectId)),
    loadLastRunAt(projectId),
  ]);
  const tests = listTests(rows, { ...config, defaultBranch }, tracked);
  const mutedAt = await loadMutedAt(projectId, tests.filter((t) => t.muted).map((t) => t.testName));

  return {
    windowDays,
    minRuns: config.minRuns,
    defaultBranch,
    lastRunAt,
    tests: tests.map((test) => ({ ...test, mutedAt: (test.muted && mutedAt.get(test.testName)) || null })),
  };
}

/** The health of one test over the project's window. */
export async function getTestHealth(projectId: string, testName: string) {
  const project = await db.query.projects.findFirst({ where: eq(projects.id, projectId) });
  if (!project) return null;

  const config = resolveProjectConfig(project);
  const defaultBranch = project.defaultBranch ?? DEFAULT_BRANCH;
  const now = new Date();
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - config.windowDays);

  // A test name is only unique within a project: both joins on the project
  // are needed.
  const ofTest = and(eq(testRuns.projectId, projectId), eq(testResults.testName, testName));
  const [rows, [failure], [lastPass], [tracked], mutedAt, lastRunAt] = await Promise.all([
    db
      .select({
        testName: testResults.testName,
        testFile: testResults.testFile,
        status: testResults.status,
        durationMs: testResults.durationMs,
        createdAt: testResults.createdAt,
        testRunId: testResults.testRunId,
        branch: testRuns.branch,
        commitSha: testRuns.commitSha,
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testResults.testRunId, testRuns.id))
      .where(and(ofTest, gte(testResults.createdAt, cutoff))),
    // A result that passed on retry has an error too, so both count here.
    db
      .select({
        runId: testRuns.id,
        branch: testRuns.branch,
        commitSha: testRuns.commitSha,
        createdAt: testResults.createdAt,
        status: testResults.status,
        errorMessage: testResults.errorMessage,
        failureDetail: testResults.failureDetail,
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testResults.testRunId, testRuns.id))
      .where(and(ofTest, gte(testResults.createdAt, cutoff), inArray(testResults.status, ['failed', 'flaky'])))
      .orderBy(desc(testResults.createdAt))
      .limit(1),
    db
      .select({ createdAt: testResults.createdAt })
      .from(testResults)
      .innerJoin(testRuns, eq(testResults.testRunId, testRuns.id))
      .where(and(ofTest, eq(testResults.status, 'passed')))
      .orderBy(desc(testResults.createdAt))
      .limit(1),
    db
      .select({
        id: flakyTests.id,
        status: flakyTests.status,
        muteSource: flakyTests.muteSource,
        quarantineExpiresAt: flakyTests.quarantineExpiresAt,
        quarantineReleasedAt: flakyTests.quarantineReleasedAt,
      })
      .from(flakyTests)
      .where(and(eq(flakyTests.projectId, projectId), eq(flakyTests.testName, testName))),
    loadMutedAt(projectId, [testName]),
    loadLastRunAt(projectId),
  ]);

  const judged = computeVerdicts(rows, { ...config, defaultBranch }).get(testName) ?? NO_RESULTS;
  const count = (status: string) => rows.filter((row) => row.status === status).length;
  const [passed, failed, flaky] = [count('passed'), count('failed'), count('flaky')];
  const totalRuns = passed + failed + flaky;
  const durations = rows.flatMap((row) => (row.status === 'skipped' || row.durationMs === null ? [] : [row.durationMs]));
  const muted = tracked?.status === 'ignored';
  const changes = await loadTestChanges(
    projectId,
    rows,
    { defaultBranch, minRuns: config.minRuns },
    { muted, releasedAt: tracked?.quarantineReleasedAt ?? null }
  );
  const stack = failure?.failureDetail?.errors.find((e) => e.stack)?.stack;

  return {
    testName,
    windowDays: config.windowDays,
    minRuns: config.minRuns,
    flakeThreshold: config.flakeThreshold,
    defaultBranch,
    lastRunAt,
    ...judged,
    ...explainVerdict(rows, judged, defaultBranch, DETAIL_RESULTS),
    ...changes,
    totalRuns,
    passed,
    failed,
    flaky,
    flakeRate: totalRuns > 0 ? (failed + flaky) / totalRuns : null,
    avgDurationMs: durations.length
      ? Math.round(durations.reduce((sum, ms) => sum + ms, 0) / durations.length)
      : null,
    lastPassedAt: lastPass?.createdAt ?? null,
    flakyTestId: tracked?.id ?? null,
    muted: muted
      ? {
          at: mutedAt.get(testName) ?? null,
          automatic: tracked.muteSource === 'auto',
          until: tracked.quarantineExpiresAt,
        }
      : null,
    latestFailure: failure
      ? {
          runId: failure.runId,
          branch: failure.branch,
          commitSha: failure.commitSha,
          createdAt: failure.createdAt,
          status: failure.status,
          message: plain(failure.errorMessage),
          stack: plain(stack),
        }
      : null,
    daily: dailyProblems(
      rows
        .filter((row) => row.status !== 'skipped')
        .map((row) => ({
          createdAt: row.createdAt,
          failed: Number(row.status === 'failed'),
          flaky: Number(row.status === 'flaky'),
        })),
      Math.min(config.windowDays, DETAIL_MAX_DAYS),
      now
    ),
  };
}

/** An error as written by the test runner, without terminal colours. */
function plain(text: string | null | undefined): string | null {
  return (text && stripVTControlCharacters(text).trim()) || null;
}
