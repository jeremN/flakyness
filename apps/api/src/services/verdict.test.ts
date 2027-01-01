import { describe, it, expect } from 'vitest';
import { computeVerdicts, type VerdictConfig, type VerdictRow } from './verdict';

const config: VerdictConfig = { defaultBranch: 'main', flakeThreshold: 0.05, minRuns: 3 };

/**
 * One result per step, oldest first: P passed, F failed, R passed on retry,
 * S skipped. Each step is its own commit unless `commit` pins one.
 */
function history(steps: string, opts: { branch?: string; commit?: string; from?: number } = {}): VerdictRow[] {
  const status: Record<string, string> = { P: 'passed', F: 'failed', R: 'flaky', S: 'skipped' };
  const from = opts.from ?? 0;
  return [...steps].map((step, i) => ({
    testName: 't',
    status: status[step],
    branch: opts.branch ?? 'main',
    commitSha: opts.commit ?? `c${from + i}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, from + i)),
  }));
}

const judge = (rows: VerdictRow[], over: Partial<VerdictConfig> = {}) =>
  computeVerdicts(rows, { ...config, ...over }).get('t');

describe('computeVerdicts', () => {
  it('calls a test that always passes healthy', () => {
    expect(judge(history('PPPPP'))).toEqual({
      verdict: 'healthy', unstableCommits: 0, totalCommits: 5, consecutiveFailures: 0,
    });
  });

  it('calls a test that fails every run broken, not flaky', () => {
    expect(judge(history('FFFFF'))).toMatchObject({
      verdict: 'broken', unstableCommits: 0, consecutiveFailures: 5,
    });
  });

  it('needs 3 failures in a row to call it broken; before that it is failing', () => {
    expect(judge(history('PPPFF'))?.verdict).toBe('failing');
    expect(judge(history('PPPFFF'))?.verdict).toBe('broken');
  });

  it('calls a pass on retry flaky', () => {
    expect(judge(history('PPPR'))).toMatchObject({ verdict: 'flaky', unstableCommits: 1, totalCommits: 4 });
  });

  it('calls a pass and a failure on the same commit flaky, on any branch', () => {
    const rows = [...history('PPP'), ...history('FP', { branch: 'feat', commit: 'same', from: 10 })];
    expect(judge(rows)).toMatchObject({ verdict: 'flaky', unstableCommits: 1, totalCommits: 4 });
  });

  it('does not call one break and its fix flaky', () => {
    expect(judge(history('PPFFPP'))).toMatchObject({ verdict: 'healthy', unstableCommits: 0 });
  });

  it('calls a test that breaks and recovers twice flaky', () => {
    expect(judge(history('PFPFP'))).toMatchObject({ verdict: 'flaky', unstableCommits: 0 });
  });

  it('prefers broken over flaky when an unstable test now fails every time', () => {
    expect(judge(history('RPRFFF'))?.verdict).toBe('broken');
  });

  it('lets a pass on retry end a failure streak', () => {
    expect(judge(history('FFFR'))).toMatchObject({ verdict: 'flaky', consecutiveFailures: 0 });
  });

  it('applies the threshold to the share of unstable commits, inclusive', () => {
    expect(judge(history('RPPP'), { flakeThreshold: 0.25 })?.verdict).toBe('flaky');
    expect(judge(history('RPPP'), { flakeThreshold: 0.26 })?.verdict).toBe('healthy');
  });

  it('does not call a stable test flaky at threshold 0', () => {
    expect(judge(history('PPP'), { flakeThreshold: 0 })?.verdict).toBe('healthy');
  });

  it('ignores feature-branch failures when the default branch passes', () => {
    const rows = [...history('PPP'), ...history('FFFF', { branch: 'feat', from: 10 })];
    expect(judge(rows)).toMatchObject({ verdict: 'healthy', consecutiveFailures: 0 });
  });

  it('does not judge failures seen only outside the default branch', () => {
    expect(judge(history('FFFF', { branch: 'feat' }))?.verdict).toBe('insufficient-data');
    expect(judge(history('PPPP', { branch: 'feat' }))?.verdict).toBe('healthy');
  });

  it('reads the default branch from the config', () => {
    const rows = history('FFF', { branch: 'develop' });
    expect(judge(rows, { defaultBranch: 'develop' })?.verdict).toBe('broken');
  });

  it('needs minRuns results, skipped ones excluded', () => {
    expect(judge(history('FF'))?.verdict).toBe('insufficient-data');
    expect(judge(history('PPS'))?.verdict).toBe('insufficient-data');
    expect(judge(history('PSPP'))).toMatchObject({ verdict: 'healthy', totalCommits: 3 });
  });

  it('leaves out a test that was only skipped', () => {
    expect(judge(history('SSS'))).toBeUndefined();
  });

  it('does not depend on row order', () => {
    expect(judge(history('PPPFFF').reverse())?.verdict).toBe('broken');
    expect(judge(history('FFFPPP').reverse())?.verdict).toBe('healthy');
  });

  it('lets a pass end the streak of its own upload, in either row order', () => {
    const at = (rows: VerdictRow[]) => rows.map((row) => ({ ...row, createdAt: new Date(0) }));
    const upload = at(history('FFFP', { commit: 'same' }));
    expect(judge(upload)).toMatchObject({ verdict: 'flaky', consecutiveFailures: 0 });
    expect(judge(upload.reverse())).toMatchObject({ verdict: 'flaky', consecutiveFailures: 0 });
  });

  it('keeps tests separate', () => {
    const other = history('FFF').map((row) => ({ ...row, testName: 'u' }));
    const verdicts = computeVerdicts([...history('PPP'), ...other], config);
    expect([...verdicts].map(([name, v]) => [name, v.verdict])).toEqual([['t', 'healthy'], ['u', 'broken']]);
  });
});
