import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, testRuns, testResults, flakyTests, projects } from '../db';
import { autoPrune } from '../services/retention';

// These tests require the database and ADMIN_TOKEN to be configured
const hasDatabase = !!process.env.DATABASE_URL;
const hasAdminToken = !!process.env.ADMIN_TOKEN;
const describeAdmin = hasDatabase && hasAdminToken ? describe : describe.skip;

let app: typeof import('../index').default;

beforeAll(async () => {
  if (hasDatabase) {
    const module = await import('../index');
    app = module.default;
  }
});

/** Poll `predicate` until it resolves true, or give up after `timeoutMs`. */
async function waitFor(
  predicate: () => Promise<boolean>,
  { timeoutMs = 5000, intervalMs = 100 }: { timeoutMs?: number; intervalMs?: number } = {}
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return false;
}

/**
 * Build a minimal Playwright JSON report with two tests in a single ingest:
 * - "control test (always flaky)": fails on all 3 executions (100% flake
 *   rate) — flaky under any valid threshold, used as a completion signal for
 *   the fire-and-forget updateFlakyTests() call triggered by ingest.
 * - "mildly flaky test": 1 flaky execution out of 3 (~33% flake rate) — well
 *   above the DEFAULT_CONFIG threshold (5%) but below a 0.9 override.
 */
function buildFlakinessReport() {
  const startTime = new Date().toISOString();
  const execution = (status: 'passed' | 'failed') => ({
    results: [{ workerIndex: 0, status, duration: 10, retry: 0, startTime }],
  });
  const flakyExecution = () => ({
    results: [
      { workerIndex: 0, status: 'failed' as const, duration: 10, retry: 0, startTime },
      { workerIndex: 0, status: 'passed' as const, duration: 10, retry: 1, startTime },
    ],
  });

  return {
    config: { version: '1.40.0' },
    suites: [
      {
        title: 'flakiness-config.spec.ts',
        file: 'flakiness-config.spec.ts',
        specs: [
          {
            title: 'control test (always flaky)',
            ok: false,
            tags: [],
            location: { file: 'flakiness-config.spec.ts', line: 5, column: 5 },
            tests: [execution('failed'), execution('failed'), execution('failed')],
          },
          {
            title: 'mildly flaky test',
            ok: true,
            tags: [],
            location: { file: 'flakiness-config.spec.ts', line: 15, column: 5 },
            tests: [execution('passed'), flakyExecution(), execution('passed')],
          },
        ],
      },
    ],
  };
}

