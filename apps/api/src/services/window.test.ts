import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { db, projects, testResults, testRuns } from '../db';
import { streamHistories, type TestHistory } from './window';

const at = (day: number) => new Date(Date.UTC(2026, 5, day, 12, 0, 0, 123));

describe.skipIf(!process.env.DATABASE_URL)('streamHistories', () => {
  let projectId: string;
  let otherId: string;

  beforeAll(async () => {
    const created = await db
      .insert(projects)
      .values(['a', 'b'].map((name) => ({ name: `window-${name}-${randomUUID()}`, tokenHash: randomUUID() })))
      .returning();
    [projectId, otherId] = created.map((p) => p.id);
    const run = async (project: string, day: number, branch: string, results: Partial<typeof testResults.$inferInsert>[]) => {
      const [{ id }] = await db
        .insert(testRuns)
        .values({ projectId: project, branch, commitSha: `c${day}`, createdAt: at(day) })
        .returning();
      await db.insert(testResults).values(
        results.map((r) => ({ testName: 't', status: 'passed', testRunId: id, createdAt: at(day), ...r }))
      );
    };
    await run(projectId, 1, 'main', [{ testFile: 'too-old.ts' }]);
    await run(projectId, 2, 'main', [{ testFile: 'before.ts', status: 'failed', durationMs: 5, tags: ['@slow'] }]);
    await run(projectId, 3, 'dev', [{ testFile: 'after.ts' }, { testName: 'quote " › \\ é', testFile: null }]);
    await run(otherId, 3, 'main', [{}, { testName: 'elsewhere' }]);
  });

  afterAll(() => db.delete(projects).where(inArray(projects.id, [projectId, otherId])));

  const collect = async <Row>(stream: AsyncIterable<TestHistory<Row>>) => {
    const byName = new Map<string, TestHistory<Row>>();
    for await (const history of stream) byName.set(history.testName, history);
    return byName;
  };

  it('gathers the results of each test of the project since the start, that instant included', async () => {
    const histories = await collect(streamHistories(projectId, at(2)));
    expect([...histories.keys()].sort()).toEqual(['quote " › \\ é', 't']);
    const { testFile, rows } = histories.get('t')!;
    expect(testFile).toBe('after.ts');
    expect(rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())).toMatchObject([
      { status: 'failed', durationMs: 5, branch: 'main', commitSha: 'c2', createdAt: at(2) },
      { status: 'passed', durationMs: null, branch: 'dev', commitSha: 'c3', createdAt: at(3) },
    ]);
  });

  it('gives the rules the file and the tags of each result', async () => {
    const rows = (await collect(streamHistories(projectId, at(2), { selectors: true }))).get('t')!.rows;
    expect(rows.map((r) => [r.testFile, r.tags]).sort()).toEqual([['after.ts', []], ['before.ts', ['@slow']]]);
  });

  it('reads only the tests asked for, whatever their names hold', async () => {
    const names = ['quote " › \\ é', 'unknown'];
    expect([...(await collect(streamHistories(projectId, at(1), { testNames: names }))).keys()]).toEqual([names[0]]);
    expect((await collect(streamHistories(projectId, at(1), { testNames: [] }))).size).toBe(0);
  });

  it('can be left early, and is empty for a project without runs', async () => {
    for await (const history of streamHistories(projectId, at(1))) {
      expect(history.rows.length).toBeGreaterThan(0);
      break;
    }
    expect((await collect(streamHistories(randomUUID(), at(1)))).size).toBe(0);
  });
});
