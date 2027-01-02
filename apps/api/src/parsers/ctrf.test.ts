import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dispatchReport } from './registry';
import type { ParsedReport } from './types';

// Each fixture, except edge-cases, is the untouched output of a real reporter,
// run on a small suite with a passing, a failing, a skipped and (where the tool
// retries) a flaky test.
const FIXTURES = join(__dirname, '../../fixtures/ctrf');
const fixture = (name: string) => readFileSync(join(FIXTURES, `${name}.json`), 'utf-8');
const expectedFailures: Record<string, string[]> = JSON.parse(
  readFileSync(join(FIXTURES, '../ctrf-failures.json'), 'utf-8')
);

function parse(body: string): ParsedReport {
  const result = dispatchReport(body);
  if (!result.ok) throw new Error(JSON.stringify(result));
  expect(result.parser).toBe('CTRF');
  return result.report;
}
const write = (...tests: object[]) =>
  JSON.stringify({ reportFormat: 'CTRF', specVersion: '0.0.0', results: { tests } });
const one = (test: object) => parse(write({ name: 'a', status: 'passed', duration: 1, ...test })).results[0];
const statuses = (report: ParsedReport) => report.results.map((r) => [r.testName, r.status]);

describe('reports of real reporters', () => {
  it('reads Jest', () => {
    const report = parse(fixture('jest'));
    expect(statuses(report)).toEqual([
      ['Cart total adds prices', 'passed'],
      ['Cart total is flaky', 'flaky'],
      ['Cart total always fails', 'failed'],
      ['Cart total skipped one', 'skipped'],
      ['Cart total later', 'skipped'],
      ['top level', 'passed'],
    ]);
    expect(report).toMatchObject({ totalTests: 6, durationMs: 3, passed: 2, flaky: 1, failed: 1, skipped: 2 });
    expect(report.startedAt?.toISOString()).toBe('2027-01-02T13:42:27.513Z');
    expect(report.finishedAt?.toISOString()).toBe('2027-01-02T13:42:27.699Z');
    expect(report.results[1].retryCount).toBe(1);
    const failed = report.results[2];
    expect(failed.retryCount).toBe(2);
    expect(failed.errorMessage).toContain('expect(received).toBe(expected)');
    expect(failed.failureDetail?.errors.at(-1)?.stack).toContain('cart.test.js');
  });

  it('reads Mocha', () => {
    expect(statuses(parse(fixture('mocha')))).toEqual([
      ['Cart total adds prices', 'passed'],
      ['Cart total is flaky', 'flaky'],
      ['Cart total always fails', 'failed'],
      ['Cart total skipped one', 'skipped'],
      ['Cart total pending', 'skipped'],
    ]);
  });

  it('reads Vitest, with a suite in one string, decimal durations and no list of attempts', () => {
    const report = parse(fixture('vitest-community'));
    expect(statuses(report)).toEqual([
      ['Cart > total > adds prices', 'passed'],
      ['Cart > total > is flaky', 'flaky'],
      ['Cart > total > always fails', 'failed'],
      ['Cart > total > skipped one', 'skipped'],
      ['Cart > total > later', 'skipped'],
      ['top level', 'passed'],
    ]);
    expect(report.results[1]).toMatchObject({ retryCount: 1, durationMs: 2 });
  });

  it('reads Go, and tells apart the same test name in two packages', () => {
    const report = parse(fixture('go'));
    expect(report).toMatchObject({ totalTests: 10, passed: 4, failed: 4, skipped: 2 });
    expect(new Set(report.results.map((r) => r.testName)).size).toBe(10);
    expect(report.results[2]).toMatchObject({
      testName: 'example.com/shop/a › TestTable/bad',
      testFile: 'a/x_test.go',
      errorMessage: expect.stringContaining('boom'),
    });
  });

  it('reads .NET, from Microsoft.Testing.Platform', () => {
    expect(statuses(parse(fixture('dotnet-mstest')))).toEqual([
      ['Shop.Tests › CartTests › AddsPrices', 'passed'],
      ['Shop.Tests › CartTests › AlwaysFails', 'failed'],
      ['Shop.Tests › CartTests › Skipped', 'skipped'],
      ['Shop.Tests › CartTests › Rows (1)', 'passed'],
      ['Shop.Tests › CartTests › Rows (2)', 'passed'],
      ['Shop.Tests › CartTests › Maybe', 'skipped'],
    ]);
  });

  it('reads .NET, from the CTRF reporter of xUnit results', () => {
    expect(statuses(parse(fixture('dotnet-xunit')))).toEqual([
      ['Shop.Tests.CartTests.Rows(a: 1)', 'passed'],
      ['Shop.Tests.CartTests.AddsPrices', 'passed'],
      ['Shop.Tests.CartTests.S', 'skipped'],
      ['Shop.Tests.CartTests.Fails', 'failed'],
    ]);
  });

  // action-partition.test.ts checks the names of the PR comment against the same file.
  it.each(Object.entries(expectedFailures))('names the failures as expected: %s', (name, expected) => {
    const failures = parse(fixture(name)).results.filter((r) => r.status === 'failed');
    expect(failures.map((r) => r.testName).sort()).toEqual([...expected].sort());
  });
});

