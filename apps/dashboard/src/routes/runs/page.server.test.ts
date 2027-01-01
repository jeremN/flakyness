import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Project } from '../../app.d';

vi.mock('#lib/server/api.js', () => ({ createApi: vi.fn() }));

import { createApi } from '#lib/server/api.js';
import { load } from './+page.server';

const project: Project = { id: 'p1', name: 'Project A', createdAt: '2024-01-01', teamId: null };
const list = { runs: [], counts: { all: 0, failed: 0, passed: 0 }, branches: [], defaultBranch: 'main', lastRunAt: null };
const getRunList = vi.fn();
vi.mocked(createApi).mockReturnValue({ getRunList } as unknown as ReturnType<typeof createApi>);

beforeEach(() => {
  getRunList.mockReset().mockResolvedValue(list);
  vi.mocked(createApi).mockClear();
});

const run = (search = '', selectedProject: Project | null = project) =>
  load({
    url: new URL(`http://x/runs${search}`),
    parent: async () => ({ selectedProject }),
    locals: { sessionToken: 'sess-1', clientIp: '203.0.113.7' },
  });

describe('routes/runs/+page.server load', () => {
  it('asks for the newest runs, as the signed-in user', async () => {
    const result = await run();
    expect(createApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
    expect(getRunList).toHaveBeenCalledWith('p1', { limit: 50, offset: 0, status: null, branch: null });
    expect(result).toMatchObject({ list, filters: { status: null, branch: null, page: 1 } });
  });

  it('reads the filters and the page from the address', async () => {
    await run('?status=failed&branch=fix/cart&page=3');
    expect(getRunList).toHaveBeenCalledWith('p1', { limit: 50, offset: 100, status: 'failed', branch: 'fix/cart' });
  });

  it('ignores filters it does not know', async () => {
    await run('?status=x&branch=&page=-2');
    expect(getRunList).toHaveBeenCalledWith('p1', { limit: 50, offset: 0, status: null, branch: null });
  });

  it('loads nothing without a project', async () => {
    expect((await run('', null)).list).toBeNull();
    expect(getRunList).not.toHaveBeenCalled();
  });
});
