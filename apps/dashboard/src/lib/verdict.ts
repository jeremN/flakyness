import type { TestAnalysis, Verdict } from '../app.d';

// `flaky` reads "Unstable" so it cannot be mistaken for the "Flaky" badge next
// to the test name, which comes from the flake rate.
const VERDICTS: Record<Verdict, { label: string; badge: string }> = {
  broken: { label: 'Broken', badge: 'badge-red' },
  failing: { label: 'Failing', badge: 'badge-red' },
  flaky: { label: 'Unstable', badge: 'badge-orange' },
  healthy: { label: 'Healthy', badge: 'badge-green' },
  'insufficient-data': { label: 'Not enough data', badge: 'badge-gray' },
};

export function verdictLabel(verdict: Verdict): string {
  return VERDICTS[verdict].label;
}

export function verdictBadgeClass(verdict: Verdict): string {
  return VERDICTS[verdict].badge;
}

/** Why a test got its verdict; empty when the label says it all. */
export function verdictReason(
  test: Pick<TestAnalysis, 'verdict' | 'unstableCommits' | 'totalCommits' | 'consecutiveFailures'>,
  defaultBranch: string
): string {
  switch (test.verdict) {
    case 'broken':
      return `Last ${test.consecutiveFailures} results on ${defaultBranch} failed`;
    case 'failing':
      return `Latest result on ${defaultBranch} failed`;
    case 'flaky':
      return test.unstableCommits > 0
        ? `Mixed results on ${test.unstableCommits} of ${test.totalCommits} commits`
        : `Keeps breaking and recovering on ${defaultBranch}`;
    case 'insufficient-data':
      return `Failed only outside ${defaultBranch}`;
    case 'healthy':
      return '';
  }
}

/** "1 Broken · 2 Unstable · 9 Healthy", worst first, absent verdicts left out. */
export function verdictSummary(tests: Pick<TestAnalysis, 'verdict'>[]): string {
  return (Object.keys(VERDICTS) as Verdict[])
    .map((verdict) => ({ verdict, count: tests.filter((t) => t.verdict === verdict).length }))
    .filter(({ count }) => count > 0)
    .map(({ verdict, count }) => `${count} ${verdictLabel(verdict)}`)
    .join(' · ');
}
