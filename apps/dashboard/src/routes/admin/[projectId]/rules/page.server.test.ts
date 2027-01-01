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
import { load, actions } from './+page.server';

const mockedListRules = vi.fn();
const mockedListProjects = vi.fn();
const mockedCreate = vi.fn();
const mockedPatch = vi.fn();
const mockedDelete = vi.fn();
const mockedReorder = vi.fn();

vi.mocked(createAdminApi).mockReturnValue({
  listRules: mockedListRules,
  listProjects: mockedListProjects,
  createRule: mockedCreate,
  patchRule: mockedPatch,
  deleteRule: mockedDelete,
  reorderRules: mockedReorder,
} as unknown as ReturnType<typeof createAdminApi>);

const project = { id: 'p1', name: 'Proj', stats: { totalRuns: 0, activeFlakyTests: 0 } } as any;
const settings = { id: 'p1', autoQuarantineEnabled: true, quarantineThreshold: 0.3, quarantineTtlDays: null };
const ruleRow = (id: string, position: number) => ({ id, position }) as any;

function formEvent(
  fields: Record<string, string>,
  id = 'p1',
  sessionToken: string | null = 'sess-1',
  clientIp: string | null = null
) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return {
    request: { formData: async () => fd },
    params: { projectId: id },
    locals: { sessionToken, clientIp },
  } as any;
}

// A parent() stub returning the root layout's public project list. `load` reads
// projects from here (not an admin call) — see +page.server.ts.
const parentWith = (projects: unknown[], apiError: string | null = null) =>
  (async () => ({ projects, apiError })) as any;

function loadEvent(
  projectId: string,
  parent: () => Promise<unknown>,
  sessionToken: string | null = 'sess-1',
  clientIp: string | null = null
) {
  return { params: { projectId }, parent, locals: { sessionToken, clientIp } } as any;
}

beforeEach(() => {
  mockedListRules.mockReset();
  mockedListProjects.mockReset().mockResolvedValue({ projects: [settings] });
  mockedCreate.mockReset();
  mockedPatch.mockReset();
  mockedDelete.mockReset();
  mockedReorder.mockReset();
  // Clears createAdminApi's own call history (mockReturnValue survives
  // mockClear), so an identity assertion below only sees this test's own
  // call — see the task-2b review's finding on flaky/page.server.test.ts for
  // why an un-cleared factory mock can make an argument-swap assertion
  // vacuous.
  vi.mocked(createAdminApi).mockClear();
});

