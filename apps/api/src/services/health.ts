// What the dashboard's home page shows: how many tests are in each state,
// which ones need attention and why. `HealthTally` and `dailyProblems` are
// pure; `getProjectHealth` reads the results. The Tests page and the page of one
// test are built from the same parts in `test-health.ts`.
//
// Like the verdict it is built on, this is read-only: it does not feed
// `flaky_tests`, quarantine or notifications.
import { stripVTControlCharacters } from 'node:util';
import { and, desc, eq, gte, inArray, isNotNull } from 'drizzle-orm';
import { db, flakyTests, projects, testResults, testRuns } from '../db';
import { ChangeTracker, type MuteState, type TestChanges } from './changes';
import { resolveProjectConfig } from './flakiness';
import { findStoppedSuites } from './suites';
import {
  DEFAULT_BRANCH,
  judgeTest,
  type TestVerdict,
  type Verdict,
  type VerdictConfig,
  type VerdictRow,
} from './verdict';
import { streamHistories, windowStart } from './window';

/** Most tests returned in `attention`; `attentionCounts` always covers them all. */
export const ATTENTION_CAP = 50;
/** Most results returned per test in `recent`. */
export const RECENT_RESULTS = 12;
/** Days in `daily`, today included. */
export const DAILY_DAYS = 14;
const ERROR_MAX_LENGTH = 300;

// The verdicts that ask somebody to act, most urgent first.
const ATTENTION_VERDICTS = ['broken', 'failing', 'flaky'] as const;
type AttentionVerdict = (typeof ATTENTION_VERDICTS)[number];
const URGENCY: readonly Verdict[] = [...ATTENTION_VERDICTS, 'insufficient-data', 'healthy'];

export interface AttentionTest extends TestVerdict {
  testName: string;
  verdict: AttentionVerdict;
  /** First failure of the current streak on the default branch, if there is one. */
  failingSince: Date | null;
  /** Latest results, oldest first. Default branch only unless the verdict is `flaky`. */
  recent: string[];
}

export interface HealthSummary {
  totalTests: number;
  counts: Record<Verdict, number>;
  /** Muted tests are left out of both `attention` and `attentionCounts`. */
  attentionCounts: Record<AttentionVerdict, number>;
  attention: AttentionTest[];
}

function isAttention(verdict: Verdict): verdict is AttentionVerdict {
  return (ATTENTION_VERDICTS as readonly Verdict[]).includes(verdict);
}

// Oldest first, failures before passes at the same instant: the order
// `judgeTest` reads a streak in.
export function byAge(a: VerdictRow, b: VerdictRow): number {
  return (
    a.createdAt.getTime() - b.createdAt.getTime() ||
    Number(b.status === 'failed') - Number(a.status === 'failed')
  );
}

const unstableShare = (t: TestVerdict) => (t.totalCommits > 0 ? t.unstableCommits / t.totalCommits : 0);

/** Sort order of two judged tests: most urgent first, then by name. */
export function byUrgency(
  a: { testName: string; judged: TestVerdict },
  b: { testName: string; judged: TestVerdict }
): number {
  const { verdict } = a.judged;
  return (
    URGENCY.indexOf(verdict) - URGENCY.indexOf(b.judged.verdict) ||
    (verdict === 'broken' || verdict === 'failing'
      ? b.judged.consecutiveFailures - a.judged.consecutiveFailures
      : 0) ||
    unstableShare(b.judged) - unstableShare(a.judged) ||
    a.testName.localeCompare(b.testName)
  );
}

/**
 * The results that explain a verdict. `rows` are those of one test.
 * `limit` is the most results returned in `recent`.
 */
