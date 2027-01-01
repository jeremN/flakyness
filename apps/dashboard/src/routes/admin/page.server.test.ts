import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('#lib/server/adminApi.js', () => ({
  createAdminApi: vi.fn(),
  AdminApiError: class AdminApiError extends Error {
    statusCode: number;
    constructor(status: number, message: string) {
      super(message);
      this.statusCode = status;
    }
  },
  NotAuthenticatedError: class NotAuthenticatedError extends Error {
    constructor() {
      super('Not signed in.');
    }
  },
}));

import { createAdminApi, AdminApiError, NotAuthenticatedError } from '#lib/server/adminApi.js';
import { load } from './+page.server';

const mockedList = vi.fn();
const mockedListTeams = vi.fn();
vi.mocked(createAdminApi).mockReturnValue({ listProjects: mockedList, listTeams: mockedListTeams } as unknown as ReturnType<typeof createAdminApi>);

beforeEach(() => {
  mockedList.mockReset();
  mockedListTeams.mockReset();
  // Clears createAdminApi's own call history (mockReturnValue survives
  // mockClear), so an identity assertion below only sees this test's own
  // call — see the task-2b review's finding on flaky/page.server.test.ts for
  // why an un-cleared factory mock can make an argument-swap assertion
  // vacuous.
  vi.mocked(createAdminApi).mockClear();
});

const myTeam = { id: 't1', name: 'Boutique', role: 'team_admin' };
function event(sessionToken: string | null, clientIp: string | null = null, isGlobalAdmin = false) {
  return { locals: { sessionToken, clientIp, user: { isGlobalAdmin }, teams: [myTeam] } } as any;
}

describe('routes/admin load', () => {
  it('maps NotAuthenticatedError to adminEnabled=false, without surfacing an error', async () => {
    mockedList.mockRejectedValue(new NotAuthenticatedError());
    const result = (await load(event(null))) as any;
    expect(result).toEqual({ adminProjects: [], adminEnabled: false, assignableTeams: [], now: expect.any(Number) });
  });

  it('returns the project list when signed in', async () => {
    const projects = [{ id: 'p1', name: 'A' }] as any;
    mockedList.mockResolvedValue({ projects });
    const result = (await load(event('sess-1'))) as any;
    expect(result).toEqual({
      adminProjects: projects,
      adminEnabled: true,
      assignableTeams: [{ id: 't1', name: 'Boutique' }],
      now: expect.any(Number),
    });
    // The API refuses this call to anybody but a global admin.
    expect(mockedListTeams).not.toHaveBeenCalled();
  });

  it('gives every team to a global admin', async () => {
    mockedList.mockResolvedValue({ projects: [] });
    mockedListTeams.mockResolvedValue({ teams: [{ id: 't9', name: 'Platform', memberCount: 0 }] });
    const result = (await load(event('sess-1', null, true))) as any;
    expect(result.assignableTeams).toEqual([{ id: 't9', name: 'Platform' }]);
  });

  // Distinct, both non-null: an argument swap (createAdminApi(clientIp,
  // sessionToken)) compiles clean since both are `string | null` — only a
  // call-site assertion with two distinguishable values catches it.
  it('builds the admin client from the request session, not a swapped pair', async () => {
    mockedList.mockResolvedValue({ projects: [] });
    await load(event('sess-1', '203.0.113.7'));
    expect(createAdminApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
  });

  it('surfaces an API failure as an HTTP error, preserving status and message', async () => {
    // 404 (not 502, the generic fallback) so a dropped `instanceof AdminApiError`
    // check — which would collapse `status` to the 502 fallback — fails this
    // assertion instead of surviving it. The message assertion similarly kills a
    // mutant that always uses the fallback 'Failed to load projects' string.
    mockedList.mockRejectedValue(new AdminApiError(404, 'boom'));
    await expect(load(event('sess-1'))).rejects.toMatchObject({
      status: 404,
      body: { message: 'boom' },
    });
  });
});