describe('rules load', () => {
  it('returns the project (from the parent public list) and its rules', async () => {
    mockedListRules.mockResolvedValue({ rules: [ruleRow('r1', 0)] });
    const result = await load(loadEvent('p1', parentWith([project])));
    expect(result).toEqual({
      project,
      rules: [ruleRow('r1', 0)],
      fallback: { enabled: true, percent: 30, days: 7 },
    });
  });

  it('falls back to the default threshold of an unset project', async () => {
    mockedListRules.mockResolvedValue({ rules: [] });
    mockedListProjects.mockResolvedValue({
      projects: [{ id: 'p1', autoQuarantineEnabled: false, quarantineThreshold: null, quarantineTtlDays: 3 }],
    });
    const result = (await load(loadEvent('p1', parentWith([project])))) as any;
    expect(result.fallback).toEqual({ enabled: false, percent: 20, days: 3 });
  });

  it('maps NotAuthenticatedError to a 403 fail', async () => {
    mockedListRules.mockRejectedValue(new NotAuthenticatedError());
    await expect(load(loadEvent('p1', parentWith([project]), null))).rejects.toMatchObject({ status: 403 });
  });

  it('404s when the project is not in the parent list (and never fetches rules)', async () => {
    await expect(
      load(loadEvent('nope', parentWith([project])))
    ).rejects.toMatchObject({ status: 404 });
    expect(mockedListRules).not.toHaveBeenCalled();
  });

  it('forwards an AdminApiError status from the rules fetch', async () => {
    mockedListRules.mockRejectedValue(new AdminApiError(503, 'API down'));
    await expect(
      load(loadEvent('p1', parentWith([project])))
    ).rejects.toMatchObject({ status: 503 });
  });

  it('surfaces the parent apiError as a 502 rather than a misleading 404', async () => {
    // An unreachable public API leaves parent().projects empty; without the
    // apiError guard the missing project would 404 (claiming it does not exist)
    // instead of reporting the outage.
    await expect(
      load(loadEvent('p1', parentWith([], 'Cannot reach the Flackyness API.')))
    ).rejects.toMatchObject({ status: 502 });
    expect(mockedListRules).not.toHaveBeenCalled();
  });

  // Distinct, both non-null: an argument swap (createAdminApi(clientIp,
  // sessionToken)) compiles clean since both are `string | null` — only a
  // call-site assertion with two distinguishable values catches it.
  it('builds the admin client from the request session, not a swapped pair', async () => {
    mockedListRules.mockResolvedValue({ rules: [] });
    await load(loadEvent('p1', parentWith([project]), 'sess-1', '203.0.113.7'));
    expect(createAdminApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
  });
});

describe('create action', () => {
  it('rejects an invalid rule before calling the API', async () => {
    const result = (await actions.create(formEvent({ action: 'exempt', conditionType: 'flake_rate' }))) as any;
    expect(result.status).toBe(400);
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('builds the payload and creates on valid input', async () => {
    mockedCreate.mockResolvedValue({ rule: {} as any });
    const result = (await actions.create(
      formEvent({ action: 'quarantine', conditionType: 'flake_rate', flakeThreshold: '30', selectorBranch: 'main', enabled: 'on' })
    )) as any;
    expect(mockedCreate).toHaveBeenCalledWith('p1', expect.objectContaining({
      action: 'quarantine', conditionType: 'flake_rate', flakeThreshold: 0.3, selectorBranch: 'main', enabled: true,
    }));
    expect(result).toMatchObject({ action: 'create', success: true });
  });

  it('forwards an API 400 as a fail with the API message', async () => {
    mockedCreate.mockRejectedValue(new AdminApiError(400, 'flake_rate needs flakeThreshold'));
    const result = (await actions.create(
      formEvent({ action: 'quarantine', conditionType: 'flake_rate', flakeThreshold: '30' })
    )) as any;
    expect(result.status).toBe(400);
    expect(result.data.message).toBe('flake_rate needs flakeThreshold');
  });

  it('maps a NotAuthenticatedError from the API to a 403 fail', async () => {
    const err = new NotAuthenticatedError();
    mockedCreate.mockRejectedValue(err);
    const result = (await actions.create(
      formEvent({ action: 'quarantine', conditionType: 'flake_rate', flakeThreshold: '30' }, 'p1', null)
    )) as any;
    expect(result.status).toBe(403);
    expect(result.data).toMatchObject({ action: 'create', message: err.message });
  });

  // Distinct, both non-null: an argument swap (createAdminApi(clientIp,
  // sessionToken)) compiles clean since both are `string | null` — only a
  // call-site assertion with two distinguishable values catches it. `load`'s
  // own identity test covers only `load`'s call site, not this one — each
  // action builds its own client (task-2b review, single-call-site gap).
  it('builds the admin client from the request session, not a swapped pair', async () => {
    mockedCreate.mockResolvedValue({ rule: {} as any });
    await actions.create(
      formEvent({ action: 'quarantine', conditionType: 'flake_rate', flakeThreshold: '30' }, 'p1', 'sess-1', '203.0.113.7')
    );
    expect(createAdminApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
  });
});

describe('update action', () => {
  it('fails when ruleId is missing', async () => {
    const result = (await actions.update(formEvent({ action: 'exempt' }))) as any;
    expect(result.status).toBe(400);
    expect(mockedPatch).not.toHaveBeenCalled();
  });

  it('patches the rule with the built payload', async () => {
    mockedPatch.mockResolvedValue({ rule: {} as any });
    await actions.update(formEvent({ ruleId: 'r1', action: 'exempt' }));
    expect(mockedPatch).toHaveBeenCalledWith('p1', 'r1', expect.objectContaining({ action: 'exempt', conditionType: null }));
  });

  it('rejects an invalid rule before calling the API', async () => {
    const result = (await actions.update(
      formEvent({ ruleId: 'r1', action: 'exempt', conditionType: 'flake_rate' })
    )) as any;
    expect(result.status).toBe(400);
    expect(result.data.errors).toBeTruthy();
    expect(mockedPatch).not.toHaveBeenCalled();
  });

  it('forwards an API error as a fail with the API message', async () => {
    mockedPatch.mockRejectedValue(new AdminApiError(400, 'flake_rate needs flakeThreshold'));
    const result = (await actions.update(
      formEvent({ ruleId: 'r1', action: 'quarantine', conditionType: 'flake_rate', flakeThreshold: '30' })
    )) as any;
    expect(result.status).toBe(400);
    expect(result.data.message).toBe('flake_rate needs flakeThreshold');
  });

  it('maps a NotAuthenticatedError from the API to a 403 fail', async () => {
    mockedPatch.mockRejectedValue(new NotAuthenticatedError());
    const result = (await actions.update(formEvent({ ruleId: 'r1', action: 'exempt' }, 'p1', null))) as any;
    expect(result.status).toBe(403);
  });

  // Distinct, both non-null: an argument swap (createAdminApi(clientIp,
  // sessionToken)) compiles clean since both are `string | null` — only a
  // call-site assertion with two distinguishable values catches it.
  it('builds the admin client from the request session, not a swapped pair', async () => {
    mockedPatch.mockResolvedValue({ rule: {} as any });
    await actions.update(formEvent({ ruleId: 'r1', action: 'exempt' }, 'p1', 'sess-1', '203.0.113.7'));
    expect(createAdminApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
  });
});

describe('toggle action', () => {
  it('patches only the enabled flag to the requested value', async () => {
    mockedPatch.mockResolvedValue({ rule: {} as any });
    await actions.toggle(formEvent({ ruleId: 'r1', enabled: 'false' }));
    expect(mockedPatch).toHaveBeenCalledWith('p1', 'r1', { enabled: false });
  });

  it('fails when ruleId is missing', async () => {
    const result = (await actions.toggle(formEvent({ enabled: 'true' }))) as any;
    expect(result.status).toBe(400);
    expect(mockedPatch).not.toHaveBeenCalled();
  });

  it('forwards an API error as a fail with the API message', async () => {
    mockedPatch.mockRejectedValue(new AdminApiError(409, 'conflict'));
    const result = (await actions.toggle(formEvent({ ruleId: 'r1', enabled: 'true' }))) as any;
    expect(result.status).toBe(409);
    expect(result.data.message).toBe('conflict');
  });

  it('maps a NotAuthenticatedError from the API to a 403 fail', async () => {
    mockedPatch.mockRejectedValue(new NotAuthenticatedError());
    const result = (await actions.toggle(formEvent({ ruleId: 'r1', enabled: 'true' }, 'p1', null))) as any;
    expect(result.status).toBe(403);
  });

  // Distinct, both non-null: an argument swap (createAdminApi(clientIp,
  // sessionToken)) compiles clean since both are `string | null` — only a
  // call-site assertion with two distinguishable values catches it.
  it('builds the admin client from the request session, not a swapped pair', async () => {
    mockedPatch.mockResolvedValue({ rule: {} as any });
    await actions.toggle(formEvent({ ruleId: 'r1', enabled: 'true' }, 'p1', 'sess-1', '203.0.113.7'));
    expect(createAdminApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
  });
});

describe('delete action', () => {
  it('deletes the rule by id', async () => {
    mockedDelete.mockResolvedValue({ success: true });
    const result = (await actions.delete(formEvent({ ruleId: 'r1' }))) as any;
    expect(mockedDelete).toHaveBeenCalledWith('p1', 'r1');
    expect(result).toMatchObject({ action: 'delete', success: true });
  });

  it('fails when ruleId is missing', async () => {
    const result = (await actions.delete(formEvent({}))) as any;
    expect(result.status).toBe(400);
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('forwards an API error as a fail with the API message', async () => {
    mockedDelete.mockRejectedValue(new AdminApiError(409, 'in use'));
    const result = (await actions.delete(formEvent({ ruleId: 'r1' }))) as any;
    expect(result.status).toBe(409);
    expect(result.data.message).toBe('in use');
  });

  it('maps a non-AdminApiError throw to a generic 502', async () => {
    mockedDelete.mockRejectedValue(new Error('boom'));
    const result = (await actions.delete(formEvent({ ruleId: 'r1' }))) as any;
    expect(result.status).toBe(502);
  });

  it('maps a NotAuthenticatedError from the API to a 403 fail', async () => {
    mockedDelete.mockRejectedValue(new NotAuthenticatedError());
    const result = (await actions.delete(formEvent({ ruleId: 'r1' }, 'p1', null))) as any;
    expect(result.status).toBe(403);
  });

  // Distinct, both non-null: an argument swap (createAdminApi(clientIp,
  // sessionToken)) compiles clean since both are `string | null` — only a
  // call-site assertion with two distinguishable values catches it.
  it('builds the admin client from the request session, not a swapped pair', async () => {
    mockedDelete.mockResolvedValue({ success: true });
    await actions.delete(formEvent({ ruleId: 'r1' }, 'p1', 'sess-1', '203.0.113.7'));
    expect(createAdminApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
  });
});

describe('reorder action', () => {
  it('re-fetches the current order, swaps up, and posts the full set', async () => {
    mockedListRules.mockResolvedValue({ rules: [ruleRow('r1', 0), ruleRow('r2', 1)] });
    mockedReorder.mockResolvedValue({ success: true });
    await actions.reorder(formEvent({ ruleId: 'r2', direction: 'up' }));
    expect(mockedReorder).toHaveBeenCalledWith('p1', ['r2', 'r1']);
  });

  it('is a guarded no-op at the top (no API call)', async () => {
    mockedListRules.mockResolvedValue({ rules: [ruleRow('r1', 0), ruleRow('r2', 1)] });
    const result = (await actions.reorder(formEvent({ ruleId: 'r1', direction: 'up' }))) as any;
    expect(mockedReorder).not.toHaveBeenCalled();
    expect(result).toMatchObject({ action: 'reorder', success: true });
  });

  it('re-fetches the current order, swaps down, and posts the full set', async () => {
    mockedListRules.mockResolvedValue({ rules: [ruleRow('r1', 0), ruleRow('r2', 1)] });
    mockedReorder.mockResolvedValue({ success: true });
    await actions.reorder(formEvent({ ruleId: 'r1', direction: 'down' }));
    expect(mockedReorder).toHaveBeenCalledWith('p1', ['r2', 'r1']);
  });

  it('is a guarded no-op at the bottom (no API call)', async () => {
    mockedListRules.mockResolvedValue({ rules: [ruleRow('r1', 0), ruleRow('r2', 1)] });
    const result = (await actions.reorder(formEvent({ ruleId: 'r2', direction: 'down' }))) as any;
    expect(mockedReorder).not.toHaveBeenCalled();
    expect(result).toMatchObject({ action: 'reorder', success: true });
  });

  // A drop sends the position where the rule lands.
  it.each([
    ['r1', '2', ['r2', 'r3', 'r1']],
    ['r3', '0', ['r3', 'r1', 'r2']],
  ])('moves %s to position %s', async (ruleId, to, order) => {
    mockedListRules.mockResolvedValue({ rules: [ruleRow('r1', 0), ruleRow('r2', 1), ruleRow('r3', 2)] });
    await actions.reorder(formEvent({ ruleId, to }));
    expect(mockedReorder).toHaveBeenCalledWith('p1', order);
  });

  it.each(['0', '9'])('does not call the API for position %s of r1', async (to) => {
    mockedListRules.mockResolvedValue({ rules: [ruleRow('r1', 0), ruleRow('r2', 1)] });
    await actions.reorder(formEvent({ ruleId: 'r1', to }));
    expect(mockedReorder).not.toHaveBeenCalled();
  });

  it('rejects a bad direction', async () => {
    const result = (await actions.reorder(formEvent({ ruleId: 'r1', direction: 'sideways' }))) as any;
    expect(result.status).toBe(400);
    expect(mockedListRules).not.toHaveBeenCalled();
  });

  it('fails when the rule id is not in the current order', async () => {
    mockedListRules.mockResolvedValue({ rules: [ruleRow('r1', 0), ruleRow('r2', 1)] });
    const result = (await actions.reorder(formEvent({ ruleId: 'missing', direction: 'up' }))) as any;
    expect(result.status).toBe(400);
    expect(mockedReorder).not.toHaveBeenCalled();
  });

  it('forwards an AdminApiError from the re-fetch as a fail', async () => {
    mockedListRules.mockRejectedValue(new AdminApiError(503, 'API down'));
    const result = (await actions.reorder(formEvent({ ruleId: 'r1', direction: 'up' }))) as any;
    expect(result.status).toBe(503);
    expect(mockedReorder).not.toHaveBeenCalled();
  });

  it('forwards an AdminApiError from the reorder call itself as a fail', async () => {
    mockedListRules.mockResolvedValue({ rules: [ruleRow('r1', 0), ruleRow('r2', 1)] });
    mockedReorder.mockRejectedValue(new AdminApiError(500, 'db down'));
    const result = (await actions.reorder(formEvent({ ruleId: 'r2', direction: 'up' }))) as any;
    expect(result.status).toBe(500);
  });

  it('maps a NotAuthenticatedError from the re-fetch to a 403 fail', async () => {
    mockedListRules.mockRejectedValue(new NotAuthenticatedError());
    const result = (await actions.reorder(formEvent({ ruleId: 'r1', direction: 'up' }, 'p1', null))) as any;
    expect(result.status).toBe(403);
    expect(mockedReorder).not.toHaveBeenCalled();
  });

  // Distinct, both non-null: an argument swap (createAdminApi(clientIp,
  // sessionToken)) compiles clean since both are `string | null` — only a
  // call-site assertion with two distinguishable values catches it. `reorder`
  // builds one adminApi instance and reuses it for both listRules and
  // reorderRules, so one assertion covers that whole call site.
  it('builds the admin client from the request session, not a swapped pair', async () => {
    mockedListRules.mockResolvedValue({ rules: [ruleRow('r1', 0), ruleRow('r2', 1)] });
    mockedReorder.mockResolvedValue({ success: true });
    await actions.reorder(formEvent({ ruleId: 'r2', direction: 'up' }, 'p1', 'sess-1', '203.0.113.7'));
    expect(createAdminApi).toHaveBeenCalledWith('sess-1', '203.0.113.7');
  });
});
