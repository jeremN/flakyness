import { eq, and, gte, sql, inArray } from 'drizzle-orm';
import { db, testResults, testRuns, flakyTests, projects } from '../db';
import { judgeTest, type TestVerdict } from './verdict';
import { streamHistories, windowStart } from './window';

export interface FlakinessConfig {
  /** Number of days to look back for analysis */
  windowDays: number;
  /** Minimum flake rate (0-1) to consider a test flaky */
  flakeThreshold: number;
  /** Minimum number of runs required for analysis */
  minRuns: number;
}

const DEFAULT_CONFIG: FlakinessConfig = {
  windowDays: 14,
  flakeThreshold: 0.05, // 5% flake rate
  minRuns: 3,
};

/** Shape of the projects row fields relevant to config resolution. */
export interface ProjectFlakinessOverrides {
  flakeThreshold: string | null; // drizzle decimal maps to string
  windowDays: number | null;
  minRuns: number | null;
}

/**
 * Merge a project's stored overrides (NULL = unset) over DEFAULT_CONFIG.
 */
export function resolveProjectConfig(project: ProjectFlakinessOverrides): FlakinessConfig {
  return {
    windowDays: project.windowDays ?? DEFAULT_CONFIG.windowDays,
    flakeThreshold:
      project.flakeThreshold !== null ? Number(project.flakeThreshold) : DEFAULT_CONFIG.flakeThreshold,
    minRuns: project.minRuns ?? DEFAULT_CONFIG.minRuns,
  };
}

export interface TestFlakiness {
  testName: string;
  testFile: string;
  totalRuns: number;
  passCount: number;
  failCount: number;
  flakyCount: number;
  flakeRate: number;
  isFlaky: boolean;
  lastSeen: Date;
}

export interface ResultRow {
  testName: string;
  testFile: string | null;
  status: string;
  createdAt: Date;
}

/**
 * Pure in-memory aggregation: group raw test result rows by test name and
 * compute flakiness stats for each. No I/O.
 *
 * A test is considered flaky if:
 * 1. It has been run at least `minRuns` times
 * 2. It has a flake rate above `flakeThreshold`
 *
 * Flake rate = (failed + flaky runs) / total runs
 */
export function computeFlakiness(
  results: ResultRow[],
  config: FlakinessConfig
): TestFlakiness[] {
  const { flakeThreshold, minRuns } = config;

  // Group by test name and calculate stats
  const testStats = new Map<string, {
    testFile: string;
    passCount: number;
    failCount: number;
    flakyCount: number;
    lastSeen: Date;
  }>();

  for (const result of results) {
    const key = result.testName;
    const existing = testStats.get(key) || {
      testFile: result.testFile || '',
      passCount: 0,
      failCount: 0,
      flakyCount: 0,
      lastSeen: result.createdAt,
    };

    switch (result.status) {
      case 'passed':
        existing.passCount++;
        break;
      case 'failed':
        existing.failCount++;
        break;
      case 'flaky':
        existing.flakyCount++;
        break;
    }

    // Update last seen if this result is more recent
    if (result.createdAt > existing.lastSeen) {
      existing.lastSeen = result.createdAt;
    }

    testStats.set(key, existing);
  }

  // Calculate flakiness for each test
  const flakiness: TestFlakiness[] = [];

  for (const [testName, stats] of testStats) {
    const totalRuns = stats.passCount + stats.failCount + stats.flakyCount;

    // Skip tests with insufficient runs
    if (totalRuns < minRuns) {
      continue;
    }

    // Flake rate = (failures + explicit flaky) / total
    const flakeRate = (stats.failCount + stats.flakyCount) / totalRuns;
    const isFlaky = flakeRate >= flakeThreshold;

    flakiness.push({
      testName,
      testFile: stats.testFile,
      totalRuns,
      passCount: stats.passCount,
      failCount: stats.failCount,
      flakyCount: stats.flakyCount,
      flakeRate,
      isFlaky,
      lastSeen: stats.lastSeen,
    });
  }

  // Sort by flake rate (highest first)
  flakiness.sort((a, b) => b.flakeRate - a.flakeRate);

  return flakiness;
}

