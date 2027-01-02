/// <reference types="@sveltejs/kit" />

// API types matching the backend
export interface Project {
  id: string;
  name: string;
  createdAt: string;
  teamId: string | null;
}

export interface FlakyTest {
  id: string;
  testName: string;
  testFile: string;
  firstDetected: string;
  lastSeen: string;
  flakeCount: number;
  totalRuns: number;
  flakeRate: string;
  status: 'active' | 'resolved' | 'ignored';
}

export interface TestRun {
  id: string;
  branch: string;
  commitSha: string;
  pipelineId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  totalTests: number;
  passed: number;
  failed: number;
  skipped: number;
  flaky: number;
  createdAt: string;
}

export type RunOutcome = 'failed' | 'passed';

// GET /api/v1/projects/:id/runs
export interface RunList {
  runs: TestRun[];
  // Follows the branch filter, not the outcome filter.
  counts: { all: number; failed: number; passed: number };
  branches: string[];
  defaultBranch: string;
  lastRunAt: string | null;
}

export type AuditCategory = 'a11y' | 'seo' | 'perf';

/** Means from 0 to 1. `null`: not measured. */
export type AuditScores = Record<AuditCategory, number | null>;

export interface AuditRun {
  id: string;
  branch: string;
  commitSha: string | null;
  pipelineId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  // One per address and device.
  pageCount: number;
  failedPages: number;
  scores: AuditScores;
}

// GET /api/v1/projects/:id/audits
export interface AuditList {
  runs: AuditRun[];
  // The most recently audited first, whatever the branch filter.
  branches: string[];
  defaultBranch: string;
}

export type AuditSeverity = 'critical' | 'serious' | 'moderate' | 'minor' | 'info';

interface AuditPlace {
  url: string;
  device: string;
}

export interface AuditResult extends AuditPlace {
  category: AuditCategory;
  score: string | null;
  metrics: Record<string, number> | null;
  issues: { id: string; severity: AuditSeverity; message: string; count?: number }[];
}

// Mirrors apps/api/src/services/audits.ts.
export type AuditRegression = AuditPlace & { category: AuditCategory } & (
    | { kind: 'score'; previous: number; current: number }
    | { kind: 'metric'; metric: string; previous: number; current: number }
    | { kind: 'new_issue'; issueId: string; severity: AuditSeverity; message: string }
  );

// GET /api/v1/projects/:id/audits/:runId
export interface AuditDetail {
  run: AuditRun & {
    pageErrors: (AuditPlace & { error: string })[] | null;
    toolName: string | null;
    toolVersion: string | null;
  };
  results: AuditResult[];
  truncated: boolean;
  previousRunId: string | null;
  previousScores: AuditScores | null;
  regressions: AuditRegression[];
}

// Mirrors apps/api/src/services/verdict.ts.
export type Verdict = 'healthy' | 'flaky' | 'broken' | 'failing' | 'insufficient-data';

export type AttentionVerdict = 'broken' | 'failing' | 'flaky';

export interface AttentionTest {
  testName: string;
  verdict: AttentionVerdict;
  unstableCommits: number;
  totalCommits: number;
  consecutiveFailures: number;
  failingSince: string | null;
  // Oldest first.
  recent: string[];
  lastError: string | null;
  // `null` when there is no flaky-test record to mute.
  flakyTestId: string | null;
}

// GET /api/v1/projects/:id/health
// A test that got slower, or stopped running, on the default branch.
export interface TestChanges {
  slowdown: { beforeMs: number; nowMs: number; since: string } | null;
  missing: { lastSeen: string; missedRuns: number } | null;
}

// A whole suite that is no longer sent, while the project sends others.
export interface StoppedSuite {
  lastRunId: string;
  lastRunAt: string;
  tests: number;
  // One test of the suite, to recognise it.
  firstTest: string;
  firstFile: string | null;
}

export interface ProjectHealth {
  windowDays: number;
  minRuns: number;
  defaultBranch: string;
  lastRunAt: string | null;
  totalTests: number;
  counts: Record<Verdict, number>;
  attentionCounts: Record<AttentionVerdict, number>;
  attention: AttentionTest[];
  muted: { total: number; firstName: string | null };
  slower: { total: number; firstName: string | null };
  missing: { total: number; firstName: string | null };
  // Largest first.
  stoppedSuites: StoppedSuite[];
  // `null`, not 0, on a day without runs.
  daily: { date: string; runs: number; failed: number | null; retried: number | null }[];
}

// One test of GET /api/v1/projects/:id/tests
export interface ListedTest extends TestChanges {
  testName: string;
  testFile: string | null;
  verdict: Verdict;
  unstableCommits: number;
  totalCommits: number;
  consecutiveFailures: number;
  failingSince: string | null;
  // Oldest first.
  recent: string[];
  totalRuns: number;
  // `null`, not 0, for a test that did not run in the window.
  flakeRate: number | null;
  lastSeen: string | null;
  muted: boolean;
  mutedAt: string | null;
  // `null` when there is no flaky-test record to mute.
  flakyTestId: string | null;
}

export interface ProjectTests {
  windowDays: number;
  minRuns: number;
  defaultBranch: string;
  lastRunAt: string | null;
  // Most urgent first.
  tests: ListedTest[];
}

