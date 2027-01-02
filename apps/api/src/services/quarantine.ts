import { and, eq, lt, gt, sql } from 'drizzle-orm';
import { db, flakyTests, testResults, testRuns, quarantineEvents, quarantineRules } from '../db';
import { resolveProjectConfig, type ProjectFlakinessOverrides } from './flakiness';
import { evaluateRules, type EvalRule, type RuleDecision, type TestSliceResult } from './rules';
import { streamHistories } from './window';

export interface QuarantineConfig {
  enabled: boolean;
  threshold: number;
  minRuns: number;
  ttlDays: number;
}

export const DEFAULT_QUARANTINE = { threshold: 0.2, ttlDays: 7 } as const;

/** Fields of a projects row this module reads. */
export interface ProjectQuarantineOverrides extends ProjectFlakinessOverrides {
  autoQuarantineEnabled: boolean;
  quarantineThreshold: string | null; // drizzle decimal -> string
  quarantineMinRuns: number | null;
  quarantineTtlDays: number | null;
}

/** Merge stored overrides (NULL = unset) over defaults. minRuns falls back to
 *  the resolved flakiness minRuns; threshold/ttl to the quarantine defaults. */
export function resolveQuarantineConfig(project: ProjectQuarantineOverrides): QuarantineConfig {
  const flakiness = resolveProjectConfig(project);
  return {
    enabled: project.autoQuarantineEnabled,
    threshold:
      project.quarantineThreshold !== null ? Number(project.quarantineThreshold) : DEFAULT_QUARANTINE.threshold,
    minRuns: project.quarantineMinRuns ?? flakiness.minRuns,
    ttlDays: project.quarantineTtlDays ?? DEFAULT_QUARANTINE.ttlDays,
  };
}

export interface QuarantineTransition {
  testName: string;
  event: 'entered' | 'released';
  flakeRate: number | null;
  expiresAt: Date | null;
  ruleId?: string | null; // set when the rule engine drove the promotion
}

/**
 * Release expired auto-mutes, then promote qualifying active tests, operating
 * on the already-reconciled flaky_tests rows. Writes quarantine_events and
 * returns the transitions for the caller to notify on. No network I/O here.
 */

/** A Drizzle transaction handle, as `db.transaction` passes it. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function reconcileQuarantine(
  projectId: string,
  project: ProjectQuarantineOverrides
): Promise<QuarantineTransition[]> {
  const cfg = resolveQuarantineConfig(project);
  const now = new Date();
  const rules = cfg.enabled
    ? await db
        .select()
        .from(quarantineRules)
        .where(and(eq(quarantineRules.projectId, projectId), eq(quarantineRules.enabled, true)))
        .orderBy(quarantineRules.position)
    : [];
  // Reads every result of the window, so before the transaction: nothing it
  // writes changes the outcome.
  const judged = rules.length > 0 ? await judgeByRules(projectId, project, rules, now) : null;

  // One transaction for every status write AND the audit rows (backlog #16).
  // A failed quarantine_events insert used to leave a transition with no
  // audit row; now it rolls the transitions back too. The caller notifies
  // only after this resolves, so a rolled-back transition is never announced.
  return db.transaction(async (tx) => {
    const transitions: QuarantineTransition[] = [];

    // Phase 1: RELEASE expired auto-mutes (runs even if disabled — nothing stays
    // stuck skipped). Manual/NULL mute_source is never touched.
    const released = await tx
      .update(flakyTests)
      .set({ status: 'active', muteSource: null, quarantineExpiresAt: null, quarantineReleasedAt: now })
      .where(and(
        eq(flakyTests.projectId, projectId),
        eq(flakyTests.status, 'ignored'),
        eq(flakyTests.muteSource, 'auto'),
        lt(flakyTests.quarantineExpiresAt, now),
      ))
      .returning({ testName: flakyTests.testName, flakeRate: flakyTests.flakeRate });

    for (const r of released) {
      transitions.push({ testName: r.testName, event: 'released', flakeRate: r.flakeRate ? Number(r.flakeRate) : null, expiresAt: null });
    }

    // Phase 2 (DETECT) already ran in updateFlakyTests before this call.

    // Phase 3: PROMOTE — only when enabled.
    if (cfg.enabled) {
      if (judged) {
        await promoteWithRules(tx, projectId, cfg, judged, now, transitions);
      } else {
        await promoteLegacy(tx, projectId, cfg, now, transitions); // plan-051 path, unchanged
      }
    }

    // Audit: one row per transition.
    if (transitions.length > 0) {
      await tx.insert(quarantineEvents).values(transitions.map((t) => ({
        projectId,
        testName: t.testName,
        event: t.event,
        source: 'auto' as const,
        flakeRate: t.flakeRate != null ? t.flakeRate.toFixed(4) : null,
        // Rule-driven mutes: rule_id is the authoritative provenance, so the
        // project threshold/ttl would be misleading (a consecutive rule has no
        // threshold; a rule may override ttl) → null them. Legacy/no-match mutes
        // (ruleId null) keep the project cfg values.
        threshold: t.event === 'entered' ? (t.ruleId ? null : cfg.threshold.toFixed(4)) : null,
        ttlDays: t.event === 'entered' ? (t.ruleId ? null : cfg.ttlDays) : null,
        ruleId: t.event === 'entered' ? (t.ruleId ?? null) : null,
      })));
    }

    return transitions;
  });
}

/**
 * The plan-051 single-threshold promotion, unchanged: fetch active rows,
 * apply the (numeric) flakeRate>=threshold filter in JS (avoids a Postgres
 * `numeric >= text` operator-resolution pitfall), then delegate the per-row
 * decision to `legacyThresholdDecision`.
 */