type FlakyTest = Pick<TestFlakiness, 'testName' | 'testFile' | 'totalRuns' | 'flakeRate' | 'lastSeen'> & {
  flakeCount: number;
};

/**
 * The tests of a project that `computeFlakiness` calls flaky. Postgres does the
 * counting: this runs after every upload, and a window can hold several hundred
 * thousand results.
 */
async function findFlakyTests(projectId: string, config: FlakinessConfig): Promise<FlakyTest[]> {
  const total = sql`count(*) filter (where ${testResults.status} in ('passed', 'failed', 'flaky'))`;
  const problems = sql`count(*) filter (where ${testResults.status} in ('failed', 'flaky'))`;
  const rows = await db
    .select({
      testName: testResults.testName,
      testFile: sql<string>`coalesce((array_agg(${testResults.testFile} order by ${testResults.createdAt} desc))[1], '')`,
      totalRuns: sql`${total}`.mapWith(Number),
      flakeCount: sql`${problems}`.mapWith(Number),
      lastSeen: sql`max(${testResults.createdAt})`.mapWith(testResults.createdAt),
    })
    .from(testResults)
    .innerJoin(testRuns, eq(testResults.testRunId, testRuns.id))
    .where(and(eq(testRuns.projectId, projectId), gte(testResults.createdAt, windowStart(config.windowDays))))
    .groupBy(testResults.testName)
    // float8, like the numbers of `computeFlakiness`. nullif: a test that was
    // only skipped has no rate, whatever `minRuns` says.
    .having(
      sql`${total} >= ${config.minRuns} and ${problems}::float8 / nullif(${total}, 0)::float8 >= ${config.flakeThreshold}::float8`
    );
  return rows.map((row) => ({ ...row, flakeRate: row.flakeCount / row.totalRuns }));
}

/**
 * The flake rate and the health verdict of each test, both computed from the
 * same rows so the two can be compared. Highest flake rate first.
 */
export async function analyzeWithVerdicts(
  projectId: string,
  config: FlakinessConfig & { defaultBranch: string }
): Promise<(TestFlakiness & TestVerdict)[]> {
  const analyzed: (TestFlakiness & TestVerdict)[] = [];
  for await (const { rows } of streamHistories(projectId, windowStart(config.windowDays))) {
    const [flakiness] = computeFlakiness(rows, config);
    const verdict = judgeTest(rows, config);
    if (flakiness && verdict) analyzed.push({ ...flakiness, ...verdict });
  }
  return analyzed.sort((a, b) => b.flakeRate - a.flakeRate);
}

// Postgres bind-param limit forces chunking multi-row statements; matches
// BATCH_SIZE in apps/api/src/routes/reports.ts.
const BATCH_SIZE = 1000;

/** Split an array into consecutive chunks of at most `size` elements. */
function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

/**
 * Update the flaky_tests table based on current analysis.
 * This should be called after ingesting a new report.
 */
