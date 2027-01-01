import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('#lib/server/api.js', () => ({ createApi: vi.fn(), APIError: class extends Error {} }));

import { createApi } from '#lib/server/api.js';
import { load } from './+page.server';

const project = { id: 'p1', name: 'Proj', createdAt: '2024-01-01', teamId: null };
const testHistory = {
  testName: 'flaky test', flakyInfo: null, history: [{ id: 'a', errorMessage: '\u001b[31mboom\u001b[39m' }, { id: 'b', errorMessage: null }],
};
const getTestHistory = vi.fn();
const getTestHealth = vi.fn();
vi.mocked(createApi).mockReturnValue({ getTestHistory, getTestHealth } as unknown as ReturnType<typeof createApi>);

beforeEach(() => {
  getTestHistory.mockReset().mockResolvedValue(testHistory);
  getTestHealth.mockReset().mockResolvedValue({ verdict: 'flaky' });
  vi.mocked(createApi).mockClear();
});

const event = (search = '?project=p1') =>
  ({
    params: { testName: 'flaky test' },
    url: new URL(`http://x/tests/flaky%20test${search}`),
    parent: async () => ({ selectedProject: project }),
    locals: { sessionToken: 'sess-1', clientIp: '203.0.113.7', user: { isGlobalAdmin: true }, teams: [] },
  }) as any;

describe('routes/tests/[testName]/+page.server load', () => {
  it('loads the history and the health, without terminal colours in the errors', async () => {
    const result = await load(event());
    expect(getTestHistory).toHaveBeenCalledWith('flaky test', 'p1');
    expect(getTestHealth).toHaveBeenCalledWith('flaky test', 'p1');
    expect(result.testHistory.history.map((run) => run.errorMessage)).toEqual(['boom', null]);
    expect(result).toMatchObject({ health: { verdict: 'flaky' }, projectId: 'p1', canMute: true });
    // Two distinct strings: an argument swap would compile.
    expect(createApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
  });

  it('still shows the history when the health cannot be loaded', async () => {
    getTestHealth.mockRejectedValue(new Error('down'));
    const result = await load(event());
    expect(result.health).toBeNull();
    expect(result.testHistory.history).toHaveLength(2);
  });

  it('fails when the history cannot be loaded', async () => {
    getTestHistory.mockRejectedValue(new Error('down'));
    await expect(load(event())).rejects.toThrow('down');
  });

  it('throws a 400 when the project query parameter is missing', async () => {
    await expect(load(event(''))).rejects.toMatchObject({ status: 400 });
    expect(getTestHistory).not.toHaveBeenCalled();
  });
});
