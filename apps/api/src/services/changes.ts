// Two things a verdict cannot say about a test: it got slower, or it stopped
// running. Both are judged on the default branch, where a change lasts.
// `computeChanges` and its two judges are pure; `loadTestChanges` is the same
// judgement for a single test, without loading every result of the project.
//
// Like the verdict, this is read-only: it does not feed `flaky_tests`,
// quarantine or notifications.
import { and, countDistinct, eq, gt, inArray, ne } from 'drizzle-orm';
import { db, testResults, testRuns } from '../db';

/** Latest passes that must ALL be slow, so that one busy machine is not a slowdown. */
export const SLOW_RUNS = 3;
/** Passes needed before those, to know how long the test usually takes. */
export const SLOW_BASELINE_RUNS = 5;
/** How many times its usual duration a pass must reach to be slow. */
export const SLOW_RATIO = 1.5;
/** Milliseconds over its usual duration a pass must reach to be slow. */
export const SLOW_MIN_EXTRA_MS = 500;

/** Later runs of the same suite a test must be absent from. */
export const MISSING_RUNS = 2;
/** Share of the tests of a run that another run must hold to be the same suite. */
export const SAME_SUITE_SHARE = 0.5;
/** An absence must be this many times longer than the longest one before it. */
export const MISSING_GAP_RATIO = 1.5;

export interface Slowdown {
  /** Median duration before the latest `SLOW_RUNS` passes. */
  beforeMs: number;
  /** Median duration of the latest `SLOW_RUNS` passes. */
  nowMs: number;
  /** First pass of the current slow streak. */
  since: Date;
}

export interface Missing {
  /** Latest run of the default branch that had the test. */
  lastSeen: Date;
  /** Later runs of the same suite without it. */
  missedRuns: number;
}

export interface TestChanges {
  slowdown: Slowdown | null;
  missing: Missing | null;
}

export const NO_CHANGES: TestChanges = { slowdown: null, missing: null };

export interface ChangeRow {
  testName: string;
  testRunId: string;
  status: string;
  branch: string;
  durationMs: number | null;
  createdAt: Date;
}

/** The mute state of a test, as far as it explains an absence. */
export interface MuteState {
  muted: boolean;
  /** When the latest mute ended. CI could not run the test before that. */
  releasedAt: Date | null;
}

export interface ChangeConfig {
  defaultBranch: string;
  minRuns: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** `passes` holds one duration per run, oldest first. */
export function judgeSlowdown(passes: { at: Date; ms: number }[]): Slowdown | null {
  if (passes.length < SLOW_BASELINE_RUNS + SLOW_RUNS) return null;
  const beforeMs = median(passes.slice(0, -SLOW_RUNS).map((p) => p.ms));
  const limit = Math.max(beforeMs * SLOW_RATIO, beforeMs + SLOW_MIN_EXTRA_MS);

  let first = passes.length;
  while (first > 0 && passes[first - 1].ms >= limit) first--;
  if (passes.length - first < SLOW_RUNS) return null;

  return {
    beforeMs: Math.round(beforeMs),
    nowMs: Math.round(median(passes.slice(-SLOW_RUNS).map((p) => p.ms))),
    since: passes[first].at,
  };
}

/**
 * `seen` are the runs that had the test, and `missed` the later runs of the
 * same suite, both oldest first. A project can send a suite on every push and
 * another one at night, or a test only in the longer run of the night: that is
 * why the absence is compared with the earlier ones of the same test.
 */
export function judgeMissing(seen: Date[], missed: Date[], minRuns: number): Missing | null {
  // Two sightings at least: with one, no earlier absence to compare with.
  if (seen.length < Math.max(minRuns, 2) || missed.length < MISSING_RUNS) return null;
  const lastSeen = seen[seen.length - 1];
  let longestGap = 0;
  for (let i = 1; i < seen.length; i++) {
    longestGap = Math.max(longestGap, seen[i].getTime() - seen[i - 1].getTime());
  }
  const absence = missed[missed.length - 1].getTime() - lastSeen.getTime();
  return absence > longestGap * MISSING_GAP_RATIO ? { lastSeen, missedRuns: missed.length } : null;
}

export interface Run {
  id: string;
  at: Date;
  tests: Set<string>;
}

/** The runs of a branch with the names of their tests, oldest first. */
export function groupRuns(rows: ChangeRow[], branch: string): Run[] {
  const runs = new Map<string, Run>();
  for (const row of rows) {
    if (row.branch !== branch) continue;
    const run = runs.get(row.testRunId);
    if (run) run.tests.add(row.testName);
    else runs.set(row.testRunId, { id: row.testRunId, at: row.createdAt, tests: new Set([row.testName]) });
  }
  return [...runs.values()].sort(byDate);
}

export function countShared(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const name of small) if (large.has(name)) shared++;
  return shared;
}

/** Whether `run` holds enough of the tests of `reference` to be the same suite. */
function isSameSuite(run: Run, reference: Run): boolean {
  const needed = reference.tests.size * SAME_SUITE_SHARE;
  return run.tests.size >= needed && countShared(run.tests, reference.tests) >= needed;
}

