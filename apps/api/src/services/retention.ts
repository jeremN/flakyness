import { and, eq, inArray, lt } from 'drizzle-orm';
import { db, projects, testRuns } from '../db';
import { logger } from '../middleware/logger';
import { resolveProjectConfig } from './flakiness';

// Postgres bind-param limit forces chunking multi-row deletes; matches the
// chunking style in services/flakiness.ts (BATCH_SIZE there is 1000 for
// multi-column upserts — this binds one id per row, so it can afford a larger
// batch).
const PRUNE_BATCH_SIZE = 5000;

/** Runs created before this instant are past the retention. */
export function retentionCutoff(retentionDays: number): Date {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - retentionDays);
  return cutoff;
}

export function staleRunsFilter(projectId: string, cutoff: Date) {
  return and(eq(testRuns.projectId, projectId), lt(testRuns.createdAt, cutoff));
}

/**
 * Delete the runs of a project older than `cutoff`, and return how many.
 *
 * Deletes test_runs only, in batches — test_results cascade via the FK
 * (onDelete: 'cascade'); never hand-delete them. Re-selects each iteration
 * (rather than loading every stale id up front) so a first prune of a
 * year-old database doesn't hold one enormous row set in memory or one giant
 * lock.
 */
export async function deleteStaleRuns(projectId: string, cutoff: Date): Promise<number> {
  let runsDeleted = 0;
  for (;;) {
    const batch = await db
      .select({ id: testRuns.id })
      .from(testRuns)
      .where(staleRunsFilter(projectId, cutoff))
      .limit(PRUNE_BATCH_SIZE);

    if (batch.length === 0) return runsDeleted;

    await db.delete(testRuns).where(inArray(testRuns.id, batch.map((r) => r.id)));
    runsDeleted += batch.length;
  }
}

/**
 * Opt-in (`AUTO_PRUNE=true`). Off by default: an install that stored a
 * `retentionDays` before this existed must not lose data by upgrading.
 */
export function isAutoPruneEnabled(): boolean {
  return process.env.AUTO_PRUNE === 'true';
}

/**
 * Prune a project after an ingest. Ingest is the trigger, not a timer, so an
 * API that a host puts to sleep still prunes, and an idle one wakes nobody.
 *
 * Reads the project again: the caller's copy dates from authentication, and a
 * retention raised or cleared since then must win. Skips what the prune route
 * refuses (no retention, or one shorter than the flakiness window).
 */
export async function autoPrune(projectId: string): Promise<number> {
  const project = await db.query.projects.findFirst({ where: eq(projects.id, projectId) });
  if (!project || project.retentionDays == null) return 0;

  const { windowDays } = resolveProjectConfig(project);
  if (project.retentionDays < windowDays) {
    logger.warn('Automatic prune skipped: retentionDays is lower than windowDays', {
      projectId,
      retentionDays: project.retentionDays,
      windowDays,
    });
    return 0;
  }

  const cutoff = retentionCutoff(project.retentionDays);
  const runsDeleted = await deleteStaleRuns(projectId, cutoff);
  if (runsDeleted > 0) {
    logger.warn('Project data pruned automatically', {
      projectId,
      projectName: project.name,
      cutoff: cutoff.toISOString(),
      runsDeleted,
    });
  }
  return runsDeleted;
}
