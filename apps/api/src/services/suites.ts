// A whole suite that stopped being sent: a broken upload, or a job removed by
// mistake. No later run of the suite says so, and its tests keep their last
// verdict until they leave the window. Pure, and read-only like `changes.ts`.
import { countShared, SAME_SUITE_SHARE, type Run } from './changes';

/** Shortest silence that counts. A weekend without a push is not one. */
export const SILENCE_MIN_MS = 3 * 86_400_000;
/** A silence must be this many times longer than the longest one before it. */
export const SILENCE_GAP_RATIO = 1.5;

export interface StoppedSuite {
  lastRunId: string;
  lastRunAt: Date;
  /** Tests in its last run. */
  tests: number;
  /** First test of its last run by alphabet, to recognise the suite. */
  firstTest: string;
}

interface Suite {
  tests: Set<string>;
  /** Oldest first. */
  runs: Run[];
}

/**
 * Gather the runs of each suite. A report does not name its suite, so a run
 * belongs to one when half of the smaller of the two is shared: a run cut short
 * counts, and so does one shard of a suite that used to be sent whole. A run
 * that covers several suites joins them, as when shards are merged.
 */
function groupSuites(runs: Run[]): Suite[] {
  let suites: Suite[] = [];
  for (const run of runs) {
    const matches = suites.filter(
      (suite) => countShared(suite.tests, run.tests) >= Math.min(suite.tests.size, run.tests.size) * SAME_SUITE_SHARE
    );
    const [suite = { tests: new Set<string>(), runs: [] }, ...others] = matches;
    for (const other of others) {
      for (const name of other.tests) suite.tests.add(name);
      suite.runs.push(...other.runs);
    }
    if (others.length > 0) suite.runs.sort((a, b) => a.at.getTime() - b.at.getTime());
    for (const name of run.tests) suite.tests.add(name);
    suite.runs.push(run);
    if (matches.length === 0) suites.push(suite);
    else if (others.length > 0) suites = suites.filter((s) => !others.includes(s));
  }
  return suites;
}

/**
 * The suites that stopped arriving while the project kept sending others,
 * largest first. `runs` are those of the default branch, oldest first.
 *
 * The silence is measured up to the latest run of the project, not up to now:
 * when nothing arrives at all, a quiet week and a broken upload look the same.
 */
export function findStoppedSuites(runs: Run[], minRuns: number): StoppedSuite[] {
  const latest = runs[runs.length - 1];
  const stopped: StoppedSuite[] = [];
  for (const suite of groupSuites(runs)) {
    if (suite.runs.length < Math.max(minRuns, 2)) continue;
    const last = suite.runs[suite.runs.length - 1];
    let longestGap = 0;
    for (let i = 1; i < suite.runs.length; i++) {
      longestGap = Math.max(longestGap, suite.runs[i].at.getTime() - suite.runs[i - 1].at.getTime());
    }
    const silence = latest.at.getTime() - last.at.getTime();
    if (silence < SILENCE_MIN_MS || silence <= longestGap * SILENCE_GAP_RATIO) continue;
    let firstTest = '';
    for (const name of last.tests) if (firstTest === '' || name < firstTest) firstTest = name;
    stopped.push({ lastRunId: last.id, lastRunAt: last.at, tests: last.tests.size, firstTest });
  }
  return stopped.sort((a, b) => b.tests - a.tests);
}