describeAdmin('Admin API Integration Tests', () => {
  const adminToken = process.env.ADMIN_TOKEN!;

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
  });

  describe('Authentication', () => {
    it('should reject requests without auth header', async () => {
      const res = await app.request('/api/v1/admin/projects');
      expect(res.status).toBe(401);
      
      const body = await res.json();
      expect(body.error).toContain('Authorization header required');
    });

    it('should reject requests with invalid token', async () => {
      const res = await app.request('/api/v1/admin/projects', {
        headers: { Authorization: 'Bearer invalid-token' },
      });
      expect(res.status).toBe(401);
      
      const body = await res.json();
      expect(body.error).toContain('Invalid admin token');
    });

    it('should accept requests with valid admin token', async () => {
      const res = await app.request('/api/v1/admin/projects', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
    });
  });

  describe('GET /api/v1/admin/projects', () => {
    it('should return projects array with stats', async () => {
      const res = await app.request('/api/v1/admin/projects', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.projects).toBeDefined();
      expect(Array.isArray(body.projects)).toBe(true);

      // Check structure of first project if any exist
      if (body.projects.length > 0) {
        const project = body.projects[0];
        expect(project.id).toBeDefined();
        expect(project.name).toBeDefined();
        expect(typeof project.hasToken).toBe('boolean');
        expect(project.stats).toBeDefined();
      }
    });

    /**
     * Regression test for a correlated-subquery bug: totalRuns, totalTests
     * and activeFlakyTests were built from raw `sql` subqueries that
     * interpolated `${projects.id}` as the correlation column. On this
     * single-table select, Drizzle drops the table qualifier from an
     * interpolated column as "redundant", so it rendered as bare `"id"`
     * inside the subquery -- binding to the SUBQUERY's own table
     * (test_runs.id / flaky_tests.id) instead of the outer projects row, so
     * the predicate was essentially never true. Every project's stats were
     * silently pinned at 0 forever. A `typeof x === 'number'` assertion can
     * never catch this (0 is a number) -- this test seeds real data and
     * asserts on the actual values, scoped to a project it owns (this
     * suite's files run in parallel against one shared database, so
     * table-wide assertions are unsafe).
     */
    it('computes totalRuns, totalTests and activeFlakyTests from real seeded data', async () => {
      const projectName = `stats-test-${Date.now()}`;
      let projectId: string | undefined;
      try {
        const createRes = await app.request('/api/v1/admin/projects', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${adminToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: projectName }),
        });
        expect(createRes.status).toBe(201);
        const created = await createRes.json();
        projectId = created.project.id as string;
        const token = created.token as string;

        // Ingest the same fixture report twice: two test_runs rows, each
        // parsed to 6 results (3 execution entries per spec x 2 specs in
        // buildFlakinessReport()) -> totalTests = 12. A single ingest
        // already gives each test 3 execution entries, meeting the default
        // minRuns=3: "control test" always crosses the default flake
        // threshold (see buildFlakinessReport()'s doc comment), and
        // "mildly flaky test"'s 1/3 flaky executions (~33%) also clears the
        // 5% default -- so both land in flaky_tests as 'active'.
        for (let i = 0; i < 2; i++) {
          const ingestRes = await app.request(
            `/api/v1/reports?branch=main&commit=${'c'.repeat(40)}`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(buildFlakinessReport()),
            }
          );
          expect(ingestRes.status).toBe(201);
        }

        // The background updateFlakyTests() (fired un-awaited by
        // routes/reports.ts, by design) must settle before
        // activeFlakyTests is meaningful -- poll for it, never sleep.
        const currentProjectId = projectId;
        const settled = await waitFor(async () => {
          const rows = await db.query.flakyTests.findMany({
            where: eq(flakyTests.projectId, currentProjectId),
          });
          return rows.filter((r) => r.status === 'active').length >= 2;
        });
        if (!settled) {
          throw new Error(
            'background updateFlakyTests never completed for the stats-test project'
          );
        }

        const res = await app.request('/api/v1/admin/projects', {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        expect(res.status).toBe(200);
        const body = await res.json();
        const project = body.projects.find((p: { id: string }) => p.id === projectId);
        expect(project).toBeDefined();
        expect(project.stats.totalRuns).toBe(2);
        expect(project.stats.totalTests).toBe(12);
        expect(project.stats.activeFlakyTests).toBe(2);
        // An ISO date, like every other date of the API: a raw subquery gives
        // the driver's own text format unless it is mapped.
        const runs = await db.query.testRuns.findMany({ where: eq(testRuns.projectId, currentProjectId) });
        const latest = Math.max(...runs.map((run) => run.createdAt.getTime()));
        expect(project.stats.lastRunAt).toBe(new Date(latest).toISOString());
      } finally {
        if (projectId) {
          await app.request(`/api/v1/admin/projects/${projectId}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${adminToken}` },
          });
        }
      }
    });
  });

  describe('POST /api/v1/admin/projects', () => {
    it('should create a project and return token', async () => {
      const projectName = `test-project-${Date.now()}`;
      
      const res = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: projectName }),
      });
      expect(res.status).toBe(201);
      
      const body = await res.json();
      expect(body.project).toBeDefined();
      expect(body.project.name).toBe(projectName);
      expect(body.token).toBeDefined();
      expect(body.token).toMatch(/^flackyness_/);
      expect(body.warning).toContain('Save this token');
    });

    it('should reject duplicate project names', async () => {
      const projectName = `dup-test-${Date.now()}`;
      
      // Create first project
      await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: projectName }),
      });
      
      // Try to create duplicate
      const res = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: projectName }),
      });
      expect(res.status).toBe(409);
      
      const body = await res.json();
      expect(body.error).toContain('already exists');
    });

    it('should validate required fields', async () => {
      const res = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(400);
    });
  });

  describe('GET /api/v1/admin/health', () => {
    it('should return system health metrics', async () => {
      const res = await app.request('/api/v1/admin/health', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
      
      const body = await res.json();
      expect(body.status).toBe('ok');
      expect(body.timestamp).toBeDefined();
      expect(body.database).toBeDefined();
      expect(typeof body.database.projects).toBe('number');
      expect(typeof body.database.testRuns).toBe('number');
      expect(typeof body.database.testResults).toBe('number');
      expect(typeof body.database.flakyTests).toBe('number');
      expect(body.version).toBeDefined();
    });
  });

  describe('POST /api/v1/admin/projects/:id/rotate-token', () => {
    it('should rotate project token', async () => {
      // Create a project first
      const projectName = `rotate-test-${Date.now()}`;
      const createRes = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: projectName }),
      });
      const { project, token: oldToken } = await createRes.json();
      
      // Rotate the token
      const res = await app.request(`/api/v1/admin/projects/${project.id}/rotate-token`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
      
      const body = await res.json();
      expect(body.token).toBeDefined();
      expect(body.token).not.toBe(oldToken);
      expect(body.warning).toContain('old token is now invalid');
    });

    it('should return 404 for non-existent project', async () => {
      const res = await app.request('/api/v1/admin/projects/00000000-0000-0000-0000-000000000000/rotate-token', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(404);
    });
  });

  describe('DELETE /api/v1/admin/projects/:id', () => {
    it('should delete a project', async () => {
      // Create a project to delete
      const projectName = `delete-test-${Date.now()}`;
      const createRes = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: projectName }),
      });
      const { project } = await createRes.json();
      
      // Delete it
      const res = await app.request(`/api/v1/admin/projects/${project.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
      
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.message).toContain(projectName);
      
      // Verify it's gone
      const listRes = await app.request('/api/v1/admin/projects', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const listBody = await listRes.json();
      const found = listBody.projects.find((p: any) => p.id === project.id);
      expect(found).toBeUndefined();
    });

    it('should return 404 for non-existent project', async () => {
      const res = await app.request('/api/v1/admin/projects/00000000-0000-0000-0000-000000000000', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(404);
    });
  });

  describe('PATCH /api/v1/admin/projects/:id', () => {
    async function createProject(label: string): Promise<string> {
      const res = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: `patch-test-${label}-${Date.now()}` }),
      });
      const body = await res.json();
      return body.project.id as string;
    }

    it('sets flakiness overrides, readable back via PATCH response and GET /projects', async () => {
      const projectId = await createProject('happy-path');

      const patchRes = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ flakeThreshold: 0.2, windowDays: 30, minRuns: 5 }),
      });
      expect(patchRes.status).toBe(200);

      const patchBody = await patchRes.json();
      expect(patchBody.project.flakeThreshold).toBe(0.2);
      expect(patchBody.project.windowDays).toBe(30);
      expect(patchBody.project.minRuns).toBe(5);

      const listRes = await app.request('/api/v1/admin/projects', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const listBody = await listRes.json();
      const found = listBody.projects.find((p: any) => p.id === projectId);
      expect(found).toBeDefined();
      expect(found.flakeThreshold).toBe(0.2);
      expect(found.windowDays).toBe(30);
      expect(found.minRuns).toBe(5);
      expect(found.tokenHash).toBeUndefined();
    });

    it('clears an override back to default with an explicit null', async () => {
      const projectId = await createProject('clear-null');

      await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ flakeThreshold: 0.3 }),
      });

      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ flakeThreshold: null }),
      });
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.project.flakeThreshold).toBeNull();
    });

    it('leaves fields omitted from the body unchanged', async () => {
      const projectId = await createProject('partial-update');

      await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ windowDays: 21, minRuns: 8 }),
      });

      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ minRuns: 12 }),
      });
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.project.windowDays).toBe(21);
      expect(body.project.minRuns).toBe(12);
    });

    it('sets webhookUrl, readable back via PATCH response and GET /projects', async () => {
      const projectId = await createProject('webhook-set');

      const patchRes = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ webhookUrl: 'https://example.com/hooks/flackyness' }),
      });
      expect(patchRes.status).toBe(200);

      const patchBody = await patchRes.json();
      expect(patchBody.project.webhookUrl).toBe('https://example.com/hooks/flackyness');

      const listRes = await app.request('/api/v1/admin/projects', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const listBody = await listRes.json();
      const found = listBody.projects.find((p: any) => p.id === projectId);
      expect(found.webhookUrl).toBe('https://example.com/hooks/flackyness');
    });

    it('clears webhookUrl back to null with an explicit null', async () => {
      const projectId = await createProject('webhook-clear');

      await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ webhookUrl: 'https://example.com/hooks/flackyness' }),
      });

      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ webhookUrl: null }),
      });
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.project.webhookUrl).toBeNull();
    });

    it('rejects a non-http(s) webhookUrl (e.g. ftp://)', async () => {
      const projectId = await createProject('webhook-bad-protocol');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ webhookUrl: 'ftp://example.com/hooks/flackyness' }),
      });
      expect(res.status).toBe(400);
    });

    it('rejects a malformed webhookUrl (not a URL at all)', async () => {
      const projectId = await createProject('webhook-not-url');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ webhookUrl: 'not-a-url' }),
      });
      expect(res.status).toBe(400);
    });

    it('sets and clears webhookKind, and returns it', async () => {
      const projectId = await createProject('webhook-kind-set');

      const setRes = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ webhookKind: 'slack' }),
      });
      expect(setRes.status).toBe(200);
      expect((await setRes.json()).project.webhookKind).toBe('slack');

      const clearedRes = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ webhookKind: null }),
      });
      expect((await clearedRes.json()).project.webhookKind).toBeNull();
    });

    it('sets, lists and clears defaultBranch', async () => {
      const projectId = await createProject('default-branch-set');
      const patch = (defaultBranch: unknown) =>
        app.request(`/api/v1/admin/projects/${projectId}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${adminToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ defaultBranch }),
        });

      const setRes = await patch(' develop ');
      expect(setRes.status).toBe(200);
      expect((await setRes.json()).project.defaultBranch).toBe('develop');

      const listRes = await app.request('/api/v1/admin/projects', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const listed = (await listRes.json()).projects.find((p: any) => p.id === projectId);
      expect(listed.defaultBranch).toBe('develop');

      expect((await patch('   ')).status).toBe(400);
      expect((await patch('x'.repeat(256))).status).toBe(400);
      expect((await (await patch(null)).json()).project.defaultBranch).toBeNull();
    });

    it('rejects an invalid webhookKind', async () => {
      const projectId = await createProject('webhook-kind-invalid');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ webhookKind: 'teams' }),
      });
      expect(res.status).toBe(400);
    });

    it('includes webhookKind in the project list projection', async () => {
      const projectId = await createProject('webhook-kind-list');
      await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ webhookKind: 'generic' }),
      });

      const listRes = await app.request('/api/v1/admin/projects', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const listBody = await listRes.json();
      const found = listBody.projects.find((p: any) => p.id === projectId);
      expect(found.webhookKind).toBe('generic');
    });

    it('rejects an out-of-range flakeThreshold', async () => {
      const projectId = await createProject('bad-threshold');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ flakeThreshold: 1.5 }),
      });
      expect(res.status).toBe(400);
    });

    it('rejects an out-of-range windowDays', async () => {
      const projectId = await createProject('bad-window');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ windowDays: 0 }),
      });
      expect(res.status).toBe(400);
    });

    it('sets retentionDays, readable back via PATCH response and GET /projects', async () => {
      const projectId = await createProject('retention-set');

      const patchRes = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ retentionDays: 30 }),
      });
      expect(patchRes.status).toBe(200);

      const patchBody = await patchRes.json();
      expect(patchBody.project.retentionDays).toBe(30);

      const listRes = await app.request('/api/v1/admin/projects', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const listBody = await listRes.json();
      const found = listBody.projects.find((p: any) => p.id === projectId);
      expect(found.retentionDays).toBe(30);
    });

    it('clears retentionDays back to null (keep forever) with an explicit null', async () => {
      const projectId = await createProject('retention-clear');

      await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ retentionDays: 30 }),
      });

      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ retentionDays: null }),
      });
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.project.retentionDays).toBeNull();
    });

    it('rejects an out-of-range retentionDays', async () => {
      const projectId = await createProject('bad-retention-range');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ retentionDays: 0 }),
      });
      expect(res.status).toBe(400);
    });

    // Test plan #5: retentionDays may never undercut the flakiness windowDays.
    it('rejects retentionDays below the (default) flakiness windowDays', async () => {
      const projectId = await createProject('window-guard-default');

      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        // No windowDays override on this project -> resolves to the
        // built-in default of 14.
        body: JSON.stringify({ retentionDays: 7 }),
      });
      expect(res.status).toBe(400);

      const body = await res.json();
      expect(body.error).toContain('retentionDays (7)');
      expect(body.error).toContain('windowDays (14)');

      // The column must not have been written.
      const listRes = await app.request('/api/v1/admin/projects', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const listBody = await listRes.json();
      const found = listBody.projects.find((p: any) => p.id === projectId);
      expect(found.retentionDays).toBeNull();
    });

    it('validates retentionDays against a windowDays set in the same request body', async () => {
      const projectId = await createProject('window-guard-same-request');

      // retentionDays: 20 would be valid against the default windowDays
      // (14), but this same request also raises windowDays to 30 -- the
      // guard must validate against the new value being written, not the
      // stale stored one.
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ windowDays: 30, retentionDays: 20 }),
      });
      expect(res.status).toBe(400);

      const body = await res.json();
      expect(body.error).toContain('retentionDays (20)');
      expect(body.error).toContain('windowDays (30)');
    });

    it('persists auto-quarantine config and echoes it back', async () => {
      const projectId = await createProject('quarantine-set');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoQuarantineEnabled: true, quarantineThreshold: 0.25, quarantineMinRuns: 5, quarantineTtlDays: 10 }),
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.project.autoQuarantineEnabled).toBe(true);
      expect(Number(body.project.quarantineThreshold)).toBeCloseTo(0.25, 4);
      expect(body.project.quarantineMinRuns).toBe(5);
      expect(body.project.quarantineTtlDays).toBe(10);
    });

    it('rejects a quarantineThreshold below the flakeThreshold', async () => {
      const projectId = await createProject('quarantine-below-threshold');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ flakeThreshold: 0.1, quarantineThreshold: 0.05 }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/must be >= the flakeThreshold/);
    });

    it('rejects a quarantineThreshold below the flakeThreshold reset to default by the same request', async () => {
      const projectId = await createProject('quarantine-below-reset-default');

      // Store an override (0.02) that is BELOW the built-in default (0.05).
      await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ flakeThreshold: 0.02 }),
      });

      // This same request resets flakeThreshold to null (-> default 0.05)
      // while setting quarantineThreshold to 0.03. The guard must validate
      // against the resolved default (0.05), not the stale stored override
      // (0.02) -- 0.03 < 0.05, so this must be rejected.
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ flakeThreshold: null, quarantineThreshold: 0.03 }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/must be >= the flakeThreshold/);
    });

    it('allows a quarantineThreshold equal to the flakeThreshold', async () => {
      const projectId = await createProject('quarantine-equal-threshold');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ flakeThreshold: 0.1, quarantineThreshold: 0.1 }),
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(Number(body.project.quarantineThreshold)).toBeCloseTo(0.1, 4);
    });

    it('rejects an out-of-range quarantineTtlDays', async () => {
      const projectId = await createProject('quarantine-bad-ttl');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ quarantineTtlDays: 0 }),
      });
      expect(res.status).toBe(400);
    });

    it('rejects an empty body', async () => {
      const projectId = await createProject('empty-body');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(400);
    });

    it('returns 404 for a non-existent project', async () => {
      const res = await app.request('/api/v1/admin/projects/00000000-0000-0000-0000-000000000000', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ minRuns: 5 }),
      });
      expect(res.status).toBe(404);
    });

    it('rejects requests without an auth header', async () => {
      const projectId = await createProject('no-auth');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ minRuns: 5 }),
      });
      expect(res.status).toBe(401);
    });

    it('rejects requests with an invalid admin token', async () => {
      const projectId = await createProject('bad-auth');
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer invalid-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ minRuns: 5 }),
      });
      expect(res.status).toBe(401);
    });
  });

  // End-to-end: a project-level flakeThreshold override changes what the
  // fire-and-forget reconciliation triggered by report ingest considers
  // flaky. Reclassification-on-next-ingest is documented, accepted behavior
  // (see docs/API.md), not a bug — this test locks in that the override is
  // actually threaded through, not just stored.
  describe('Per-project flakiness config threading (end-to-end)', () => {
    it('an overridden flakeThreshold suppresses reconciliation for tests below it', async () => {
      const projectName = `flaky-config-e2e-${Date.now()}`;
      const createRes = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: projectName }),
      });
      const { project, token } = await createRes.json();

      const patchRes = await app.request(`/api/v1/admin/projects/${project.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ flakeThreshold: 0.9 }),
      });
      expect(patchRes.status).toBe(200);

      const ingestRes = await app.request(`/api/v1/reports?branch=main&commit=${'c'.repeat(40)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(buildFlakinessReport()),
      });
      expect(ingestRes.status).toBe(201);

      // updateFlakyTests() runs fire-and-forget after the ingest response is
      // sent. The control test is flaky under any valid threshold and is
      // upserted in the same transaction as the mildly-flaky test, so its
      // arrival signals the background job has committed.
      const controlWentActive = await waitFor(async () => {
        const res = await app.request(`/api/v1/projects/${project.id}/flaky-tests?status=all`);
        const body = await res.json();
        const control = body.flakyTests.find((t: { testName: string }) =>
          t.testName.includes('control test')
        );
        return control?.status === 'active';
      });
      expect(controlWentActive).toBe(true);

      const finalRes = await app.request(`/api/v1/projects/${project.id}/flaky-tests?status=all`);
      const finalBody = await finalRes.json();
      const mildlyFlaky = finalBody.flakyTests.find((t: { testName: string }) =>
        t.testName.includes('mildly flaky test')
      );
      expect(mildlyFlaky).toBeUndefined();

      const deleteRes = await app.request(`/api/v1/admin/projects/${project.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(deleteRes.status).toBe(200);
    });
  });

  // This route deletes user data — every test here proves either that
  // nothing was deleted (dry-run, guards) or that exactly the intended rows
  // were deleted (confirmed prune), with `flaky_tests` always intact.
  describe('POST /api/v1/admin/projects/:id/prune', () => {
    async function createPruneProject(label: string): Promise<{ projectId: string; token: string }> {
      const res = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: `prune-test-${label}-${Date.now()}` }),
      });
      const body = await res.json();
      return { projectId: body.project.id as string, token: body.token as string };
    }

    async function setRetentionDays(projectId: string, retentionDays: number): Promise<void> {
      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ retentionDays }),
      });
      expect(res.status).toBe(200);
    }

    /** Ingest a small report and backdate its run's created_at by `daysAgo` days. */
    async function ingestBackdatedRun(token: string, daysAgo: number): Promise<string> {
      const ingestRes = await app.request(`/api/v1/reports?branch=main&commit=${'b'.repeat(40)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(buildFlakinessReport()),
      });
      expect(ingestRes.status).toBe(201);
      const { testRun } = await ingestRes.json();

      const backdated = new Date();
      backdated.setDate(backdated.getDate() - daysAgo);
      await db.update(testRuns).set({ createdAt: backdated }).where(eq(testRuns.id, testRun.id));

      return testRun.id as string;
    }

    async function runSurvives(runId: string): Promise<boolean> {
      const rows = await db.select({ id: testRuns.id }).from(testRuns).where(eq(testRuns.id, runId));
      return rows.length > 0;
    }

    async function resultsCountForRun(runId: string): Promise<number> {
      const rows = await db
        .select({ id: testResults.id })
        .from(testResults)
        .where(eq(testResults.testRunId, runId));
      return rows.length;
    }

    /**
     * Every ingest fires reports.ts's updateFlakyTests() in the background,
     * un-awaited (reports.ts:132-135, by design — ingest doesn't block on
     * recomputation). A test that fabricates `flaky_tests` rows right after
     * ingesting is racing that background reconcile: if it lands *after* the
     * fabrication, it finds the fabricated row, correctly observes it has no
     * backing test_results, and resolves it — flipping any "survives
     * byte-for-byte" assertion underneath us. Don't delete this: wait for the
     * reconcile to demonstrably land before fabricating anything.
     *
     * buildFlakinessReport()'s "control test" always crosses the flake
     * threshold, so a completed reconcile leaves at least one row in
     * flaky_tests for the project — that's the observable signal we poll for.
     */
    async function waitForFlakyReconcile(projectId: string): Promise<void> {
      const settled = await waitFor(async () => {
        const rows = await db.query.flakyTests.findMany({
          where: eq(flakyTests.projectId, projectId),
        });
        return rows.length > 0;
      });
      if (!settled) {
        throw new Error(
          'background updateFlakyTests never completed — reports.ts:135 fires it un-awaited; ' +
            'this test must wait for it before fabricating rows'
        );
      }
    }

    // Test plan #1 — the most important test in this plan: dry-run must
    // delete NOTHING, proven by a follow-up count.
    it('dry-run (no confirm) reports counts and deletes nothing', async () => {
      const { projectId, token } = await createPruneProject('dry-run');
      await setRetentionDays(projectId, 14);
      const runId = await ingestBackdatedRun(token, 30);
      expect(await resultsCountForRun(runId)).toBeGreaterThan(0);

      const res = await app.request(`/api/v1/admin/projects/${projectId}/prune`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.dryRun).toBe(true);
      expect(body.runsToDelete).toBeGreaterThan(0);
      expect(body.resultsToDelete).toBeGreaterThan(0);

      // The rows are still there.
      expect(await runSurvives(runId)).toBe(true);
      expect(await resultsCountForRun(runId)).toBeGreaterThan(0);
    });

    // Test plan #2 — confirmed prune deletes old runs and cascades.
    it('confirmed prune (?confirm=true) deletes old runs and cascades to test_results', async () => {
      const { projectId, token } = await createPruneProject('confirmed');
      await setRetentionDays(projectId, 14);
      const runId = await ingestBackdatedRun(token, 30);

      const res = await app.request(`/api/v1/admin/projects/${projectId}/prune?confirm=true`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.dryRun).toBe(false);
      expect(body.runsDeleted).toBeGreaterThan(0);
      expect(body.resultsDeleted).toBeGreaterThan(0);

      expect(await runSurvives(runId)).toBe(false);
      expect(await resultsCountForRun(runId)).toBe(0);
    });

    // Test plan #3 — a run inside the retention window is untouched.
    it('leaves runs inside the retention window untouched', async () => {
      const { projectId, token } = await createPruneProject('recent-survives');
      await setRetentionDays(projectId, 14);
      const oldRunId = await ingestBackdatedRun(token, 30);
      const recentRunId = await ingestBackdatedRun(token, 1);

      const res = await app.request(`/api/v1/admin/projects/${projectId}/prune?confirm=true`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);

      expect(await runSurvives(oldRunId)).toBe(false);
      expect(await runSurvives(recentRunId)).toBe(true);
      expect(await resultsCountForRun(recentRunId)).toBeGreaterThan(0);
    });

    // AUTO_PRUNE: the same deletion, triggered by an ingest.
    describe('automatic prune after an ingest', () => {
      beforeEach(() => vi.stubEnv('AUTO_PRUNE', undefined));
      afterEach(() => vi.unstubAllEnvs());

      it('deletes only the old runs of the project that received the report', async () => {
        const mine = await createPruneProject('auto-mine');
        const other = await createPruneProject('auto-other');
        await setRetentionDays(mine.projectId, 14);
        await setRetentionDays(other.projectId, 14);
        const oldRun = await ingestBackdatedRun(mine.token, 15);
        const recentRun = await ingestBackdatedRun(mine.token, 13);
        const otherOldRun = await ingestBackdatedRun(other.token, 30);

        vi.stubEnv('AUTO_PRUNE', 'true');
        const newRun = await ingestBackdatedRun(mine.token, 0);

        expect(await waitFor(async () => !(await runSurvives(oldRun)))).toBe(true);
        expect(await resultsCountForRun(oldRun)).toBe(0);
        expect(await runSurvives(recentRun)).toBe(true);
        expect(await runSurvives(newRun)).toBe(true);
        expect(await runSurvives(otherOldRun)).toBe(true);
      });

      it.each([undefined, '', '1', 'false'])('an ingest deletes nothing when AUTO_PRUNE is %j', async (value) => {
        const { projectId, token } = await createPruneProject(`auto-off-${value}`);
        await setRetentionDays(projectId, 14);
        const oldRun = await ingestBackdatedRun(token, 30);

        vi.stubEnv('AUTO_PRUNE', value);
        await ingestBackdatedRun(token, 0);
        await waitForFlakyReconcile(projectId);

        // Nothing signals "no prune happened": watch for the deletion for a while.
        expect(await waitFor(async () => !(await runSurvives(oldRun)), { timeoutMs: 300 })).toBe(false);
      });

      it('keeps everything without a retention, or with one shorter than the flakiness window', async () => {
        const { projectId, token } = await createPruneProject('auto-guards');
        const oldRun = await ingestBackdatedRun(token, 400);
        expect(await autoPrune(projectId)).toBe(0);

        await setRetentionDays(projectId, 20);
        await db.update(projects).set({ windowDays: 30 }).where(eq(projects.id, projectId));
        expect(await autoPrune(projectId)).toBe(0);
        expect(await runSurvives(oldRun)).toBe(true);

        // The control: the same project with a valid pair.
        await db.update(projects).set({ windowDays: 20 }).where(eq(projects.id, projectId));
        expect(await autoPrune(projectId)).toBe(1);
        expect(await runSurvives(oldRun)).toBe(false);
      });
    });

    // Test plan #4 — the single most important regression: flaky_tests (the
    // product's memory, including operator-muted 'ignored' rows) survives a
    // confirmed prune byte-for-byte.
    it('flaky_tests survives a confirmed prune, including an ignored row', async () => {
      const { projectId, token } = await createPruneProject('flaky-survives');
      await setRetentionDays(projectId, 14);
      await ingestBackdatedRun(token, 30);
      // Let the ingest's background updateFlakyTests() settle before we
      // fabricate rows below — see waitForFlakyReconcile()'s comment.
      await waitForFlakyReconcile(projectId);

      const [activeRow] = await db
        .insert(flakyTests)
        .values({
          projectId,
          testName: 'prune-active-flaky',
          testFile: 'prune.spec.ts',
          status: 'active',
          flakeCount: 3,
          totalRuns: 10,
          flakeRate: '0.3000',
        })
        .returning();
      const [ignoredRow] = await db
        .insert(flakyTests)
        .values({
          projectId,
          testName: 'prune-ignored-flaky',
          testFile: 'prune.spec.ts',
          status: 'ignored',
          flakeCount: 5,
          totalRuns: 10,
          flakeRate: '0.5000',
        })
        .returning();

      const res = await app.request(`/api/v1/admin/projects/${projectId}/prune?confirm=true`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.runsDeleted).toBeGreaterThan(0);

      const survivingActive = await db.query.flakyTests.findFirst({
        where: eq(flakyTests.id, activeRow.id),
      });
      const survivingIgnored = await db.query.flakyTests.findFirst({
        where: eq(flakyTests.id, ignoredRow.id),
      });
      expect(survivingActive).toEqual(activeRow);
      expect(survivingIgnored).toEqual(ignoredRow);
      expect(survivingIgnored?.status).toBe('ignored');
    });

    // Test plan #5 covered in the PATCH describe block above
    // ('rejects retentionDays below the (default) flakiness windowDays').

    // Test plan #6 — windowDays may be raised *after* retentionDays was set,
    // leaving a stale, now-invalid stored pair. The prune route must re-check
    // the guard itself rather than trusting the stored values.
    it('re-checks the window guard at prune time for a stale stored pair', async () => {
      const { projectId, token } = await createPruneProject('window-guard-prune');
      await setRetentionDays(projectId, 30); // valid while windowDays defaults to 14
      const raiseRes = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ windowDays: 60 }), // now retentionDays(30) < windowDays(60)
      });
      expect(raiseRes.status).toBe(200);

      const runId = await ingestBackdatedRun(token, 45);

      const res = await app.request(`/api/v1/admin/projects/${projectId}/prune?confirm=true`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain('retentionDays (30)');
      expect(body.error).toContain('windowDays (60)');

      expect(await runSurvives(runId)).toBe(true);
    });

    // Test plan #7 — pruning without a configured retention is always a
    // mistake (NULL means keep forever).
    it('rejects pruning when no retention is configured', async () => {
      const { projectId, token } = await createPruneProject('no-retention');
      const runId = await ingestBackdatedRun(token, 400);

      const res = await app.request(`/api/v1/admin/projects/${projectId}/prune?confirm=true`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain('No retention configured');

      expect(await runSurvives(runId)).toBe(true);
    });

    // Test plan #8 — the route is actually behind the admin auth gate.
    it('rejects requests without an auth header', async () => {
      const { projectId } = await createPruneProject('no-auth');
      const res = await app.request(`/api/v1/admin/projects/${projectId}/prune`, {
        method: 'POST',
      });
      expect(res.status).toBe(401);
    });

    it('rejects requests with an invalid admin token', async () => {
      const { projectId } = await createPruneProject('bad-auth');
      const res = await app.request(`/api/v1/admin/projects/${projectId}/prune`, {
        method: 'POST',
        headers: { Authorization: 'Bearer invalid-token' },
      });
      expect(res.status).toBe(401);
    });

    it('returns 404 for a non-existent project', async () => {
      const res = await app.request(
        '/api/v1/admin/projects/00000000-0000-0000-0000-000000000000/prune',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        }
      );
      expect(res.status).toBe(404);
    });

    it('returns 400 for a malformed project id', async () => {
      const res = await app.request('/api/v1/admin/projects/not-a-uuid/prune', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(400);
    });
  });

  describe('Quarantine Rules API', () => {
    async function createRulesProject(label: string): Promise<string> {
      const res = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: `rules-test-${label}-${Date.now()}` }),
      });
      const body = await res.json();
      return body.project.id as string;
    }

    async function createRule(projectId: string, overrides: Record<string, unknown> = {}) {
      const res = await app.request(`/api/v1/admin/projects/${projectId}/rules`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'quarantine',
          conditionType: 'flake_rate',
          flakeThreshold: 0.2,
          ...overrides,
        }),
      });
      return res;
    }

    it('creates a rule and returns it with a numeric flakeThreshold (201)', async () => {
      const projectId = await createRulesProject('create');
      const res = await createRule(projectId, { name: 'my rule', flakeThreshold: 0.3 });
      expect(res.status).toBe(201);

      const body = await res.json();
      expect(body.rule.id).toBeDefined();
      expect(body.rule.name).toBe('my rule');
      expect(body.rule.action).toBe('quarantine');
      expect(body.rule.conditionType).toBe('flake_rate');
      expect(typeof body.rule.flakeThreshold).toBe('number');
      expect(body.rule.flakeThreshold).toBeCloseTo(0.3, 4);
    });

    it('rejects an exempt rule that also sets a conditionType (400)', async () => {
      const projectId = await createRulesProject('exempt-with-condition');
      const res = await createRule(projectId, {
        action: 'exempt',
        conditionType: 'flake_rate',
        flakeThreshold: 0.2,
      });
      expect(res.status).toBe(400);
    });

    it('rejects a consecutive rule missing consecutiveFailures (400)', async () => {
      const projectId = await createRulesProject('consecutive-missing-count');
      const res = await createRule(projectId, {
        conditionType: 'consecutive',
        flakeThreshold: undefined,
      });
      expect(res.status).toBe(400);
    });

    // globToRegExp (services/rules.ts) escapes every regex metacharacter and
    // never throws, so there is no string that fails the schema's glob
    // refine — an "invalid glob" input does not exist. Instead this proves a
    // valid glob round-trips through create untouched.
    it('round-trips a valid glob selector through create', async () => {
      const projectId = await createRulesProject('valid-glob');
      const res = await createRule(projectId, { selectorBranch: 'release/*' });
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.rule.selectorBranch).toBe('release/*');
    });

    it('lists rules ordered by position, not insertion order', async () => {
      const projectId = await createRulesProject('ordering');
      // Seeded out of insertion order: the first rule created gets the
      // highest position, the last created gets the lowest. If the route
      // ever drops `.orderBy(position)`, this list would come back in
      // insertion order (high, mid, low) instead of position order.
      const high = await (await createRule(projectId, { name: 'high', position: 10 })).json();
      const low = await (await createRule(projectId, { name: 'low', position: 1 })).json();
      const mid = await (await createRule(projectId, { name: 'mid', position: 5 })).json();

      const res = await app.request(`/api/v1/admin/projects/${projectId}/rules`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.rules.map((r: { id: string }) => r.id)).toEqual([
        low.rule.id,
        mid.rule.id,
        high.rule.id,
      ]);
    });

    it('patches a threshold and reflects it in the response', async () => {
      const projectId = await createRulesProject('patch-threshold');
      const created = await (await createRule(projectId, { flakeThreshold: 0.2 })).json();

      const res = await app.request(
        `/api/v1/admin/projects/${projectId}/rules/${created.rule.id}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${adminToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ flakeThreshold: 0.5 }),
        }
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.rule.flakeThreshold).toBeCloseTo(0.5, 4);
    });

    it('rejects a patch that would leave the rule inconsistent (400)', async () => {
      const projectId = await createRulesProject('patch-inconsistent');
      const created = await (
        await createRule(projectId, { conditionType: 'flake_rate', flakeThreshold: 0.2 })
      ).json();

      // Flipping action to 'exempt' while the merged row still carries the
      // flake_rate condition from the existing row must be rejected — an
      // exempt rule takes no condition.
      const res = await app.request(
        `/api/v1/admin/projects/${projectId}/rules/${created.rule.id}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${adminToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'exempt' }),
        }
      );
      expect(res.status).toBe(400);
    });

    it('reorders rules given the exact id set and persists the new positions', async () => {
      const projectId = await createRulesProject('reorder');
      const first = await (await createRule(projectId, { name: 'first' })).json();
      const second = await (await createRule(projectId, { name: 'second' })).json();
      const third = await (await createRule(projectId, { name: 'third' })).json();

      const res = await app.request(`/api/v1/admin/projects/${projectId}/rules/reorder`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          order: [third.rule.id, first.rule.id, second.rule.id],
        }),
      });
      expect(res.status).toBe(200);
      expect((await res.json()).success).toBe(true);

      const listRes = await app.request(`/api/v1/admin/projects/${projectId}/rules`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const listBody = await listRes.json();
      expect(listBody.rules.map((r: { id: string }) => r.id)).toEqual([
        third.rule.id,
        first.rule.id,
        second.rule.id,
      ]);
      expect(listBody.rules.map((r: { position: number }) => r.position)).toEqual([0, 1, 2]);
    });

    it('rejects a reorder whose id set does not match the project\'s current rules (400)', async () => {
      const projectId = await createRulesProject('reorder-mismatch');
      const first = await (await createRule(projectId, { name: 'first' })).json();
      await createRule(projectId, { name: 'second' });

      // Missing the second rule's id -- not the project's exact current set.
      const res = await app.request(`/api/v1/admin/projects/${projectId}/rules/reorder`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ order: [first.rule.id] }),
      });
      expect(res.status).toBe(400);
    });

    it('deletes a rule (200), then 404s on a second delete', async () => {
      const projectId = await createRulesProject('delete');
      const created = await (await createRule(projectId)).json();

      const firstDelete = await app.request(
        `/api/v1/admin/projects/${projectId}/rules/${created.rule.id}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } }
      );
      expect(firstDelete.status).toBe(200);
      expect((await firstDelete.json()).success).toBe(true);

      const secondDelete = await app.request(
        `/api/v1/admin/projects/${projectId}/rules/${created.rule.id}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } }
      );
      expect(secondDelete.status).toBe(404);
    });

    it('returns 404 for a ruleId from another project (PATCH and DELETE)', async () => {
      const projectA = await createRulesProject('cross-project-a');
      const projectB = await createRulesProject('cross-project-b');
      const created = await (await createRule(projectA)).json();

      const patchRes = await app.request(
        `/api/v1/admin/projects/${projectB}/rules/${created.rule.id}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${adminToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: 'hijacked' }),
        }
      );
      expect(patchRes.status).toBe(404);

      const deleteRes = await app.request(
        `/api/v1/admin/projects/${projectB}/rules/${created.rule.id}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } }
      );
      expect(deleteRes.status).toBe(404);

      // Still there under its own project, proving the DELETE above was a
      // true no-op rather than an id-only match that ignored projectId.
      const listRes = await app.request(`/api/v1/admin/projects/${projectA}/rules`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const listBody = await listRes.json();
      expect(listBody.rules.map((r: { id: string }) => r.id)).toContain(created.rule.id);
    });

    it('rejects a reorder whose id set contains duplicates (400)', async () => {
      const projectId = await createRulesProject('reorder-duplicate');
      const first = await (await createRule(projectId, { name: 'first' })).json();
      await createRule(projectId, { name: 'second' });

      // Same length and membership as the current set, but `first.rule.id`
      // is repeated instead of including the second rule's id — must still
      // be rejected, not silently accepted.
      const res = await app.request(`/api/v1/admin/projects/${projectId}/rules/reorder`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ order: [first.rule.id, first.rule.id] }),
      });
      expect(res.status).toBe(400);
    });

    it('returns 404 for POST rule on a non-existent project', async () => {
      const res = await createRule('00000000-0000-0000-0000-000000000000');
      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.error).toBe('Project not found');
    });

    it('returns 404 for GET rules on a non-existent project', async () => {
      const res = await app.request(
        '/api/v1/admin/projects/00000000-0000-0000-0000-000000000000/rules',
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.error).toBe('Project not found');
    });
  });

  describe('Project team assignment', () => {
    it('creates a project assigned to a team', async () => {
      const teamRes = await app.request('/api/v1/admin/teams', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: `assign-${crypto.randomUUID().slice(0, 8)}` }),
      });
      const teamId = (await teamRes.json()).team.id;

      const res = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: `p-${crypto.randomUUID().slice(0, 8)}`, teamId }),
      });
      expect(res.status).toBe(201);
      expect((await res.json()).project.teamId).toBe(teamId);
    });

    it('400s on a teamId that does not exist (rather than a 500 from the FK)', async () => {
      const res = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: `p-${crypto.randomUUID().slice(0, 8)}`, teamId: crypto.randomUUID() }),
      });
      expect(res.status).toBe(400);
    });

    it('reassigns a project to another team via PATCH', async () => {
      const makeTeam = async () => {
        const res = await app.request('/api/v1/admin/teams', {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ name: `re-${crypto.randomUUID().slice(0, 8)}` }),
        });
        return (await res.json()).team.id;
      };
      const teamA = await makeTeam();
      const teamB = await makeTeam();

      const created = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: `p-${crypto.randomUUID().slice(0, 8)}`, teamId: teamA }),
      });
      const projectId = (await created.json()).project.id;

      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ teamId: teamB }),
      });
      expect(res.status).toBe(200);

      const [row] = await db.select().from(projects).where(eq(projects.id, projectId));
      expect(row.teamId).toBe(teamB);
    });

    it('unassigns a project when teamId is explicitly null', async () => {
      const teamRes = await app.request('/api/v1/admin/teams', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: `un-${crypto.randomUUID().slice(0, 8)}` }),
      });
      const teamId = (await teamRes.json()).team.id;

      const created = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: `p-${crypto.randomUUID().slice(0, 8)}`, teamId }),
      });
      const projectId = (await created.json()).project.id;

      const res = await app.request(`/api/v1/admin/projects/${projectId}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ teamId: null }),
      });
      expect(res.status).toBe(200);

      const [row] = await db.select().from(projects).where(eq(projects.id, projectId));
      expect(row.teamId).toBeNull();
    });

    it('returns teamId in the admin project list', async () => {
      const teamRes = await app.request('/api/v1/admin/teams', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: `list-${crypto.randomUUID().slice(0, 8)}` }),
      });
      const teamId = (await teamRes.json()).team.id;

      const created = await app.request('/api/v1/admin/projects', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: `p-${crypto.randomUUID().slice(0, 8)}`, teamId }),
      });
      const projectId = (await created.json()).project.id;

      const list = await app.request('/api/v1/admin/projects', { headers: authHeaders() });
      const found = (await list.json()).projects.find((p: { id: string }) => p.id === projectId);
      expect(found.teamId).toBe(teamId);
    });
  });
});
