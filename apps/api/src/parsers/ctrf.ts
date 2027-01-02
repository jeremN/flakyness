import { z } from 'zod';
import type { FailureDetail, ParsedReport, ParsedTestResult } from './types';

// CTRF (Common Test Report Format) parser: https://ctrf.io, one JSON shape
// written by reporters for Cypress, Jest, Vitest, Mocha, Go, .NET and others.
//
// Real reporters stray from the schema: `suite` as a string instead of an
// array, decimal durations, `null` for a missing value. So only what a result
// cannot exist without (name and status) is required. A wrong optional field
// is ignored, it never rejects the report. fixtures/ctrf/ holds the output of
// real reporters.

const MAX_TESTS = 50_000;
const MAX_NAME_LENGTH = 500;
const MAX_TEXT_LENGTH = 10_000;
const MAX_ERRORS = 10;
const MAX_ATTACHMENTS = 25;
const MAX_TAGS = 20;
const MAX_INTEGER = 2_147_483_647; // Postgres integer columns
const MAX_TIMESTAMP = Date.UTC(9999, 11, 31);

const clamp = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

const text = z.string().min(1).optional().catch(undefined);
const count = z.number().nonnegative().optional().catch(undefined);
const lines = z.array(z.string()).optional().catch(undefined);
const StatusSchema = z.enum(['passed', 'failed', 'skipped', 'pending', 'other']);

const attemptFields = {
  status: StatusSchema,
  rawStatus: text,
  duration: count,
  message: text,
  trace: text,
  snippet: text,
  stdout: lines,
  stderr: lines,
  attachments: z
    .array(z.object({ name: z.string().min(1), contentType: text, path: text }))
    .optional()
    .catch(undefined),
};
const AttemptSchema = z.object(attemptFields);
const TestSchema = z.object({
  ...attemptFields,
  name: z.string().min(1),
  suite: z.union([z.string(), z.array(z.string())]).optional().catch(undefined),
  filePath: text,
  retries: count,
  retryAttempts: z.array(AttemptSchema).optional().catch(undefined),
  flaky: z.boolean().optional().catch(undefined),
  tags: lines,
});
const ReportSchema = z.object({
  results: z.object({
    summary: z.object({ start: count, stop: count }).optional().catch(undefined),
    tests: z.array(TestSchema).max(MAX_TESTS, `more than ${MAX_TESTS} tests`),
  }),
});

type Attempt = z.infer<typeof AttemptSchema>;
type Test = z.infer<typeof TestSchema>;

/** `reportFormat` is missing from the reports of older reporters. */
export function looksLikeCtrf(json: unknown): boolean {
  const report = json as { reportFormat?: unknown; results?: { summary?: unknown; tests?: unknown } } | null;
  if (report?.reportFormat === 'CTRF') return true;
  return report?.results?.summary !== undefined && report.results.tests !== undefined;
}

// The checkout folder of a GitHub runner (Linux, macOS, Windows, container).
// Jest and .NET write absolute paths: without this, one test has another file
// on each kind of runner, and a quarantine rule on `src/**` never matches.
const GITHUB_WORKSPACE = /^(?:\/home\/runner\/work|\/Users\/runner\/work|\/__w|[A-Z]:\/a)\/([^/]+)\/\1\//;

function fileOf(test: Test): string {
  return (test.filePath ?? '').replaceAll('\\', '/').replace(GITHUB_WORKSPACE, '');
}

/**
 * `suite › … › name`, as for the other formats. Two exceptions: a suite that is
 * only the name of the file is left out, and a name that already holds its
 * suites (Jest, Vitest and xUnit write the full name) is kept as it is.
 *
 * `.github/action-scripts/partition.jq` builds the same name. Change both:
 * fixtures/ctrf-failures.json pins the names for the tests of the two.
 */
function nameOf(test: Test, file: string): string {
  const { name, suite = [] } = test;
  if (suite === name) return name;
  const suites = (Array.isArray(suite) ? suite : [suite]).filter(
    (s) => s !== '' && !`/${file}`.endsWith(`/${s.replaceAll('\\', '/')}`)
  );
  if (suites.length === 0) return name;
  const isFullName =
    [' ', ' > ', ' › ', '.'].some((separator) => name.startsWith(suites.join(separator) + separator)) ||
    name.includes(`.${suites.join('.')}.`);
  return isFullName ? name : [...suites, name].join(' › ');
}