// GET /api/v1/tests/:testName/health
export interface TestHealth extends TestChanges {
  testName: string;
  windowDays: number;
  minRuns: number;
  flakeThreshold: number;
  defaultBranch: string;
  lastRunAt: string | null;
  verdict: Verdict;
  unstableCommits: number;
  totalCommits: number;
  consecutiveFailures: number;
  failingSince: string | null;
  recent: string[];
  totalRuns: number;
  passed: number;
  failed: number;
  flaky: number;
  flakeRate: number | null;
  avgDurationMs: number | null;
  lastPassedAt: string | null;
  flakyTestId: string | null;
  muted: { at: string | null; automatic: boolean; until: string | null } | null;
  latestFailure: {
    runId: string;
    branch: string;
    commitSha: string;
    createdAt: string;
    status: string;
    message: string | null;
    stack: string | null;
  } | null;
  daily: ProjectHealth['daily'];
}

// One row from GET /api/v1/projects/:id/runs/:runId's `results` array — a
// single test's outcome within that one run. `id` is deliberately omitted:
// the API doesn't expose `test_results.id` here (testName is unique within
// a run, so index-based keying is sufficient — see runs/[runId]/+page.svelte).
export interface RunResult {
  testName: string;
  testFile: string | null;
  status: string;
  durationMs: number | null;
  retryCount: number | null;
  errorMessage: string | null;
  tags: string[] | null;
  annotations: { type: string; description?: string }[] | null;
  failureDetail: {
    errors: { message?: string; stack?: string; snippet?: string; value?: string }[];
    stdout?: string;
    stderr?: string;
    attachments?: { name: string; contentType: string; path?: string }[];
  } | null;
  // What the test did before this run on the same branch. `null` unless the
  // result is `failed` or `flaky`.
  earlier: { runs: number; problems: number; failedInARow: number } | null;
}

export interface RunDetail {
  run: TestRun;
  results: RunResult[];
  truncated: boolean;
  // Slowest first.
  slowest: { testName: string; durationMs: number }[];
}

export interface TestHistory {
  testName: string;
  flakyInfo: FlakyTest | null;
  stats: {
    totalRuns: number;
    passed: number;
    failed: number;
    flaky: number;
    skipped: number;
    avgDuration: number;
  };
  history: Array<{
    id: string;
    runId: string;
    testFile: string | null;
    status: string;
    durationMs: number | null;
    retryCount: number | null;
    errorMessage: string | null;
    tags: string[] | null;
    annotations: { type: string; description?: string }[] | null;
    createdAt: string;
    branch: string;
    commitSha: string;
  }>;
}

export interface AdminProject {
  id: string;
  name: string;
  gitlabProjectId: string | null;
  hasToken: boolean;
  createdAt: string;
  flakeThreshold: number | null;
  windowDays: number | null;
  minRuns: number | null;
  defaultBranch: string | null;
  webhookUrl: string | null;
  webhookKind: 'slack' | 'generic' | null;
  retentionDays: number | null;
  autoQuarantineEnabled: boolean;
  quarantineThreshold: number | null;
  quarantineMinRuns: number | null;
  quarantineTtlDays: number | null;
  teamId: string | null;
  stats: {
    totalRuns: number;
    totalTests: number;
    activeFlakyTests: number;
    lastRunAt: string | null;
  };
}

export interface QuarantineRule {
  id: string;
  projectId: string;
  position: number;
  name: string | null;
  enabled: boolean;
  selectorBranch: string | null;
  selectorFile: string | null;
  selectorTag: string | null;
  action: 'quarantine' | 'exempt';
  conditionType: 'flake_rate' | 'consecutive' | null;
  flakeThreshold: number | null;
  minRuns: number | null;
  windowDays: number | null;
  consecutiveFailures: number | null;
  ttlDays: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectResult {
  project: { id: string; name: string; gitlabProjectId: string | null; createdAt: string };
  token: string;
  warning: string;
}

export interface RotateTokenResult {
  project: { id: string; name: string };
  token: string;
  warning: string;
}

export interface PruneResult {
  dryRun: boolean;
  cutoff: string;
  runsToDelete?: number;
  resultsToDelete?: number;
  runsDeleted?: number;
  resultsDeleted?: number;
}

export interface TeamSummary {
  id: string;
  name: string;
  role: 'team_admin' | 'member';
}

export interface SessionUser {
  id: string;
  email: string;
  displayName: string | null;
  isGlobalAdmin: boolean;
  mustChangePassword: boolean;
}

export interface AdminUser extends SessionUser {
  createdAt: string;
  lastLoginAt: string | null;
  teams: TeamSummary[];
}

export interface AdminTeam {
  id: string;
  name: string;
  createdAt: string;
  memberCount: number;
  projectCount: number;
}

declare global {
  namespace App {
    interface Locals {
      user: SessionUser | null;
      teams: TeamSummary[];
      sessionToken: string | null;
      // The browser's address, forwarded to the API as X-Forwarded-For so its
      // rate limiters key per user instead of per dashboard container
      // (Task 0). Populated in Task 3 from event.getClientAddress().
      clientIp: string | null;
    }
  }
}
