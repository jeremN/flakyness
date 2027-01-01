import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { BROKEN_AFTER, computeVerdicts, type VerdictConfig, type VerdictRow } from './verdict';

// Property-based tests: fast-check generates the histories. On a failure it
// prints a seed, a path and the smallest counterexample; pass the first two as
// `fc.assert(property, { seed, path })` to replay it, then keep the
// counterexample as a plain example in verdict.test.ts.
//
// Always `return` (or await) `fc.assert`: since fast-check 5 it is async even for
// a synchronous property, so a dropped promise lets a failing property pass.

// Few branches, commits and instants, so that collisions are common: several
// results on one commit, and several at the same instant (one run uploads all
// its results together, and can hold the same test name more than once).
const row: fc.Arbitrary<VerdictRow> = fc.record({
  testName: fc.constant('t'),
  status: fc.constantFrom('passed', 'failed', 'flaky', 'skipped'),
  branch: fc.constantFrom('main', 'develop', 'feat'),
  commitSha: fc.constantFrom('c1', 'c2', 'c3', 'c4', 'c5', 'c6'),
  createdAt: fc.integer({ min: 0, max: 12 }).map((minute) => new Date(Date.UTC(2026, 0, 1, 0, minute))),
});
const history = fc.array(row, { minLength: 1, maxLength: 20 });
const config: fc.Arbitrary<VerdictConfig> = fc.record({
  defaultBranch: fc.constantFrom('main', 'develop'),
  flakeThreshold: fc.double({ min: 0, max: 1, noNaN: true }),
  minRuns: fc.integer({ min: 1, max: 10 }),
});
const judge = (rows: VerdictRow[], cfg: VerdictConfig) => computeVerdicts(rows, cfg).get('t');
const ran = (rows: VerdictRow[]) => rows.filter((r) => r.status !== 'skipped');

describe('computeVerdicts properties', () => {
  it('does not depend on the order of the rows', () => {
    const shuffled = history.chain((rows) =>
      fc.tuple(fc.constant(rows), fc.shuffledSubarray(rows, { minLength: rows.length }))
    );
    return fc.assert(
      fc.property(shuffled, config, ([rows, other], cfg) => {
        expect(judge(other, cfg)).toEqual(judge(rows, cfg));
      })
    );
  });

  it('calls a test that never failed or needed a retry healthy, once it has enough runs', () => {
    return fc.assert(
      fc.property(history, config, (rows, cfg) => {
        const passing = rows.map((r) => ({ ...r, status: 'passed' }));
        expect(judge(passing, cfg)?.verdict).toBe(
          passing.length >= cfg.minRuns ? 'healthy' : 'insufficient-data'
        );
      })
    );
  });

  it('calls any test broken once it keeps failing on the default branch', () => {
    return fc.assert(
      fc.property(history, config, (rows, cfg) => {
        // Enough failures to satisfy minRuns on their own, after everything else.
        const failures = Array.from({ length: Math.max(BROKEN_AFTER, cfg.minRuns) }, (_, i) => ({
          testName: 't',
          status: 'failed',
          branch: cfg.defaultBranch,
          commitSha: `late${i}`,
          createdAt: new Date(Date.UTC(2026, 0, 2, 0, i)),
        }));
        expect(judge([...rows, ...failures], cfg)?.verdict).toBe('broken');
      })
    );
  });

  it('never calls a test broken from results outside the default branch', () => {
    return fc.assert(
      fc.property(history, config, (rows, cfg) => {
        const elsewhere = rows.map((r) => ({ ...r, branch: 'feat' }));
        expect(['broken', 'failing']).not.toContain(judge(elsewhere, cfg)?.verdict);
      })
    );
  });

  it('ignores skipped results', () => {
    return fc.assert(
      fc.property(history, config, (rows, cfg) => {
        expect(judge(rows, cfg)).toEqual(judge(ran(rows), cfg));
      })
    );
  });

  it('never makes a test flaky by raising the threshold', () => {
    return fc.assert(
      fc.property(history, config, fc.double({ min: 0, max: 1, noNaN: true }), (rows, cfg, other) => {
        const [low, high] = [cfg.flakeThreshold, other].sort((a, b) => a - b);
        fc.pre(judge(rows, { ...cfg, flakeThreshold: high })?.verdict === 'flaky');
        expect(judge(rows, { ...cfg, flakeThreshold: low })?.verdict).toBe('flaky');
      })
    );
  });
});