export async function updateFlakyTests(
  projectId: string,
  config: Partial<FlakinessConfig> = {}
): Promise<{ updated: number; resolved: number; newlyFlaky: string[]; newlyResolved: string[] }> {
  const flaky = await findFlakyTests(projectId, { ...DEFAULT_CONFIG, ...config });

  // Get existing flaky tests for this project
  const existingFlaky = await db.query.flakyTests.findMany({
    where: eq(flakyTests.projectId, projectId),
  });

  // Rows to upsert: every currently-flaky test.
  const flakyRows = flaky.map(test => ({
    projectId,
    testName: test.testName,
    testFile: test.testFile,
    firstDetected: new Date(),
    lastSeen: test.lastSeen,
    flakeCount: test.flakeCount,
    totalRuns: test.totalRuns,
    flakeRate: test.flakeRate.toFixed(4),
    status: 'active',
  }));

  // Ids to resolve: active rows that are no longer flaky, or that left the
  // window entirely.
  const flakyNames = new Set(flaky.map(test => test.testName));
  const resolveIds = existingFlaky
    .filter(existing => existing.status === 'active' && !flakyNames.has(existing.testName))
    .map(existing => existing.id);

  // Transition detection: computed from the same `existingFlaky` /
  // `flakyRows` / `resolveIds` snapshot the transaction below writes, so it
  // takes zero extra queries. A test is "newly flaky" if it wasn't tracked
  // before, or was previously 'resolved' (re-activation) — but NOT if it was
  // previously 'ignored' (an operator-muted test stays silent even while it
  // keeps meeting the threshold) or already 'active' (no transition).
  // Concurrent ingests for the same project may double-report a transition;
  // accepted, since reconciliation is already last-writer-wins.
  const priorStatusByName = new Map(existingFlaky.map(e => [e.testName, e.status]));
  const newlyFlaky = flakyRows
    .filter(row => {
      const prior = priorStatusByName.get(row.testName);
      return prior === undefined || prior === 'resolved';
    })
    .map(row => row.testName);
  const resolveIdSet = new Set(resolveIds);
  const newlyResolved = existingFlaky
    .filter(e => resolveIdSet.has(e.id))
    .map(e => e.testName);

  if (flakyRows.length > 0 || resolveIds.length > 0) {
    await db.transaction(async (tx) => {
      for (const chunk of chunks(flakyRows, BATCH_SIZE)) {
        // Atomic upsert keyed on the (project_id, test_name) unique index —
        // avoids the read-then-write race that let concurrent ingests insert
        // duplicates. firstDetected is only set on insert; the conflict path
        // never overwrites it. status preserves 'ignored' across refreshes —
        // an operator-muted test doesn't get silently un-muted by the next
        // ingest — and otherwise (re)activates the row.
        await tx
          .insert(flakyTests)
          .values(chunk)
          .onConflictDoUpdate({
            target: [flakyTests.projectId, flakyTests.testName],
            set: {
              testFile: sql`excluded.test_file`,
              lastSeen: sql`excluded.last_seen`,
              flakeCount: sql`excluded.flake_count`,
              totalRuns: sql`excluded.total_runs`,
              flakeRate: sql`excluded.flake_rate`,
              status: sql`CASE WHEN ${flakyTests.status} = 'ignored' THEN 'ignored' ELSE 'active' END`,
            },
          });
      }

      for (const chunk of chunks(resolveIds, BATCH_SIZE)) {
        await tx
          .update(flakyTests)
          .set({ status: 'resolved' })
          .where(inArray(flakyTests.id, chunk));
      }
    });
  }

  return { updated: flakyRows.length, resolved: resolveIds.length, newlyFlaky, newlyResolved };
}

/**
 * Get flaky test statistics for a project
 */
export async function getProjectStats(projectId: string) {
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);

  if (!project) {
    return null;
  }

  // Count active flaky tests
  const [flakyCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(flakyTests)
    .where(
      and(
        eq(flakyTests.projectId, projectId),
        eq(flakyTests.status, 'active')
      )
    );

  // Count resolved flaky tests (in last 7 days)
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

  const [resolvedCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(flakyTests)
    .where(
      and(
        eq(flakyTests.projectId, projectId),
        eq(flakyTests.status, 'resolved'),
        gte(flakyTests.lastSeen, sevenDaysAgo)
      )
    );

  // Get total test runs
  const [runStats] = await db
    .select({
      totalRuns: sql<number>`count(*)`,
      totalTests: sql<number>`sum(${testRuns.totalTests})`,
    })
    .from(testRuns)
    .where(eq(testRuns.projectId, projectId));

  return {
    project: {
      id: project.id,
      name: project.name,
    },
    activeFlakyTests: Number(flakyCount?.count ?? 0),
    resolvedThisWeek: Number(resolvedCount?.count ?? 0),
    totalRuns: Number(runStats?.totalRuns ?? 0),
    totalTests: Number(runStats?.totalTests ?? 0),
  };
}
