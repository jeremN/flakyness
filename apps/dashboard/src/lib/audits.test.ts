import { describe, expect, it } from 'vitest';
import type { AuditDetail, AuditRegression, AuditResult } from '../app.d';
import {
  auditHeadline, branchToShow, commonOrigin, comparedWith, issueFindings, loadsLabel, pageLabel, pageScores, points,
  regressionFindings, scoreChange, scoreLook,
} from './audits';

const A = 'https://x.test/a';
const B = 'https://x.test/b';
type Run = AuditDetail['run'];
const run = (over: Partial<Run> = {}) => ({ branch: 'main', pageCount: 2, failedPages: 0, pageErrors: null, ...over }) as Run;
const dropped = (url: string, device = 'mobile', current = 0.5): AuditRegression =>
  ({ kind: 'score', url, device, category: 'perf', previous: 1, current });
const result = (url: string, over: Partial<AuditResult> = {}): AuditResult =>
  ({ url, device: 'mobile', category: 'a11y', score: '1.0000', metrics: null, issues: [], ...over });

it('shows the default branch, or the latest audited one without it', () => {
  expect(branchToShow({ branches: ['dev', 'main'], defaultBranch: 'main' })).toBe('main');
  expect(branchToShow({ branches: ['dev', 'old'], defaultBranch: 'main' })).toBe('dev');
  expect(branchToShow({ branches: [], defaultBranch: 'main' })).toBeNull();
});

describe('scores', () => {
  it('gives 100 only to a perfect score', () => {
    expect([1, 0.9999, 0.895, 0].map(points)).toEqual([100, 99, 90, 0]);
  });

  it.each([[0.9, 'Good'], [0.89, 'To improve'], [0.5, 'To improve'], [0.49, 'Poor'], [0, 'Poor'], [null, 'Not measured']])(
    '%s is %s', (score, label) => expect(scoreLook(score).label).toBe(label)
  );

  it('says how a score moved, and nothing when one is unknown', () => {
    expect(scoreChange(0.9, 0.94)).toBe('4 points lower than the previous audit');
    expect(scoreChange(0.95, 0.94)).toBe('1 point higher than the previous audit');
    expect(scoreChange(0.5, 0.5)).toBe('Same as the previous audit');
    expect([scoreChange(null, 0.5), scoreChange(0.5, null), scoreChange(0.5, undefined)]).toEqual([null, null, null]);
  });
});

describe('auditHeadline', () => {
  const headline = (over: Partial<Run>, regressions: AuditRegression[] = [], previousRunId: string | null = 'a0') =>
    auditHeadline({ run: run(over), regressions, previousRunId });
  const pageErrors = [{ url: B, device: 'mobile', error: 'x' }, { url: B, device: 'desktop', error: 'x' }];

  it('counts pages, not devices', () => {
    expect(headline({}, [dropped(A), dropped(A, 'desktop')])).toBe('1 page got worse');
    expect(headline({ failedPages: 2, pageCount: 4, pageErrors }, [dropped(A)])).toBe('1 page got worse, 1 did not load');
  });

  // A page that did not load is not compared, so "nothing got worse" would mislead.
  it('never says all is well when a page did not load', () => {
    expect(headline({ failedPages: 2, pageCount: 4, pageErrors })).toBe('1 page did not load');
    expect(headline({ failedPages: 2, pageErrors })).toBe('No page could be loaded');
  });

  it('tells a first audit from one without regression', () => {
    expect(headline({})).toBe('Nothing got worse');
    expect(headline({}, [], null)).toBe('First audit on main');
    expect(comparedWith({ run: run(), previousRunId: null })).toBe('There is no earlier audit on main to compare with');
    expect(comparedWith({ run: run(), previousRunId: 'a0' })).toBe('Compared with the previous audit on main');
  });
});

it('shortens addresses only when they share a site', () => {
  expect(commonOrigin([A, B])).toBe('https://x.test');
  expect(commonOrigin([A, 'https://y.test/'])).toBeNull();
  expect(commonOrigin(['data:text/html,x'])).toBeNull();
  expect(commonOrigin([])).toBeNull();
  expect(pageLabel(`${A}?p=1`, 'https://x.test')).toBe('/a?p=1');
  expect(pageLabel(A, null)).toBe(A);
});

