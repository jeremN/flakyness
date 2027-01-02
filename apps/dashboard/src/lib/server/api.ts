import { PUBLIC_API_URL } from '$app/env/public';
import { READ_TOKEN } from '$app/env/private';
import { error, isHttpError } from '@sveltejs/kit';
import { SESSION_COOKIE } from '../session';
import type {
  AuditDetail,
  AuditList,
  Project,
  ProjectHealth,
  TestRun,
  RunDetail,
  RunList,
  RunOutcome,
  TestHistory,
  ProjectTests,
  TestHealth,
} from '../../app.d';

const API_URL = PUBLIC_API_URL || 'http://localhost:8080';

export class APIError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public endpoint: string
  ) {
    super(message);
    this.name = 'APIError';
  }
}

export function createApi(sessionToken: string | null, clientIp: string | null) {
  function buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    // BOTH credentials when a session exists. Since backlog #41 the API's
    // readAuth admits a validated session on its own, so the bearer is no
    // longer required for a signed-in user. It is still sent for API versions
    // before #41, where readAuth looked ONLY at the Authorization header and a
    // cookie alone 401'd on a READ_TOKEN-hardened install.
    //
    // Sending both does not weaken team scoping: the API resolves the session
    // first and the bearer only as a fallback, the precedence rule stated at
    // middleware/access.ts:42-43 — "A user session outranks a bearer token
    // when both are present: the session is the more specific credential, and
    // the dashboard forwards both." This function is the "forwards both" half
    // of that contract.
    //
    // The bearer goes out ONLY together with a session (backlog #36). The API
    // treats a bare READ_TOKEN as an unscoped reader that sees every team's
    // projects, so sending it alone would turn a missing session into an
    // escalation. Without a session this request is anonymous: a
    // READ_TOKEN-hardened API answers 401, which is a denial.
    if (sessionToken) {
      headers.Cookie = `${SESSION_COOKIE}=${sessionToken}`;
      if (READ_TOKEN) {
        headers.Authorization = `Bearer ${READ_TOKEN}`;
      }
    }
    // Delta §D1.2. Set only when present: an empty X-Forwarded-For would key
    // every such request into one bucket instead of falling back to the
    // socket address, which is the opposite of the intent.
    if (clientIp) headers['X-Forwarded-For'] = clientIp;
    return headers;
  }

  async function fetchJson<T>(path: string): Promise<T> {
    try {
      // Server-only by construction: this module lives under $lib/server, which
      // SvelteKit refuses to bundle into client code. READ_TOKEN must never be
      // exposed to the browser, which is also why it is NOT prefixed PUBLIC_
      // (unlike PUBLIC_API_URL above).
      const headers = buildHeaders();

      const response = await fetch(`${API_URL}${path}`, { headers });

      // A 401 here means the API has READ_TOKEN set and this dashboard either
      // has none or has the wrong one (or the call had no session: the bearer
      // only goes out with one, backlog #36). Without this branch the generic message
      // below would blame the network, sending the operator to debug
      // connectivity for a configuration problem.
      if (response.status === 401) {
        throw error(
          500,
          `The Flackyness API rejected this dashboard's read credentials for ${path}. ` +
            'The API has READ_TOKEN set; set the same value as READ_TOKEN in the ' +
            "dashboard's environment."
        );
      }

      if (!response.ok) {
        throw error(
          response.status >= 500 ? 502 : response.status,
          `API request failed (${response.status}) for ${path}`
        );
      }

      return response.json();
    } catch (err) {
      if (isHttpError(err)) {
        throw err;
      }
      // Network errors, etc.
      throw error(503, `Cannot reach the Flackyness API (${API_URL}). Is it running?`);
    }
  }

  return {
    async getProjects(): Promise<Project[]> {
      const data = await fetchJson<{ projects: Project[] }>('/api/v1/projects');
      return data.projects;
    },

    async getProjectHealth(projectId: string): Promise<ProjectHealth> {
      return fetchJson<ProjectHealth>(`/api/v1/projects/${projectId}/health`);
    },

    /** Every test of the project. Without `days`, over the project's own window. */
    async getProjectTests(projectId: string, days: number | null = null): Promise<ProjectTests> {
      const query = days === null ? '' : `?days=${days}`;
      return fetchJson<ProjectTests>(`/api/v1/projects/${projectId}/tests${query}`);
    },

    async getProjectRuns(projectId: string, limit: number = 20): Promise<TestRun[]> {
      const data = await fetchJson<{ runs: TestRun[] }>(
        `/api/v1/projects/${projectId}/runs?limit=${limit}`
      );
      return data.runs;
    },

    /** One page of runs, with the counts and the branches to filter by. */
    async getRunList(
      projectId: string,
      query: { limit: number; offset: number; status: RunOutcome | null; branch: string | null }
    ): Promise<RunList> {
      const params = new URLSearchParams({ limit: String(query.limit), offset: String(query.offset) });
      if (query.status) params.set('status', query.status);
      if (query.branch) params.set('branch', query.branch);
      return fetchJson<RunList>(`/api/v1/projects/${projectId}/runs?${params}`);
    },

    async getRunDetail(projectId: string, runId: string, status?: string): Promise<RunDetail> {
      const query = status !== undefined ? `?status=${status}` : '';
      return fetchJson<RunDetail>(`/api/v1/projects/${projectId}/runs/${runId}${query}`);
    },

    /** The latest audits, newest first, of one branch or of all of them. */
    async getAudits(projectId: string, query: { limit: number; branch: string | null }): Promise<AuditList> {
      const params = new URLSearchParams({ limit: String(query.limit) });
      if (query.branch) params.set('branch', query.branch);
      return fetchJson<AuditList>(`/api/v1/projects/${projectId}/audits?${params}`);
    },

    async getAuditDetail(projectId: string, auditId: string): Promise<AuditDetail> {
      return fetchJson<AuditDetail>(`/api/v1/projects/${projectId}/audits/${encodeURIComponent(auditId)}`);
    },

    async getTestHistory(testName: string, projectId: string): Promise<TestHistory> {
      const encodedName = encodeURIComponent(testName);
      return fetchJson<TestHistory>(`/api/v1/tests/${encodedName}/history?project=${projectId}`);
    },

    async getTestHealth(testName: string, projectId: string): Promise<TestHealth> {
      const encodedName = encodeURIComponent(testName);
      return fetchJson<TestHealth>(`/api/v1/tests/${encodedName}/health?project=${projectId}`);
    },

    /**
     * Mute or unmute a flaky test.
     *
     * Throws APIError rather than SvelteKit's error() — unlike every read above,
     * this is called from a form action, which must answer with fail() so the
     * message renders beside the form instead of replacing the page.
     */
    async setFlakyStatus(id: string, status: 'ignored' | 'active'): Promise<void> {
      const path = `/api/v1/tests/flaky/${id}`;
      let response: Response;
      try {
        response = await fetch(`${API_URL}${path}`, {
          method: 'PATCH',
          headers: { ...buildHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        });
      } catch {
        throw new APIError(503, `Cannot reach the Flackyness API (${API_URL}).`, path);
      }
      if (!response.ok) {
        throw new APIError(response.status, `Failed to update status`, path);
      }
    },
  };
}
