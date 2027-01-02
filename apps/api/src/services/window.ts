// Reads the results of a project's window one test at a time.
//
// A nightly suite of 20,000 tests makes several hundred thousand results, too
// many to hold in memory for each upload and each page view. Postgres groups
// them by test and a cursor brings a few hundred tests at once, so the memory
// used depends on the number of tests, not on the number of runs.
import { eq } from 'drizzle-orm';
import { db, sqlClient, testRuns } from '../db';
import type { ChangeRow } from './changes';
import type { ResultRow } from './flakiness';
import type { VerdictRow } from './verdict';

export type WindowRow = ResultRow & VerdictRow & ChangeRow;

/** The results of one test, in no particular order. */
export interface TestHistory<Row = WindowRow> {
  testName: string;
  /** File of its latest result. */
  testFile: string | null;
  rows: Row[];
}

/** Tests read from Postgres at once. */
const CURSOR_TESTS = 500;

/** Start of a window of `windowDays` days ending now. */
export function windowStart(windowDays: number, now = new Date()): Date {
  const start = new Date(now);
  start.setDate(start.getDate() - windowDays);
  return start;
}

/** What the quarantine rules read besides the usual columns. */
export interface SelectorColumns {
  /** File of this result. */
  testFile: string | null;
  tags: string[];
}

type PackedResult = [run: number, status: string, durationMs: number | null, createdAt: number, file?: string | null, tags?: string[] | null];

interface StreamOptions {
  /** Also read the file and the tags of each result, which only the quarantine rules need. */
  selectors?: boolean;
  /** Only these tests. All of them when left out. */
  testNames?: string[];
}

/** Every test with at least one result since `start`. Ends the query when the caller stops early. */
export function streamHistories(
  projectId: string,
  start: Date,
  options: StreamOptions & { selectors: true }
): AsyncGenerator<TestHistory<WindowRow & SelectorColumns>>;
export function streamHistories(projectId: string, start: Date, options?: StreamOptions): AsyncGenerator<TestHistory>;
export async function* streamHistories(
  projectId: string,
  start: Date,
  { selectors, testNames }: StreamOptions = {}
): AsyncGenerator<TestHistory<WindowRow & Partial<SelectorColumns>>> {
  if (testNames?.length === 0) return;
  const runs = await db
    .select({ id: testRuns.id, branch: testRuns.branch, commitSha: testRuns.commitSha })
    .from(testRuns)
    .where(eq(testRuns.projectId, projectId));
  if (runs.length === 0) return;

  const sql = sqlClient();
  const query = sql<{ test_name: string; test_file: string | null; results: PackedResult[] }[]>`
    select
      r.test_name,
      (array_agg(r.test_file order by r.created_at desc))[1] as test_file,
      json_agg(json_build_array(
        run.position, r.status, r.duration_ms, floor(extract(epoch from r.created_at) * 1000)
        ${selectors ? sql`, r.test_file, r.tags` : sql``}
      )) as results
    from unnest(string_to_array(${runs.map((run) => run.id).join(',')}, ',')::uuid[])
      with ordinality as run(id, position)
    join test_results r on r.test_run_id = run.id
    where r.created_at >= ${start.toISOString()}
      ${testNames ? sql`and r.test_name in (select jsonb_array_elements_text(${JSON.stringify(testNames)}::text::jsonb))` : sql``}
    group by r.test_name`;

  for await (const batch of query.cursor(CURSOR_TESTS)) {
    for (const test of batch) {
      yield {
        testName: test.test_name,
        testFile: test.test_file,
        rows: test.results.map(([position, status, durationMs, createdAt, file, tags]) => {
          const run = runs[position - 1];
          const row = {
            testName: test.test_name,
            testFile: selectors ? (file ?? null) : test.test_file,
            status,
            durationMs,
            createdAt: new Date(createdAt),
            testRunId: run.id,
            branch: run.branch,
            commitSha: run.commitSha,
          };
          return selectors ? { ...row, tags: tags ?? [] } : row;
        }),
      };
    }
  }
}

/** Gather rows that are already in memory by test. */
export function groupByTest<Row extends { testName: string }>(rows: Row[]): Map<string, Row[]> {
  const byTest = new Map<string, Row[]>();
  for (const row of rows) {
    const list = byTest.get(row.testName);
    if (list) list.push(row);
    else byTest.set(row.testName, [row]);
  }
  return byTest;
}