async function promoteLegacy(
  tx: Tx,
  projectId: string,
  cfg: QuarantineConfig,
  now: Date,
  transitions: QuarantineTransition[],
): Promise<void> {
  const activeRows = await tx.select().from(flakyTests)
    .where(and(eq(flakyTests.projectId, projectId), eq(flakyTests.status, 'active')));
  for (const active of activeRows) {
    const t = await legacyThresholdDecision(tx, projectId, active, cfg, now);
    if (t) transitions.push(t);
  }
}

const DAY = 86_400_000;

/** Reduce a stored rule row to the engine's numeric shape. A rule with no
 *  explicit `windowDays` resolves to the project's flakiness window so every
 *  rule (quarantine AND exempt) evaluates over a concrete window (spec §2). */
function toEvalRule(row: typeof quarantineRules.$inferSelect, defaultWindowDays: number): EvalRule {
  return {
    id: row.id, position: row.position, action: row.action as 'quarantine' | 'exempt',
    conditionType: row.conditionType as EvalRule['conditionType'],
    selectorBranch: row.selectorBranch, selectorFile: row.selectorFile, selectorTag: row.selectorTag,
    flakeThreshold: row.flakeThreshold !== null ? Number(row.flakeThreshold) : null,
    minRuns: row.minRuns, windowDays: row.windowDays ?? defaultWindowDays,
    consecutiveFailures: row.consecutiveFailures, ttlDays: row.ttlDays,
  };
}

/** What the rules say about one test, and the numbers stored with its mute. */
interface JudgedByRules {
  decision: RuleDecision;
  testFile: string | null;
  totalRuns: number;
  flakeRate: number;
}

/** Every test of the window against the rules, one test in memory at a time. */
async function judgeByRules(
  projectId: string,
  project: ProjectQuarantineOverrides,
  ruleRows: (typeof quarantineRules.$inferSelect)[],
  now: Date
): Promise<Map<string, JudgedByRules>> {
  const flakiness = resolveProjectConfig(project);
  const rules = ruleRows.map((row) => toEvalRule(row, flakiness.windowDays));
  // Evaluation window = widest effective rule window (null → project → global 14), capped 90.
  const windowDays = Math.min(90, Math.max(...rules.map((r) => r.windowDays ?? flakiness.windowDays)));
  const start = new Date(now.getTime() - windowDays * DAY);

  const judged = new Map<string, JudgedByRules>();
  for await (const { testName, testFile, rows } of streamHistories(projectId, start, { selectors: true })) {
    judged.set(testName, {
      decision: evaluateRules(rules, rows, now),
      testFile,
      totalRuns: rows.length,
      flakeRate: sliceFlakeRate(rows),
    });
  }
  return judged;
}