/**
 * `other` holds both what did not run (a Jest todo) and, for tools with more
 * statuses than CTRF, real failures: the .NET reporter writes a timeout so.
 */
function statusOf({ status, rawStatus }: Attempt): 'passed' | 'failed' | 'skipped' {
  if (status === 'passed' || status === 'failed') return status;
  return status === 'other' && /^(error|timeout|timedout|aborted|broken)$/i.test(rawStatus ?? '') ? 'failed' : 'skipped';
}

/** Attachments are metadata only, as for Playwright (see FailureDetail). */
function failureDetailOf(attempts: Attempt[]): FailureDetail | null {
  const errors = attempts
    .filter((a) => a.message || a.trace || a.snippet)
    .slice(0, MAX_ERRORS)
    .map(({ message, trace, snippet }) => ({
      ...(message && { message: clamp(message, MAX_TEXT_LENGTH) }),
      ...(trace && { stack: clamp(trace, MAX_TEXT_LENGTH) }),
      ...(snippet && { snippet: clamp(snippet, MAX_TEXT_LENGTH) }),
    }));
  const stdout = clamp(attempts.flatMap((a) => a.stdout ?? []).join('\n'), MAX_TEXT_LENGTH);
  const stderr = clamp(attempts.flatMap((a) => a.stderr ?? []).join('\n'), MAX_TEXT_LENGTH);
  const attachments = attempts
    .flatMap((a) => a.attachments ?? [])
    .slice(0, MAX_ATTACHMENTS)
    .map(({ name, contentType = '', path }) => ({
      name: clamp(name, MAX_NAME_LENGTH),
      contentType: clamp(contentType, MAX_NAME_LENGTH),
      ...(path && { path: clamp(path, MAX_NAME_LENGTH) }),
    }));
  if (errors.length === 0 && !stdout && !stderr && attachments.length === 0) return null;
  return {
    errors,
    ...(stdout && { stdout }),
    ...(stderr && { stderr }),
    ...(attachments.length > 0 && { attachments }),
  };
}

function toResult(test: Test): ParsedTestResult {
  // `retryAttempts` holds the attempts before the last one, which is the test itself.
  const attempts: Attempt[] = [...(test.retryAttempts ?? []), test];
  const finalStatus = statusOf(test);
  const flaky = finalStatus === 'passed' && (test.flaky === true || attempts.some((a) => statusOf(a) === 'failed'));
  const status = flaky ? 'flaky' : finalStatus;
  const failed = status === 'failed' || status === 'flaky';
  const message = attempts.map((a) => a.message ?? a.trace).find(Boolean);
  const file = fileOf(test);
  const durationMs = attempts.reduce((sum, a) => sum + (a.duration ?? 0), 0);

  return {
    testName: clamp(nameOf(test, file), MAX_NAME_LENGTH),
    testFile: clamp(file, MAX_NAME_LENGTH),
    status,
    durationMs: Math.min(Math.round(durationMs), MAX_INTEGER),
    retryCount: Math.min(Math.round(test.retryAttempts?.length ?? test.retries ?? 0), MAX_INTEGER),
    errorMessage: failed && message ? clamp(message, MAX_TEXT_LENGTH) : null,
    tags: (test.tags ?? []).slice(0, MAX_TAGS).map((tag) => clamp(tag, MAX_NAME_LENGTH)),
    annotations: [],
    failureDetail: failed ? failureDetailOf(attempts) : null,
  };
}

/** Milliseconds since the epoch. Some reporters write 0 when they don't know. */
function toDate(ms: number | undefined): Date | null {
  return ms && ms <= MAX_TIMESTAMP ? new Date(ms) : null;
}

/** Parse a CTRF report into our internal format. */
export function parseCtrfReport(json: unknown): ParsedReport {
  const parsed = ReportSchema.safeParse(json);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new Error(`${issue.path.join('.')}: ${issue.message}`);
  }
  const { summary, tests } = parsed.data.results;
  const results = tests.map(toResult);
  const countOf = (status: ParsedTestResult['status']) => results.filter((r) => r.status === status).length;

  return {
    totalTests: results.length,
    // Counted here, not read from `summary`, which has no flaky count in many reporters.
    passed: countOf('passed'),
    failed: countOf('failed'),
    skipped: countOf('skipped'),
    flaky: countOf('flaky'),
    startedAt: toDate(summary?.start),
    finishedAt: toDate(summary?.stop),
    durationMs: results.reduce((sum, r) => sum + r.durationMs, 0),
    results,
  };
}