describe('names and files', () => {
  it.each([
    ['leaves out the suite that is the file', { suite: ['a.spec.ts', 'Cart'], filePath: 'e2e/a.spec.ts' }, 'Cart › a'],
    ['keeps a suite that only ends like the file', { suite: ['spec.ts'], filePath: 'a.spec.ts' }, 'spec.ts › a'],
    ['adds a suite the name only starts like', { name: 'Cartography', suite: ['Cart'] }, 'Cart › Cartography'],
    ['keeps a suite named like its test', { suite: ['a'] }, 'a › a'],
    ['reads a suite given as a string', { suite: 'Cart' }, 'Cart › a'],
    ['keeps a fully qualified name', { name: 'x.Shop.Cart.a', suite: ['Shop', 'Cart'] }, 'x.Shop.Cart.a'],
    ['ignores a suite of the wrong type', { suite: 3 }, 'a'],
  ])('%s', (_, test, expected) => {
    expect(one(test).testName).toBe(expected);
  });

  it.each([
    ['/home/runner/work/shop/shop/src/a.test.ts', 'src/a.test.ts'],
    ['/Users/runner/work/shop/shop/src/a.test.ts', 'src/a.test.ts'],
    ['/__w/shop/shop/src/a.test.ts', 'src/a.test.ts'],
    ['D:\\a\\shop\\shop\\src\\a.test.ts', 'src/a.test.ts'],
    ['/home/runner/work/shop/other/a.test.ts', '/home/runner/work/shop/other/a.test.ts'],
    ['/srv/app/a.test.ts', '/srv/app/a.test.ts'],
    ['/mnt/home/runner/work/shop/shop/a.test.ts', '/mnt/home/runner/work/shop/shop/a.test.ts'],
  ])('reads the file %s as %s', (filePath, expected) => {
    expect(one({ filePath }).testFile).toBe(expected);
  });

  it('cuts long names and files', () => {
    const long = 'x'.repeat(600);
    const result = one({ name: long, filePath: long });
    expect(result.testName).toHaveLength(500);
    expect(result.testFile).toHaveLength(500);
  });
});

describe('status', () => {
  it.each([
    ['passed after a failed attempt', { retries: 1, retryAttempts: [{ attempt: 1, status: 'failed' }] }, 'flaky'],
    ['passed after a skipped attempt', { retryAttempts: [{ attempt: 1, status: 'skipped' }] }, 'passed'],
    ['failed but marked flaky', { status: 'failed', flaky: true }, 'failed'],
    ['pending', { status: 'pending' }, 'skipped'],
    ['other', { status: 'other' }, 'skipped'],
    ['other, for a timeout', { status: 'other', rawStatus: 'Timeout' }, 'failed'],
    ['other, for a status that only contains a failure', { status: 'other', rawStatus: 'no error yet' }, 'skipped'],
    ['skipped, whatever its raw status', { status: 'skipped', rawStatus: 'error' }, 'skipped'],
  ])('%s', (_, test, expected) => {
    expect(one(test).status).toBe(expected);
  });
});