const byDate = (a: { at: Date }, b: { at: Date }) => a.at.getTime() - b.at.getTime();

/** One duration per run, oldest first: the shortest pass when a run has several. */
function passesOf(rows: ChangeRow[]): { at: Date; ms: number }[] {
  const byRun = new Map<string, { at: Date; ms: number }>();
  for (const { status, durationMs, testRunId, createdAt } of rows) {
    // A failure often waits for a timeout, and a retry for a second attempt:
    // neither says how long the test takes.
    if (status !== 'passed' || durationMs === null) continue;
    const known = byRun.get(testRunId);
    if (!known) byRun.set(testRunId, { at: createdAt, ms: durationMs });
    else known.ms = Math.min(known.ms, durationMs);
  }
  return [...byRun.values()].sort(byDate);
}

// CI skips a muted test and may run it again only after the mute ends, so its
// absence until then means nothing. A test that was only ever skipped has no
// verdict and is listed nowhere.
function judge(rows: ChangeRow[], seen: Date[], laterRuns: Date[], minRuns: number, mute?: MuteState): TestChanges {
  if (mute?.muted || rows.every((row) => row.status === 'skipped')) return NO_CHANGES;
  const releasedAt = mute?.releasedAt;
  const missing = judgeMissing(seen, releasedAt ? laterRuns.filter((at) => at > releasedAt) : laterRuns, minRuns);
  // A test that no longer runs is not slow any more.
  return { missing, slowdown: missing ? null : judgeSlowdown(passesOf(rows)) };
}

/**
 * The tests of `rows` that got slower or stopped running. The others are left
 * out. `ordered` is `groupRuns` of the same rows, for a caller that has it.
 */
export function computeChanges(
  rows: ChangeRow[],
  config: ChangeConfig,
  mutes: ReadonlyMap<string, MuteState>,
  ordered: Run[] = groupRuns(rows, config.defaultBranch)
): Map<string, TestChanges> {
  const runs = new Map(ordered.map((run) => [run.id, run]));
  const byTest = new Map<string, ChangeRow[]>();
  for (const row of rows) {
    if (row.branch !== config.defaultBranch) continue;
    const list = byTest.get(row.testName);
    if (list) list.push(row);
    else byTest.set(row.testName, [row]);
  }

  // Most tests share their latest run, so this is computed once per run.
  const laterOfSuite = new Map<Run, Date[]>();
  const later = (last: Run): Date[] => {
    let dates = laterOfSuite.get(last);
    if (!dates) {
      dates = ordered.filter((run) => run.at > last.at && isSameSuite(run, last)).map((run) => run.at);
      laterOfSuite.set(last, dates);
    }
    return dates;
  };

  const changes = new Map<string, TestChanges>();
  for (const [testName, list] of byTest) {
    const seen = [...new Set(list.map((row) => runs.get(row.testRunId)!))].sort(byDate);
    const change = judge(
      list, seen.map((run) => run.at), later(seen[seen.length - 1]), config.minRuns, mutes.get(testName)
    );
    if (change.slowdown || change.missing) changes.set(testName, change);
  }
  return changes;
}

/** `computeChanges` for one test. `rows` are its results in the window. */
export async function loadTestChanges(
  projectId: string,
  rows: ChangeRow[],
  config: ChangeConfig,
  mute: MuteState
): Promise<TestChanges> {
  const mainline = rows.filter((row) => row.branch === config.defaultBranch);
  const seen = [...new Map(mainline.map((row) => [row.testRunId, { id: row.testRunId, at: row.createdAt }])).values()].sort(byDate);
  const last = seen[seen.length - 1];
  if (!last || mute.muted) return NO_CHANGES;

  const namesOfLast = db
    .selectDistinct({ testName: testResults.testName })
    .from(testResults)
    .where(eq(testResults.testRunId, last.id));
  const [[{ total }], shared] = await Promise.all([
    db.select({ total: countDistinct(testResults.testName) }).from(testResults).where(eq(testResults.testRunId, last.id)),
    db
      .select({ at: testRuns.createdAt, tests: countDistinct(testResults.testName) })
      .from(testRuns)
      .innerJoin(testResults, eq(testResults.testRunId, testRuns.id))
      .where(
        and(
          eq(testRuns.projectId, projectId),
          eq(testRuns.branch, config.defaultBranch),
          // A `Date` has milliseconds and Postgres microseconds: without the
          // id, the run itself would come after its own date.
          gt(testRuns.createdAt, last.at),
          ne(testRuns.id, last.id),
          inArray(testResults.testName, namesOfLast)
        )
      )
      .groupBy(testRuns.id)
      .orderBy(testRuns.createdAt),
  ]);
  const missed = shared.filter((run) => run.tests >= total * SAME_SUITE_SHARE).map((run) => run.at);
  return judge(mainline, seen.map((run) => run.at), missed, config.minRuns, mute);
}
