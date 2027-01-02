// Test health verdict. Pure, no I/O.
//
// `computeFlakiness` (flakiness.ts) divides every non-passing result by the
// total, so a test that fails on every run reads as "100% flaky", and a
// failure on a work-in-progress branch counts the same as one on main. This
// module answers a different question: is the test unstable, or is it broken?
//
// It is reported next to the flake rate by `GET /projects/:id/analysis`, and
// auto-quarantine mutes a test only if it is `flaky` here. It does not feed
// `flaky_tests`, which follows the flake rate.

/** Branch whose history decides "broken" when a project sets none. */
export const DEFAULT_BRANCH = 'main';

/** Failures in a row on the default branch before a test is called broken. */
export const BROKEN_AFTER = 3;

/** Separate break-then-recover episodes on the default branch that prove instability. */
export const UNSTABLE_RECOVERIES = 2;

export type Verdict =
  /** No sign of instability, and the latest default-branch result (if any) passed. */
  | 'healthy'
  /** Passed and failed without a code change, or keeps breaking and recovering. */
  | 'flaky'
  /** Failed its latest `BROKEN_AFTER` results on the default branch. */
  | 'broken'
  /** Latest default-branch result failed, too recently to call it broken. */
  | 'failing'
  /** Too few results, or failures seen only outside the default branch. */
  | 'insufficient-data';

export interface VerdictRow {
  testName: string;
  status: string;
  branch: string;
  commitSha: string;
  createdAt: Date;
}

export interface TestVerdict {
  verdict: Verdict;
  /** Commits where the test passed on retry, or both passed and failed. */
  unstableCommits: number;
  /** Commits with at least one result that was not skipped. */
  totalCommits: number;
  /** Failures in a row on the default branch, counted back from the latest result. */
  consecutiveFailures: number;
}

export interface VerdictConfig {
  defaultBranch: string;
  /** Share of unstable commits (0-1) from which a test is flaky. */
  flakeThreshold: number;
  minRuns: number;
}

interface CommitOutcome {
  passed: boolean;
  failed: boolean;
  flaky: boolean;
}

/**
 * Judge one test from all its results, in any order. `null` when it never ran:
 * a skipped test is evidence of nothing.
 */
export function judgeTest(results: VerdictRow[], config: VerdictConfig): TestVerdict | null {
  const rows = results.filter((row) => row.status === 'passed' || row.status === 'failed' || row.status === 'flaky');
  if (rows.length === 0) return null;

  const commits = new Map<string, CommitOutcome>();
  for (const row of rows) {
    const outcome = commits.get(row.commitSha) ?? { passed: false, failed: false, flaky: false };
    if (row.status === 'passed') outcome.passed = true;
    else if (row.status === 'failed') outcome.failed = true;
    else outcome.flaky = true;
    commits.set(row.commitSha, outcome);
  }
  const totalCommits = commits.size;
  const unstableCommits = [...commits.values()].filter((o) => o.flaky || (o.passed && o.failed)).length;

  // Oldest first. A `flaky` result ended green, so it breaks a failure streak.
  // One upload stores all its results at the same instant and can hold the same
  // test twice (`--repeat-each`): failures go first there, so that a pass in
  // the same upload always breaks the streak, whatever the row order.
  const mainline = rows
    .filter((row) => row.branch === config.defaultBranch)
    .sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        Number(b.status === 'failed') - Number(a.status === 'failed')
    );
  let consecutiveFailures = 0;
  let recoveries = 0;
  for (const row of mainline) {
    if (row.status === 'failed') {
      consecutiveFailures++;
    } else {
      if (consecutiveFailures > 0) recoveries++;
      consecutiveFailures = 0;
    }
  }

  const evidence = { unstableCommits, totalCommits, consecutiveFailures };
  if (rows.length < config.minRuns) return { verdict: 'insufficient-data', ...evidence };
  // Before `flaky`: a test that was unstable and now fails every time is broken.
  if (consecutiveFailures >= BROKEN_AFTER) return { verdict: 'broken', ...evidence };
  const unstable = unstableCommits > 0 && unstableCommits / totalCommits >= config.flakeThreshold;
  if (unstable || recoveries >= UNSTABLE_RECOVERIES) return { verdict: 'flaky', ...evidence };
  if (consecutiveFailures > 0) return { verdict: 'failing', ...evidence };
  // Never seen on the default branch and failing elsewhere: work in progress
  // or a real problem, the data cannot tell.
  if (mainline.length === 0 && rows.some((row) => row.status === 'failed')) {
    return { verdict: 'insufficient-data', ...evidence };
  }
  return { verdict: 'healthy', ...evidence };
}