export function explainVerdict(rows: VerdictRow[], judged: TestVerdict, defaultBranch: string, limit: number) {
  const all = rows.filter((row) => row.status !== 'skipped').sort(byAge);
  const mainline = all.filter((row) => row.branch === defaultBranch);
  // "Broken" and "failing" are judged on the default branch, so a pass on
  // another branch in this strip would contradict the verdict beside it.
  const shown = judged.verdict === 'flaky' || mainline.length === 0 ? all : mainline;
  return {
    /** First failure of the current streak on the default branch, if there is one. */
    failingSince:
      judged.consecutiveFailures > 0
        ? mainline[mainline.length - judged.consecutiveFailures].createdAt
        : null,
    /** Latest results, oldest first. */
    recent: shown.slice(-limit).map((row) => row.status),
  };
}

/** Judges tests one at a time, then lists the ones that need attention, worst first. */
export class HealthTally {
  private readonly counts: Record<Verdict, number> = {
    broken: 0, failing: 0, flaky: 0, healthy: 0, 'insufficient-data': 0,
  };
  private readonly attentionCounts: Record<AttentionVerdict, number> = { broken: 0, failing: 0, flaky: 0 };
  private readonly selected: { testName: string; judged: TestVerdict; test: AttentionTest }[] = [];
  private totalTests = 0;

  constructor(
    private readonly config: VerdictConfig,
    private readonly mutedNames: ReadonlySet<string>
  ) {}

  /** `rows` are all the results of this test. */
  add(testName: string, rows: VerdictRow[]): void {
    const judged = judgeTest(rows, this.config);
    if (!judged) return;
    this.totalTests++;
    this.counts[judged.verdict]++;
    const { verdict } = judged;
    if (!isAttention(verdict) || this.mutedNames.has(testName)) return;
    this.attentionCounts[verdict]++;
    const explained = explainVerdict(rows, judged, this.config.defaultBranch, RECENT_RESULTS);
    this.selected.push({ testName, judged, test: { testName, ...judged, verdict, ...explained } });
  }

  summary(): HealthSummary {
    const attention = this.selected.sort(byUrgency).slice(0, ATTENTION_CAP).map(({ test }) => test);
    return { totalTests: this.totalTests, counts: this.counts, attentionCounts: this.attentionCounts, attention };
  }
}

export interface DailyProblems {
  /** UTC day, `YYYY-MM-DD`. */
  date: string;
  runs: number;
  /** `null`, never `0`, on a day without runs: nothing is known about it. */
  failed: number | null;
  /** Tests that passed on retry. `null` on a day without runs. */
  retried: number | null;
}

/** Failures and passed-on-retry results per UTC day, `days` days ending on `now`. */
export function dailyProblems(
  runs: { createdAt: Date; failed: number | null; flaky: number | null }[],
  days: number,
  now: Date
): DailyProblems[] {
  const buckets = new Map<string, DailyProblems>();
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10);
    buckets.set(date, { date, runs: 0, failed: null, retried: null });
  }
  for (const run of runs) {
    const bucket = buckets.get(run.createdAt.toISOString().slice(0, 10));
    if (!bucket) continue;
    bucket.runs++;
    bucket.failed = (bucket.failed ?? 0) + (run.failed ?? 0);
    bucket.retried = (bucket.retried ?? 0) + (run.flaky ?? 0);
  }
  return [...buckets.values()];
}

/** The mute state of each tracked test, by name. */
export function muteStates(
  tracked: { testName: string; status: string | null; quarantineReleasedAt: Date | null }[]
): Map<string, MuteState> {
  return new Map(
    tracked.map((t) => [t.testName, { muted: t.status === 'ignored', releasedAt: t.quarantineReleasedAt }])
  );
}

/** How many tests got slower or stopped running, and the first name of each by alphabet. */
export function summarizeChanges(changes: ReadonlyMap<string, TestChanges>) {
  const summary = (kind: keyof TestChanges) => {
    const names = [...changes].filter(([, change]) => change[kind]).map(([name]) => name).sort();
    return { total: names.length, firstName: names[0] ?? null };
  };
  return { slower: summary('slowdown'), missing: summary('missing') };
}

/** The latest run ever received by a project, inside its window or not. */
export async function loadLastRunAt(projectId: string): Promise<Date | null> {
  const [run] = await db
    .select({ createdAt: testRuns.createdAt })
    .from(testRuns)
    .where(eq(testRuns.projectId, projectId))
    .orderBy(desc(testRuns.createdAt))
    .limit(1);
  return run?.createdAt ?? null;
}

