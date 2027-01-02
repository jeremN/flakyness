import { beforeEach, expect, it, vi } from 'vitest';
import type { Project } from '../../../app.d';

vi.mock('#lib/server/api.js', () => ({ createApi: vi.fn() }));
import { createApi } from '#lib/server/api.js';
import { load } from './+page.server';

const project: Project = { id: 'p1', name: 'A', createdAt: '2024-01-01', teamId: null };
const getAuditDetail = vi.fn();
vi.mocked(createApi).mockReturnValue({ getAuditDetail } as unknown as ReturnType<typeof createApi>);
beforeEach(() => void getAuditDetail.mockReset());

const event = (selectedProject: Project | null) => ({
  parent: async () => ({ selectedProject }),
  params: { auditId: 'a1' },
  locals: { sessionToken: 'sess-1', clientIp: '203.0.113.7' },
});
// What kit's error() throws.
const httpError = async (status: number) => {
  const { error } = await import('@sveltejs/kit');
  try {
    error(status, 'x');
  } catch (e) {
    return e;
  }
};

it('loads the audit of the project', async () => {
  getAuditDetail.mockResolvedValue({ run: {} });
  expect(await load(event(project))).toEqual({ auditDetail: { run: {} }, projectId: 'p1', loadFailed: false, now: expect.any(Number) });
  expect(getAuditDetail).toHaveBeenCalledWith('p1', 'a1');
  expect(createApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
});

it('leaves a 404 to the error page, and offers a retry for anything else', async () => {
  getAuditDetail.mockRejectedValue(await httpError(404));
  await expect(load(event(project))).rejects.toMatchObject({ status: 404 });
  getAuditDetail.mockRejectedValue(await httpError(502));
  expect(await load(event(project))).toMatchObject({ auditDetail: null, loadFailed: true });
});

it('asks nothing without a project', async () => {
  expect(await load(event(null))).toMatchObject({ auditDetail: null, projectId: null, loadFailed: false });
  expect(getAuditDetail).not.toHaveBeenCalled();
});
