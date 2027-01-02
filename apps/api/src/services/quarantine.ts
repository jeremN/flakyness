import { and, eq, gt, lt, ne, sql } from 'drizzle-orm';
import { db, flakyTests, testResults, testRuns, quarantineEvents, quarantineRules } from '../db';
import { resolveProjectConfig, type ProjectFlakinessOverrides } from './flakiness';
import { evaluateRules, type EvalRule, type RuleDecision } from './rules';
import { DEFAULT_BRANCH, judgeTest } from './verdict';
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
  defaultBranch: string | null;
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
  // Reads the results of the window, so before the transaction: nothing it
  // writes changes the outcome.
  const judged = cfg.enabled ? await judgeCandidates(projectId, project, cfg, now) : null;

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
    if (judged) await promote(tx, projectId, cfg, judged, now, transitions);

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

/** What is known about a test that could be quarantined. */
interface Candidate {
  /** `no-match` when no rule owns the test, or the project has none. */
  decision: RuleDecision;
  /**
   * The verdict says "flaky". The flake rate alone cannot: a test that fails on
   * every run has a rate of 100%, and muting it would hide a real failure.
   */
  unstable: boolean;
  testFile: string | null;
  totalRuns: number;
  flakeRate: number;
}

/**
 * The tests to consider, by name. A rule can apply to any test of the window,
 * and the project's threshold only to those already detected as flaky.
 */
async function judgeCandidates(
  projectId: string,
  project: ProjectQuarantineOverrides,
  cfg: QuarantineConfig,
  now: Date
): Promise<Map<string, Candidate>> {
  const ruleRows = await db
    .select()
    .from(quarantineRules)
    .where(and(eq(quarantineRules.projectId, projectId), eq(quarantineRules.enabled, true)))
    .orderBy(quarantineRules.position);
  const flakiness = resolveProjectConfig(project);
  const verdictConfig = { ...flakiness, defaultBranch: project.defaultBranch ?? DEFAULT_BRANCH };
  const verdictStart = new Date(now.getTime() - flakiness.windowDays * DAY);
  const rules = ruleRows.map((row) => toEvalRule(row, flakiness.windowDays));
  // The widest window that a rule or the verdict reads, capped at 90 days.
  const windowDays = Math.min(90, Math.max(flakiness.windowDays, ...rules.map((r) => r.windowDays ?? 0)));
  const start = new Date(now.getTime() - windowDays * DAY);
  const testNames = rules.length > 0 ? undefined : await activeAbove(projectId, cfg.threshold);

  const candidates = new Map<string, Candidate>();
  for await (const { testName, testFile, rows } of streamHistories(projectId, start, { selectors: true, testNames })) {
    const ran = rows.filter((row) => row.status !== 'skipped');
    const problems = ran.filter((row) => row.status !== 'passed').length;
    candidates.set(testName, {
      decision: evaluateRules(rules, rows, now),
      unstable: judgeTest(rows.filter((row) => row.createdAt >= verdictStart), verdictConfig)?.verdict === 'flaky',
      testFile,
      totalRuns: ran.length,
      flakeRate: ran.length > 0 ? problems / ran.length : 0,
    });
  }
  return candidates;
}

/** Compared in JS: Postgres has no `numeric >= text`. */
async function activeAbove(projectId: string, threshold: number): Promise<string[]> {
  const rows = await db
    .select({ testName: flakyTests.testName, flakeRate: flakyTests.flakeRate })
    .from(flakyTests)
    .where(and(eq(flakyTests.projectId, projectId), eq(flakyTests.status, 'active')));
  return rows.filter((row) => Number(row.flakeRate ?? 0) >= threshold).map((row) => row.testName);
}

async function promote(
  tx: Tx,
  projectId: string,
  cfg: QuarantineConfig,
  candidates: ReadonlyMap<string, Candidate>,
  now: Date,
  transitions: QuarantineTransition[],
): Promise<void> {
  // ALL flaky_tests rows for the project: active rows drive the project
  // threshold; ignored rows let us leave MANUAL mutes untouched — they are
  // indefinite and must never become an auto mute (which the Release phase would
  // later auto-release).
  const allRows = await tx.select().from(flakyTests).where(eq(flakyTests.projectId, projectId));
  const rowByName = new Map(allRows.map((r) => [r.testName, r]));

  for (const [testName, { decision, unstable, testFile, totalRuns, flakeRate }] of candidates) {
    const existing = rowByName.get(testName);

    if (decision.kind === 'quarantine') {
      // A `consecutive` rule names failing tests on purpose. A flake rate is
      // about unstable ones only.
      if (decision.conditionType === 'flake_rate' && !unstable) continue;
      if (existing?.status === 'ignored') continue; // already quarantined (auto — Release owns its TTL) or manually muted (immune); never re-enter
      const active = existing?.status === 'active' ? existing : undefined;
      const ttlDays = decision.ttlDays ?? cfg.ttlDays;
      // Clean slate only applies to a previously-released row.
      if (active?.quarantineReleasedAt && !(await hasFreshRuns(tx, projectId, testName, active.quarantineReleasedAt, cfg.minRuns))) continue;
      const expiresAt = new Date(now.getTime() + ttlDays * DAY);
      await tx.insert(flakyTests).values({
          projectId, testName, testFile: testFile ?? active?.testFile ?? null,
          firstDetected: active?.firstDetected ?? now, lastSeen: now,
          flakeCount: 0, totalRuns,
          flakeRate: flakeRate.toFixed(4), status: 'ignored', muteSource: 'auto', quarantineExpiresAt: expiresAt,
        })
        .onConflictDoUpdate({
          target: [flakyTests.projectId, flakyTests.testName],
          set: { status: 'ignored', muteSource: 'auto', quarantineExpiresAt: expiresAt, lastSeen: now },
        });
      transitions.push({ testName, event: 'entered', flakeRate, expiresAt, ruleId: decision.ruleId });
    } else if (decision.kind === 'no-match') {
      // No rule owns this test → the project threshold.
      const active = existing?.status === 'active' ? existing : undefined;
      if (!active || !unstable) continue;
      const t = await thresholdDecision(tx, projectId, active, cfg, now);
      if (t) transitions.push(t);
    }
    // exempt / leave → no promotion.
  }
}

/**
 * The plan-051 single-threshold decision for ONE active flaky_tests row.
 * Returns the transition (and applies the mute) if the row crosses the project
 * threshold and clears the clean-slate guard, else null.
 */
async function thresholdDecision(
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

/** Skipped results do not count: CI skips a muted test, which proves nothing. */
async function hasFreshRuns(tx: Tx, projectId: string, testName: string, since: Date, minRuns: number): Promise<boolean> {
  const [{ count }] = await tx.select({ count: sql<number>`count(*)` })
    .from(testResults).innerJoin(testRuns, eq(testResults.testRunId, testRuns.id))
    .where(and(eq(testRuns.projectId, projectId), eq(testResults.testName, testName), ne(testResults.status, 'skipped'), gt(testResults.createdAt, since)));
  return Number(count) >= minRuns;
}