describe('details', () => {
  it('adds up the durations of the attempts, and keeps the first error as the message', () => {
    const result = one({
      duration: 5,
      retryAttempts: [
        { attempt: 1, status: 'failed', duration: 10, message: 'first', trace: 'at a', snippet: '> 1', stdout: ['1', '2'] },
        { attempt: 2, status: 'failed', duration: 20, message: 'second', stderr: ['oops', 'again'] },
      ],
      attachments: [{ name: 'shot', contentType: 'image/png', path: 'shot.png', body: 'base64' }],
    });
    expect(result).toMatchObject({ status: 'flaky', retryCount: 2, durationMs: 35, errorMessage: 'first' });
    expect(result.failureDetail).toEqual({
      errors: [{ message: 'first', stack: 'at a', snippet: '> 1' }, { message: 'second' }],
      stdout: '1\n2',
      stderr: 'oops\nagain',
      attachments: [{ name: 'shot', contentType: 'image/png', path: 'shot.png' }],
    });
  });

  it('falls back to the trace when there is no message', () => {
    expect(one({ status: 'failed', trace: 'at a' }).errorMessage).toBe('at a');
  });

  it('keeps no detail for a test that passed or was skipped', () => {
    for (const status of ['passed', 'skipped']) {
      expect(one({ status, message: 'why', stdout: ['log'] })).toMatchObject({ errorMessage: null, failureDetail: null });
    }
  });

  it('keeps no detail for a failure that says nothing', () => {
    expect(one({ status: 'failed' }).failureDetail).toBeNull();
  });

  it('keeps the names of attachments alone', () => {
    expect(one({ status: 'failed', attachments: [{ name: 'log' }] }).failureDetail).toEqual({
      errors: [],
      attachments: [{ name: 'log', contentType: '' }],
    });
    expect(one({ status: 'failed', message: 'm' }).failureDetail).toEqual({ errors: [{ message: 'm' }] });
  });

  it('keeps the tags', () => {
    expect(one({ tags: ['smoke', 'slow'] }).tags).toEqual(['smoke', 'slow']);
  });

  it('limits what one test can store', () => {
    const long = 'x'.repeat(20_000);
    const result = one({
      status: 'failed', message: long, trace: long, snippet: long, stdout: [long], stderr: [long],
      tags: Array(30).fill('t'),
      retryAttempts: Array(30).fill({ status: 'failed', message: 'm' }),
      attachments: Array(30).fill({ name: 'n' }),
      duration: 1e12,
    });
    expect(result.tags).toHaveLength(20);
    expect(result.durationMs).toBe(2_147_483_647);
    expect(result.failureDetail?.errors).toHaveLength(10);
    expect(result.failureDetail?.attachments).toHaveLength(25);
    expect(result.failureDetail?.stdout).toHaveLength(10_000);
    expect(result.failureDetail?.stderr).toHaveLength(10_000);
    expect(one({ status: 'failed', message: long }).errorMessage).toHaveLength(10_000);
  });

  it('ignores optional fields of the wrong type', () => {
    const wrong = {
      duration: '5', filePath: null, retries: null, retryAttempts: 'no', flaky: 'yes', tags: [1],
      message: 1, trace: null, stdout: 'text', attachments: [{}], rawStatus: 7,
    };
    expect(one(wrong)).toEqual({
      testName: 'a', testFile: '', status: 'passed', durationMs: 0, retryCount: 0,
      errorMessage: null, tags: [], annotations: [], failureDetail: null,
    });
  });
});

describe('the report', () => {
  const malformed = (body: object) => dispatchReport(JSON.stringify(body));

  it.each([0, -1, 1e300])('has no start when the summary says %d', (start) => {
    const body = { reportFormat: 'CTRF', results: { summary: { start, stop: 1 }, tests: [] } };
    expect(parse(JSON.stringify(body)).startedAt).toBeNull();
  });

  it('is recognised without reportFormat, by its summary and tests', () => {
    expect(parse(JSON.stringify({ results: { summary: {}, tests: [] } })).totalTests).toBe(0);
    for (const results of [null, 3, { tests: [] }, { summary: {} }]) {
      expect(malformed({ results })).toEqual({ ok: false, kind: 'unrecognized' });
    }
  });

  it('is refused with the place of the error', () => {
    const noName = { reportFormat: 'CTRF', results: { tests: [{ name: 'a', status: 'passed' }, { status: 'passed' }] } };
    expect(malformed(noName)).toMatchObject({ kind: 'malformed', parser: 'CTRF', message: expect.stringContaining('results.tests.1.name') });
    expect(malformed({ reportFormat: 'CTRF' })).toMatchObject({ kind: 'malformed', message: expect.stringContaining('results') });
  });

  it('is refused above 50,000 tests', () => {
    const tests = Array(50_001).fill({ name: 'a', status: 'passed' });
    expect(malformed({ reportFormat: 'CTRF', results: { tests } })).toMatchObject({ message: expect.stringContaining('more than 50000 tests') });
  });
});
