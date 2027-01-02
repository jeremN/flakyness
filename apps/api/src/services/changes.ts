// Two things a verdict cannot say about a test: it got slower, or it stopped
// running. Both are judged on the default branch, where a change lasts.
// `ChangeTracker` and the two judges are pure; `loadTestChanges` is the same
// judgement for a single test, without loading every result of the project.
//
// Like the verdict, this is read-only: it does not feed `flaky_tests`,
// quarantine or notifications.
import { and, countDistinct, eq, gt, inArray, ne } from 'drizzle-orm';
import { db, testResults, testRuns } from '../db';
import { TestDirectory, type TestSet } from './test-set';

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

/** When a test was seen. */
export interface Presence {
  /** Runs that had the test. */
  runs: number;
  lastSeen: Date;
  /** Longest time between two of these runs. */
  longestGapMs: number;
}

/** `seen` are the dates of the runs that had the test, oldest first. */
export function presenceOf(seen: Date[]): Presence | null {
  if (seen.length === 0) return null;
  let longestGapMs = 0;
  for (let i = 1; i < seen.length; i++) {
    longestGapMs = Math.max(longestGapMs, seen[i].getTime() - seen[i - 1].getTime());
  }
  return { runs: seen.length, lastSeen: seen[seen.length - 1], longestGapMs };
}

/**
 * `missed` are the later runs of the same suite, oldest first. A project can
 * send a suite on every push and another one at night, or a test only in the
 * longer run of the night: that is why the absence is compared with the earlier
 * ones of the same test.
 */
export function judgeMissing(presence: Presence | null, missed: Date[], minRuns: number): Missing | null {
  // Two sightings at least: with one, no earlier absence to compare with.
  if (!presence || presence.runs < Math.max(minRuns, 2) || missed.length < MISSING_RUNS) return null;
  const { lastSeen, longestGapMs } = presence;
  const absence = missed[missed.length - 1].getTime() - lastSeen.getTime();
  return absence > longestGapMs * MISSING_GAP_RATIO ? { lastSeen, missedRuns: missed.length } : null;
}

export interface Run {
  id: string;
  at: Date;
  tests: TestSet;
}

/** Whether `run` holds enough of the tests of `reference` to be the same suite. */
function isSameSuite(run: Run, reference: Run): boolean {
  const needed = reference.tests.size * SAME_SUITE_SHARE;
  return run.tests.size >= needed && run.tests.countShared(reference.tests) >= needed;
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

const onlySkipped = (rows: ChangeRow[]) => rows.every((row) => row.status === 'skipped');

// CI skips a muted test and may run it again only after the mute ends, so its
// absence until then means nothing.
function judge(
  presence: Presence | null,
  laterRuns: Date[],
  slowdown: Slowdown | null,
  minRuns: number,
  releasedAt: Date | null | undefined
): TestChanges {
  const missing = judgeMissing(presence, releasedAt ? laterRuns.filter((at) => at > releasedAt) : laterRuns, minRuns);
  // A test that no longer runs is not slow any more.
  return { missing, slowdown: missing ? null : slowdown };
}

/**
 * Finds the tests that got slower or stopped running. Takes the results of one
 * test at a time and keeps a summary of them, so that a whole project never
 * has to be in memory.
 */
export class ChangeTracker {
  private readonly directory = new TestDirectory();
  private readonly runsById = new Map<string, Run>();
  private readonly pending: { testName: string; last: Run; presence: Presence | null; slowdown: Slowdown | null }[] = [];

  constructor(
    private readonly config: ChangeConfig,
    private readonly mutes: ReadonlyMap<string, MuteState>
  ) {}

  /** `rows` are all the results of this test. */
  add(testName: string, rows: ChangeRow[]): void {
    const mainline = rows.filter((row) => row.branch === this.config.defaultBranch);
    if (mainline.length === 0) return;
    const seen = new Set<Run>();
    for (const row of mainline) {
      let run = this.runsById.get(row.testRunId);
      if (!run) {
        run = { id: row.testRunId, at: row.createdAt, tests: this.directory.set() };
        this.runsById.set(run.id, run);
      }
      run.tests.add(testName);
      seen.add(run);
    }
    // A test that was only ever skipped has no verdict and is listed nowhere.
    if (this.mutes.get(testName)?.muted || onlySkipped(mainline)) return;
    const ordered = [...seen].sort(byDate);
    this.pending.push({
      testName,
      last: ordered[ordered.length - 1],
      presence: presenceOf(ordered.map((run) => run.at)),
      slowdown: judgeSlowdown(passesOf(mainline)),
    });
  }

  /** The runs of the default branch, oldest first. Complete once every test is added. */
  runs(): Run[] {
    return [...this.runsById.values()].sort(byDate);
  }

  /** The tests that changed. The others are left out. Call once every test is added. */
  changes(): Map<string, TestChanges> {
    const ordered = this.runs();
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
    for (const { testName, last, presence, slowdown } of this.pending) {
      const change = judge(presence, later(last), slowdown, this.config.minRuns, this.mutes.get(testName)?.releasedAt);
      if (change.slowdown || change.missing) changes.set(testName, change);
    }
    return changes;
  }
}

/** `ChangeTracker` for a single test, without reading those of the others. `rows` are its results in the window. */
export async function loadTestChanges(
  projectId: string,
  rows: ChangeRow[],
  config: ChangeConfig,
  mute: MuteState
): Promise<TestChanges> {
  const mainline = rows.filter((row) => row.branch === config.defaultBranch);
  const seen = [...new Map(mainline.map((row) => [row.testRunId, { id: row.testRunId, at: row.createdAt }])).values()].sort(byDate);
  const last = seen[seen.length - 1];
  if (!last || mute.muted || onlySkipped(mainline)) return NO_CHANGES;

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
  return judge(
    presenceOf(seen.map((run) => run.at)), missed, judgeSlowdown(passesOf(mainline)), config.minRuns, mute.releasedAt
  );
}