async function promoteWithRules(
  tx: Tx,
  projectId: string,
  cfg: QuarantineConfig,
  judged: ReadonlyMap<string, JudgedByRules>,
  now: Date,
  transitions: QuarantineTransition[],
): Promise<void> {
  // ALL flaky_tests rows for the project: active rows drive the no-match legacy
  // fallback; ignored rows let us leave MANUAL mutes untouched — they are
  // indefinite and must never become an auto mute (which the Release phase would
  // later auto-release).
  const allRows = await tx.select().from(flakyTests).where(eq(flakyTests.projectId, projectId));
  const rowByName = new Map(allRows.map((r) => [r.testName, r]));
  const candidateNames = new Set<string>([...judged.keys(), ...allRows.filter((r) => r.status === 'active').map((r) => r.testName)]);

  for (const testName of candidateNames) {
    const entry = judged.get(testName);
    const existing = rowByName.get(testName);
    // No result in the window: no rule can match it.
    const decision: RuleDecision = entry?.decision ?? { kind: 'no-match' };

    if (entry && decision.kind === 'quarantine') {
      if (existing?.status === 'ignored') continue; // already quarantined (auto — Release owns its TTL) or manually muted (immune); never re-enter
      const active = existing?.status === 'active' ? existing : undefined;
      const ttlDays = decision.ttlDays ?? cfg.ttlDays;
      // Clean slate only applies to a previously-released row.
      if (active?.quarantineReleasedAt && !(await hasFreshRuns(tx, projectId, testName, active.quarantineReleasedAt, cfg.minRuns))) continue;
      const expiresAt = new Date(now.getTime() + ttlDays * DAY);
      const { flakeRate } = entry;
      await tx.insert(flakyTests).values({
          projectId, testName, testFile: entry.testFile ?? active?.testFile ?? null,
          firstDetected: active?.firstDetected ?? now, lastSeen: now,
          flakeCount: 0, totalRuns: entry.totalRuns,
          flakeRate: flakeRate.toFixed(4), status: 'ignored', muteSource: 'auto', quarantineExpiresAt: expiresAt,
        })
        .onConflictDoUpdate({
          target: [flakyTests.projectId, flakyTests.testName],
          set: { status: 'ignored', muteSource: 'auto', quarantineExpiresAt: expiresAt, lastSeen: now },
        });
      transitions.push({ testName, event: 'entered', flakeRate, expiresAt, ruleId: decision.ruleId });
    } else if (decision.kind === 'no-match') {
      // No rule owns this test → the exact plan-051 project-threshold decision,
      // via the same helper promoteLegacy uses (single source of truth).
      const active = existing?.status === 'active' ? existing : undefined;
      if (!active) continue;
      const t = await legacyThresholdDecision(tx, projectId, active, cfg, now);
      if (t) transitions.push(t);
    }
    // exempt / leave → no promotion.
  }
}

/**
 * The plan-051 single-threshold decision for ONE active flaky_tests row.
 * Returns the transition (and applies the mute) if the row crosses the project
 * threshold and clears the clean-slate guard, else null. Shared by the legacy
 * path and the rule path's no-match fallback so the two never diverge.
 */
async function legacyThresholdDecision(
  tx: Tx,
  projectId: string,
  active: typeof flakyTests.$inferSelect,
  cfg: QuarantineConfig,
  now: Date,
): Promise<QuarantineTransition | null> {
  if (Number(active.flakeRate ?? 0) < cfg.threshold) return null;
  if (active.quarantineReleasedAt) {
    if (!(await hasFreshRuns(tx, projectId, active.testName, active.quarantineReleasedAt, cfg.minRuns))) return null;
  } else if ((active.totalRuns ?? 0) < cfg.minRuns) {
    return null;
  }
  const expiresAt = new Date(now.getTime() + cfg.ttlDays * DAY);
  await tx.update(flakyTests)
    .set({ status: 'ignored', muteSource: 'auto', quarantineExpiresAt: expiresAt })
    .where(eq(flakyTests.id, active.id));
  return { testName: active.testName, event: 'entered', flakeRate: active.flakeRate ? Number(active.flakeRate) : null, expiresAt, ruleId: null };
}

function sliceFlakeRate(results: TestSliceResult[]): number {
  if (results.length === 0) return 0;
  const bad = results.filter((r) => r.status === 'failed' || r.status === 'flaky').length;
  return bad / results.length;
}

async function hasFreshRuns(tx: Tx, projectId: string, testName: string, since: Date, minRuns: number): Promise<boolean> {
  const [{ count }] = await tx.select({ count: sql<number>`count(*)` })
    .from(testResults).innerJoin(testRuns, eq(testResults.testRunId, testRuns.id))
    .where(and(eq(testRuns.projectId, projectId), eq(testResults.testName, testName), gt(testResults.createdAt, since)));
  return Number(count) >= minRuns;
}
