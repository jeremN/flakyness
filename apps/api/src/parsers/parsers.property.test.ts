import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { dispatchReport } from './registry';
import type { ParsedReport } from './types';

// Property-based tests: generate what a test run contains, write it as a
// report, and check that parsing gives the same run back. See
// services/verdict.property.test.ts for how to replay a failure.

function parse(body: string): ParsedReport {
  const result = dispatchReport(body);
  if (!result.ok) throw new Error(`not parsed: ${JSON.stringify(result)}`);
  return result.report;
}

/**
 * Postgres rejects U+0000 in text and jsonb, and a lone surrogate in jsonb.
 * Either one would fail the whole upload.
 */
function expectStorable(value: unknown) {
  if (typeof value === 'string') {
    expect(value).not.toContain('\0');
    expect(value.isWellFormed()).toBe(true);
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach(expectStorable);
  }
}

function expectConsistentCounts(report: ParsedReport) {
  expect(report.passed + report.failed + report.skipped + report.flaky).toBe(report.totalTests);
  expect(report.results).toHaveLength(report.totalTests);
}

const anyText = fc.string({ unit: 'binary', maxLength: 30 });

describe('dispatchReport properties', () => {
  it('returns a result for any body, and never throws', () => {
    return fc.assert(
      fc.property(fc.oneof(anyText, anyText.map((s) => `<${s}`), fc.json()), (body) => {
        expect(typeof dispatchReport(body).ok).toBe('boolean');
      })
    );
  });
});

describe('JUnit properties', () => {
  // XML 1.0 cannot carry most control characters, and parsers normalize line
  // breaks and outer spaces.
  // The constants are text that a parser may mistake for a number or boolean.
  const xmlText = fc.oneof(
    { weight: 4, arbitrary: fc.string({ unit: 'grapheme', minLength: 1, maxLength: 30 }).filter((s) => s === s.trim()) },
    { weight: 1, arbitrary: fc.constantFrom('0', '42', '007', '1e3', '0x1F', 'true', 'null') }
  );
  const escape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const testcase = fc.record({
    name: xmlText,
    file: xmlText,
    status: fc.constantFrom('passed' as const, 'failed' as const, 'skipped' as const),
    message: xmlText,
    asAttribute: fc.boolean(),
  });

  it('gives back every test case it was written from', () => {
    return fc.assert(
      fc.property(fc.array(testcase, { maxLength: 8 }), (cases) => {
        const body = cases.map(({ name, file, status, message, asAttribute }) => {
          const failure = asAttribute
            ? `<failure message="${escape(message)}"/>`
            : `<failure>${escape(message)}</failure>`;
          const child = { passed: '', failed: failure, skipped: '<skipped/>' }[status];
          return `<testcase name="${escape(name)}" file="${escape(file)}">${child}</testcase>`;
        });
        const report = parse(`<testsuite name="s">${body.join('')}</testsuite>`);
        expectConsistentCounts(report);
        expect(
          report.results.map((r) => ({
            name: r.testName, file: r.testFile, status: r.status, message: r.errorMessage,
          }))
        ).toEqual(
          cases.map((c) => ({
            name: c.name, file: c.file, status: c.status, message: c.status === 'failed' ? c.message : null,
          }))
        );
      })
    );
  });

  it('never yields text Postgres rejects, whatever character references it holds', () => {
    const reference = fc.integer({ min: 0, max: 0x110000 }).map((n) => `&#${n};`);
    const edge = fc.constantFrom('&#0;', '&#x0;', '&#xD800;', '&#x110000;');
    return fc.assert(
      fc.property(fc.oneof(reference, edge), (ref) => {
        expectStorable(
          parse(`<testsuite><testcase name="a${ref}"><failure message="b${ref}">c${ref}</failure></testcase></testsuite>`)
        );
      })
    );
  });
});

describe('CTRF properties', () => {
  const status = fc.constantFrom('passed', 'failed', 'skipped', 'pending', 'other');
  const attempt = { status, message: anyText, trace: anyText, duration: fc.double() };
  const test = fc.record(
    {
      name: fc.string({ unit: 'binary', minLength: 1, maxLength: 30 }),
      suite: fc.oneof(anyText, fc.array(anyText, { maxLength: 3 })),
      filePath: anyText,
      flaky: fc.boolean(),
      retryAttempts: fc.array(fc.record(attempt), { maxLength: 3 }),
      stdout: fc.array(anyText, { maxLength: 2 }),
      tags: fc.oneof(fc.jsonValue(), fc.array(anyText, { maxLength: 2 })),
      ...attempt,
    },
    { requiredKeys: ['name', 'status'] }
  );
  const write = (tests: unknown[]) => JSON.stringify({ reportFormat: 'CTRF', results: { tests } });

  it('keeps one result per test, counts that add up, and only text Postgres accepts', () => {
    return fc.assert(
      fc.property(fc.array(test, { maxLength: 8 }), (tests) => {
        const report = parse(write(tests));
        expectConsistentCounts(report);
        expectStorable(report);
        expect(report.totalTests).toBe(tests.length);
        report.results.forEach((result, i) => {
          expect(result.testName.endsWith(tests[i].name.toWellFormed().replaceAll('\0', '\uFFFD'))).toBe(true);
          expect(Number.isInteger(result.durationMs)).toBe(true);
          if (result.status === 'passed' || result.status === 'flaky') expect(tests[i].status).toBe('passed');
        });
      })
    );
  });
});

describe('Playwright properties', () => {
  const attempt = fc.record({
    workerIndex: fc.constant(0),
    status: fc.constantFrom('passed', 'failed', 'timedOut', 'skipped', 'interrupted'),
    duration: fc.nat(10_000),
    error: fc.record({ message: anyText, stack: anyText }),
    stdout: fc.array(fc.record({ text: anyText }), { maxLength: 2 }),
  });
  const spec = fc.record({ title: anyText, attempts: fc.array(attempt, { minLength: 1, maxLength: 4 }) });
  const write = (specs: { title: string; attempts: unknown[] }[]) =>
    JSON.stringify({
      config: {},
      suites: [{
        title: 'a.spec.ts',
        file: 'a.spec.ts',
        specs: specs.map(({ title, attempts }) => ({
          title,
          ok: true,
          tests: [{
            expectedStatus: 'passed',
            results: attempts.map((a, retry) => ({
              ...(a as object), retry, startTime: '2026-07-15T10:00:00.000Z',
            })),
          }],
        })),
      }],
    });

  it('keeps one result per test, and counts that add up', () => {
    return fc.assert(
      fc.property(fc.array(spec, { maxLength: 8 }), (specs) => {
        const report = parse(write(specs));
        expectConsistentCounts(report);
        expect(report.results.map((r) => r.retryCount)).toEqual(specs.map((s) => s.attempts.length - 1));
      })
    );
  });

  it('reads "passed" only when no attempt failed, and "failed" only when none passed', () => {
    return fc.assert(
      fc.property(spec, (s) => {
        const [result] = parse(write([s])).results;
        const statuses = s.attempts.map((a) => a.status);
        if (result.status === 'passed') {
          expect(statuses).toContain('passed');
          expect(statuses).not.toContain('failed');
          expect(statuses).not.toContain('timedOut');
        }
        if (result.status === 'failed') expect(statuses).not.toContain('passed');
        if (result.status === 'flaky') expect(statuses).toContain('passed');
      })
    );
  });

  it('never yields text Postgres rejects', () => {
    return fc.assert(
      fc.property(fc.array(spec, { maxLength: 4 }), (specs) => {
        expectStorable(parse(write(specs)));
      })
    );
  });
});
