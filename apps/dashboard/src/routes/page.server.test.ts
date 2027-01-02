import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Project, ProjectHealth, SessionUser, TestRun } from '../app.d';

vi.mock('#lib/server/api.js', () => ({ createApi: vi.fn(), APIError: class APIError extends Error {} }));

import { createApi } from '#lib/server/api.js';
import { load } from './+page.server';

const project: Project = { id: 'p1', name: 'Project A', createdAt: '2024-01-01', teamId: 't1' };
const health = { totalTests: 3, defaultBranch: 'trunk' } as ProjectHealth;
const runs = [{ id: 'r1' }] as TestRun[];
const admin: SessionUser = { id: 'u1', email: 'a@b.c', displayName: null, isGlobalAdmin: true, mustChangePassword: false };

const getProjectHealth = vi.fn();
const getProjectRuns = vi.fn();
const getAudits = vi.fn();
vi.mocked(createApi).mockReturnValue({ getProjectHealth, getProjectRuns, getAudits } as unknown as ReturnType<typeof createApi>);

beforeEach(() => {
  getProjectHealth.mockReset().mockResolvedValue(health);
  getProjectRuns.mockReset().mockResolvedValue(runs);
  getAudits.mockReset().mockResolvedValue({ runs: [] });
  vi.mocked(createApi).mockClear();
});

const event = (selectedProject: Project | null, locals = {}) => ({
  parent: async () => ({ selectedProject }),
  locals: { sessionToken: null, clientIp: null, user: null, teams: [], ...locals },
});

describe('routes/+page.server load', () => {
  it('returns the health and the latest runs', async () => {
    const result = await load(event(project));
    expect(result).toEqual({ health, recentRuns: runs, latestAudit: null, canManage: false, now: expect.any(Number) });
    expect(getProjectHealth).toHaveBeenCalledWith('p1');
  });

  it('returns the latest audit of the default branch, and does without when it cannot be loaded', async () => {
    getAudits.mockResolvedValue({ runs: [{ id: 'a1' }] });
    expect(await load(event(project))).toMatchObject({ latestAudit: { id: 'a1' } });
    expect(getAudits).toHaveBeenCalledWith('p1', { limit: 1, branch: 'trunk' });
    getAudits.mockRejectedValue(new Error('down'));
    expect(await load(event(project))).toMatchObject({ health, recentRuns: runs, latestAudit: null });
  });

  // `null` is "could not be loaded": an empty list would read as "no runs".
  it('keeps one half when the other fails', async () => {
    getProjectRuns.mockRejectedValue(new Error('down'));
    expect(await load(event(project))).toMatchObject({ health, recentRuns: null });

    getProjectRuns.mockResolvedValue(runs);
    getProjectHealth.mockRejectedValue(new Error('down'));
    expect(await load(event(project))).toMatchObject({ health: null, recentRuns: runs });
  });

  it('calls nothing without a project', async () => {
    expect(await load(event(null))).toMatchObject({ health: null, recentRuns: null, canManage: false });
    expect(createApi).not.toHaveBeenCalled();
  });

  it('lets somebody who may mute tests do so', async () => {
    expect((await load(event(project, { user: admin }))).canManage).toBe(true);
  });

  // Two distinct values: both are `string | null`, so a swapped pair compiles.
  it('builds the client from the request session, not a swapped pair', async () => {
    await load(event(project, { sessionToken: 'sess-1', clientIp: '203.0.113.7' }));
    expect(createApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
  });
});