it('loadsLabel', () => {
  expect(loadsLabel({ pageCount: 1, failedPages: 0 })).toBe('1 page load');
  expect(loadsLabel({ pageCount: 8, failedPages: 2 })).toBe('8 page loads, 2 failed');
});

describe('regressionFindings', () => {
  it('groups by problem, and joins the devices that saw the same', () => {
    const [finding, ...rest] = regressionFindings([dropped(A), dropped(A, 'desktop'), dropped(B, 'mobile', 0.25)]);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      title: 'Performance score dropped', summary: 'Performance, on 2 pages', look: { label: 'Lower score' },
      places: [
        { url: A, devices: ['mobile', 'desktop'], detail: 'from 100 to 50' },
        { url: B, devices: ['mobile'], detail: 'from 100 to 25' },
      ],
    });
  });

  it('words new issues and metrics', () => {
    const at = { url: A, device: 'mobile' };
    const findings = regressionFindings([
      { ...at, kind: 'new_issue', category: 'a11y', issueId: 'label', severity: 'critical', message: 'Needs a label' },
      { ...at, kind: 'metric', category: 'perf', metric: 'lcp', previous: 2100, current: 2900 },
      { ...at, kind: 'metric', category: 'perf', metric: 'cls', previous: 0.01, current: 0.12345 },
      { ...at, kind: 'metric', category: 'perf', metric: 'inp', previous: 100, current: 300 },
    ]);
    expect(findings.map(({ title, look, places }) => [title, look.label, places[0].detail])).toEqual([
      ['Needs a label', 'New, critical', ''],
      ['Largest Contentful Paint got worse', 'Slower', 'from 2.1s to 2.9s'],
      ['Cumulative Layout Shift got worse', 'Less stable', 'from 0.01 to 0.123'],
      ['inp got worse', 'Slower', 'from 100ms to 300ms'],
    ]);
  });
});

describe('issueFindings', () => {
  it('puts the most severe first, then the most widespread', () => {
    const issue = (id: string, severity: 'serious' | 'minor' | 'info') => ({ id, severity, message: id });
    const findings = issueFindings([
      result(A, { issues: [issue('note', 'info'), issue('one', 'serious'), issue('two', 'serious')] }),
      result(B, { issues: [issue('two', 'serious'), issue('small', 'minor')] }),
    ]);
    expect(findings.map((finding) => finding.title)).toEqual(['two', 'one', 'small', 'note']);
  });

  it('keeps the wording of each page when it differs', () => {
    const title = (n: number, count?: number) => ({ id: 'title-length', severity: 'minor' as const, message: `Title is ${n}`, count });
    const [finding] = issueFindings([
      result(A, { category: 'seo', issues: [title(3, 1)] }), result(B, { category: 'seo', issues: [title(90, 2)] }),
    ]);
    expect(finding.title).toBe('Title length');
    expect(finding.places.map((place) => place.detail)).toEqual(['Title is 3, 1 element', 'Title is 90, 2 elements']);
  });

  it('spells out a measure', () => {
    const lcp = (ms: number) => [{ id: 'lcp-needs-improvement', severity: 'moderate' as const, message: `${ms}` }];
    const [finding] = issueFindings([result(A, { issues: lcp(1) }), result(B, { issues: lcp(2) })]);
    expect(finding.title).toBe('Largest Contentful Paint: needs improvement');
  });

  it('does not mix two categories that use the same id', () => {
    const issues = [{ id: 'audit-error', severity: 'info' as const, message: 'Check failed' }];
    expect(issueFindings([result(A, { issues }), result(A, { category: 'seo', issues })])).toHaveLength(2);
  });
});

it('pageScores lists pages that did not load, then the worst score first', () => {
  const lines = pageScores({
    run: run({ pageErrors: [{ url: 'https://x.test/down', device: 'mobile', error: 'refused' }] }),
    results: [
      result(A), result(A, { category: 'perf', score: '0.8000', metrics: { ttfb: 90, lcp: 2900, other: 1 } }),
      result(B, { score: '0.2000' }), result(B, { category: 'seo', score: null }),
    ],
  });
  expect(lines.map(({ url, error, scores, metrics }) => [url, error, Object.values(scores), metrics])).toEqual([
    ['https://x.test/down', 'refused', [null, null, null], ''],
    [B, null, [0.2, null, null], ''],
    [A, null, [1, null, 0.8], 'LCP 2.9s, TTFB 90ms'],
  ]);
});
