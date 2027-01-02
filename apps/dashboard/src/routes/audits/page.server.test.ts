import { beforeEach, expect, it, vi } from 'vitest';
import type { Project } from '../../app.d';

vi.mock('#lib/server/api.js', () => ({ createApi: vi.fn() }));
import { createApi } from '#lib/server/api.js';
import { load } from './+page.server';

const project: Project = { id: 'p1', name: 'A', createdAt: '2024-01-01', teamId: null };
const getAudits = vi.fn();
vi.mocked(createApi).mockReturnValue({ getAudits } as unknown as ReturnType<typeof createApi>);
const answer = (branches: string[]) => ({ runs: [], branches, defaultBranch: 'main' });

beforeEach(() => void getAudits.mockReset());

const event = (selectedProject: Project | null, search = '') => ({
  url: new URL(`http://x/audits${search}`),
  parent: async () => ({ selectedProject }),
  locals: { sessionToken: 'sess-1', clientIp: '203.0.113.7' },
});

it('asks once for the branch of the address', async () => {
  const audits = answer(['main', 'dev']);
  getAudits.mockResolvedValue(audits);
  expect(await load(event(project, '?branch=dev'))).toEqual({ audits, branch: 'dev' });
  expect(getAudits.mock.calls).toEqual([['p1', { limit: 30, branch: 'dev' }]]);
  expect(createApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
});

it('asks again for one branch when the answer mixes several', async () => {
  getAudits.mockResolvedValue(answer(['dev', 'main']));
  expect((await load(event(project))).branch).toBe('main');
  expect(getAudits.mock.calls).toEqual([['p1', { limit: 30, branch: null }], ['p1', { limit: 30, branch: 'main' }]]);
});

it('asks once when a single branch is audited', async () => {
  getAudits.mockResolvedValue(answer(['dev']));
  expect((await load(event(project))).branch).toBe('dev');
  expect(getAudits).toHaveBeenCalledTimes(1);
});

it('asks nothing without a project', async () => {
  expect(await load(event(null))).toEqual({ audits: null, branch: null });
  expect(getAudits).not.toHaveBeenCalled();
});