/** First non-empty line of an error, without terminal colours. */
export function errorSummary(message: string): string | null {
  const plain = stripVTControlCharacters(message);
  const line = plain.split('\n').map((l) => l.trim()).find(Boolean);
  if (!line) return null;
  return line.length > ERROR_MAX_LENGTH ? `${line.slice(0, ERROR_MAX_LENGTH - 1)}…` : line;
}

export async function getProjectHealth(projectId: string) {
  const project = await db.query.projects.findFirst({ where: eq(projects.id, projectId) });
  if (!project) return null;

  const { windowDays, flakeThreshold, minRuns } = resolveProjectConfig(project);
  const defaultBranch = project.defaultBranch ?? DEFAULT_BRANCH;
  const now = new Date();
  const dailyCutoff = new Date(now.getTime() - DAILY_DAYS * 86_400_000);

  const [tracked, recentRuns, lastRunAt] = await Promise.all([
    db
      .select({
        id: flakyTests.id,
        testName: flakyTests.testName,
        status: flakyTests.status,
        quarantineReleasedAt: flakyTests.quarantineReleasedAt,
      })
      .from(flakyTests)
      .where(eq(flakyTests.projectId, projectId)),
    db
      .select({ createdAt: testRuns.createdAt, failed: testRuns.failed, flaky: testRuns.flaky })
      .from(testRuns)
      .where(and(eq(testRuns.projectId, projectId), gte(testRuns.createdAt, dailyCutoff))),
    loadLastRunAt(projectId),
  ]);

  const trackedByName = new Map(tracked.map((t) => [t.testName, t]));
  const mutedNames = tracked.filter((t) => t.status === 'ignored').map((t) => t.testName).sort();
  const start = windowStart(windowDays, now);
  const tally = new HealthTally({ defaultBranch, flakeThreshold, minRuns }, new Set(mutedNames));
  const tracker = new ChangeTracker({ defaultBranch, minRuns }, muteStates(tracked));
  const fileByName = new Map<string, string | null>();
  for await (const { testName, testFile, rows } of streamHistories(projectId, start)) {
    tally.add(testName, rows);
    tracker.add(testName, rows);
    fileByName.set(testName, testFile);
  }
  const summary = tally.summary();
  const changes = tracker.changes();
  const stopped = findStoppedSuites(tracker.runs(), minRuns);

  const names = summary.attention.map((t) => t.testName);
  const errors = names.length
    ? await db
        .selectDistinctOn([testResults.testName], {
          testName: testResults.testName,
          errorMessage: testResults.errorMessage,
        })
        .from(testResults)
        .innerJoin(testRuns, eq(testResults.testRunId, testRuns.id))
        .where(
          and(
            eq(testRuns.projectId, projectId),
            gte(testResults.createdAt, start),
            inArray(testResults.testName, names),
            isNotNull(testResults.errorMessage)
          )
        )
        .orderBy(testResults.testName, desc(testResults.createdAt))
    : [];
  const errorByName = new Map(errors.map((e) => [e.testName, e.errorMessage]));

  return {
    windowDays,
    minRuns,
    defaultBranch,
    lastRunAt,
    totalTests: summary.totalTests,
    counts: summary.counts,
    attentionCounts: summary.attentionCounts,
    attention: summary.attention.map((test) => ({
      ...test,
      lastError: errorSummary(errorByName.get(test.testName) ?? ''),
      flakyTestId: trackedByName.get(test.testName)?.id ?? null,
    })),
    muted: { total: mutedNames.length, firstName: mutedNames[0] ?? null },
    ...summarizeChanges(changes),
    stoppedSuites: stopped.map(({ firstTest, ...suite }) => ({ ...suite, firstTest, firstFile: fileByName.get(firstTest) ?? null })),
    daily: dailyProblems(recentRuns, DAILY_DAYS, now),
  };
}
