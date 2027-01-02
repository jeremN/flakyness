// What the dashboard's Tests page and the page of one test show, built from
// the same verdict and the same results as the home page (`health.ts`).
// Read-only: it does not feed `flaky_tests`, quarantine or notifications.
import { stripVTControlCharacters } from 'node:util';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { db, flakyTests, projects, quarantineEvents, testResults, testRuns } from '../db';
import { ChangeTracker, loadTestChanges, NO_CHANGES, type TestChanges } from './changes';
import { resolveProjectConfig } from './flakiness';
import { byUrgency, dailyProblems, explainVerdict, loadLastRunAt, muteStates, RECENT_RESULTS } from './health';
import { DEFAULT_BRANCH, judgeTest, type TestVerdict, type VerdictConfig } from './verdict';
import { streamHistories, windowStart, type TestHistory } from './window';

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

type JudgedTest = Omit<ListedTest, keyof TestChanges | 'muted' | 'flakyTestId'>;

/**
 * Judges tests one at a time, then lists them most urgent first, muted ones
 * after the tests that need attention or changed. A muted test is listed even
 * without results: CI skips it, so its results leave the window while it stays
 * muted.
 */
export class TestListing {
  private readonly judgedTests = new Map<string, JudgedTest>();
  private readonly tracker: ChangeTracker;

  constructor(
    private readonly config: VerdictConfig,
    private readonly tracked: TrackedTest[]
  ) {
    this.tracker = new ChangeTracker(config, muteStates(tracked));
  }

  add({ testName, testFile, rows }: TestHistory): void {
    this.tracker.add(testName, rows);
    const judged = judgeTest(rows, this.config);
    if (!judged) return;
    const ran = rows.filter((row) => row.status !== 'skipped');
    const problems = ran.filter((row) => row.status !== 'passed').length;
    this.judgedTests.set(testName, {
      testName,
      testFile: testFile || null,
      ...judged,
      ...explainVerdict(rows, judged, this.config.defaultBranch, RECENT_RESULTS),
      totalRuns: ran.length,
      flakeRate: problems / ran.length,
      lastSeen: rows.reduce((latest, row) => (row.createdAt > latest ? row.createdAt : latest), rows[0].createdAt),
    });
  }

  list(): ListedTest[] {
    const changes = this.tracker.changes();
    const trackedByName = new Map(this.tracked.map((t) => [t.testName, t]));
    const mutedNames = this.tracked.filter((t) => t.status === 'ignored').map((t) => t.testName);
    return [...new Set([...this.judgedTests.keys(), ...mutedNames])]
      .map((testName): ListedTest => {
        const record = trackedByName.get(testName);
        const judged = this.judgedTests.get(testName);
        return {
          ...(judged ?? { testName, ...NO_RESULTS, failingSince: null, recent: [], totalRuns: 0, flakeRate: null }),
          testFile: judged?.testFile ?? record?.testFile ?? null,
          ...(changes.get(testName) ?? NO_CHANGES),
          lastSeen: judged?.lastSeen ?? record?.lastSeen ?? null,
          muted: record?.status === 'ignored',
          flakyTestId: record?.id ?? null,
        };
      })
      .sort((a, b) => group(a) - group(b) || byUrgency({ testName: a.testName, judged: a }, { testName: b.testName, judged: b }));
  }
}

// 0: needs attention, 1: slower or missing, 2: muted, 3: nothing to do.
function group(test: ListedTest): number {
  if (test.muted) return 2;
  if (test.verdict !== 'healthy' && test.verdict !== 'insufficient-data') return 0;
  return test.slowdown || test.missing ? 1 : 3;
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

  const [tracked, lastRunAt] = await Promise.all([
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
  const listing = new TestListing({ ...config, defaultBranch }, tracked);
  for await (const history of streamHistories(projectId, windowStart(windowDays))) listing.add(history);
  const tests = listing.list();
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
  const cutoff = windowStart(config.windowDays, now);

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

  const judged = judgeTest(rows, { ...config, defaultBranch }) ?? NO_RESULTS;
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
