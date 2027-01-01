import type { PageServerLoad, Actions } from './$types';
import { error, fail } from '@sveltejs/kit';
import { CONFIG_DEFAULTS, toPercent } from '#lib/admin-validation.js';
import { createAdminApi, AdminApiError, NotAuthenticatedError } from '#lib/server/adminApi.js';
import { validateRuleForm, buildRulePayload } from '#lib/rules-validation.js';

export const load: PageServerLoad = async ({ params, parent, locals }) => {
  const adminApi = createAdminApi(locals.sessionToken, locals.clientIp);

  // The root layout already has the public project list: an unknown project is
  // a 404 without spending an admin call.
  //
  // Ordering note (Task 2 review, I1/M1): this runs — and can 404 on an
  // unknown project id — *before* `adminApi.listRules` below gets a chance to
  // reject with NotAuthenticatedError for a caller with no session, so a
  // request's status depends on whether the project exists: 404 for an unknown
  // id, 403 for a real one.
  //
  // That ordering IS correct, as of Task 3 (landed in 60a424d). It reads like
  // an existence oracle only if an anonymous caller can reach this load with an
  // unscoped project list — and neither half holds any more: `hooks.server.ts`
  // redirects anonymous traffic before `load` ever runs, and `parent()`'s
  // `getProjects()` is now team-scoped. So 404-before-403 is the right
  // existence-hiding answer here, the same convention the API itself uses.
  //
  // Do not reorder this to check auth first; that would just move the guard
  // back to a synchronous `locals.sessionToken` check this task deliberately
  // avoided (see NotAuthenticatedError's docstring in adminApi.ts).
  const { projects, apiError } = await parent();
  // Distinguish "API unreachable" (empty list because the public fetch failed)
  // from a genuinely-missing project, so a down API doesn't masquerade as a 404.
  if (apiError) throw error(502, apiError);
  const project = projects.find((p) => p.id === params.projectId);
  if (!project) throw error(404, 'Project not found');

  let rules;
  let adminProjects;
  try {
    [{ rules }, { projects: adminProjects }] = await Promise.all([
      adminApi.listRules(params.projectId),
      adminApi.listProjects(),
    ]);
  } catch (e) {
    const status = e instanceof NotAuthenticatedError ? 403 : e instanceof AdminApiError ? e.statusCode : 502;
    throw error(status, e instanceof Error ? e.message : 'Failed to load rules');
  }

  // What happens to a test that no rule matches, in the units the page shows.
  const settings = adminProjects.find((p) => p.id === params.projectId);
  return {
    project,
    rules,
    fallback: {
      enabled: settings?.autoQuarantineEnabled ?? false,
      percent: settings?.quarantineThreshold != null ? toPercent(settings.quarantineThreshold) : CONFIG_DEFAULTS.quarantineThreshold,
      days: settings?.quarantineTtlDays ?? CONFIG_DEFAULTS.quarantineTtlDays,
    },
  };
};

// Maps an adminApi throw to the right `fail`, tagged with the action name so
// the page can route feedback to the correct spot.
function actionError(action: string, e: unknown) {
  if (e instanceof NotAuthenticatedError) return fail(403, { action, message: e.message });
  if (e instanceof AdminApiError) return fail(e.statusCode, { action, message: e.message });
  return fail(502, { action, message: 'Unexpected error contacting the API.' });
}

// Every string field the rule form submits. Collected into a flat record so
// validateRuleForm / buildRulePayload can operate on it.
const RULE_FIELDS = [
  'name', 'selectorBranch', 'selectorFile', 'selectorTag',
  'action', 'conditionType', 'flakeThreshold', 'minRuns',
  'windowDays', 'consecutiveFailures', 'ttlDays',
];

function readRuleForm(form: FormData): Record<string, string> {
  const raw: Record<string, string> = {};
  for (const f of RULE_FIELDS) raw[f] = String(form.get(f) ?? '');
  return raw;
}

export const actions = {
  create: async ({ request, params, locals }) => {
    const adminApi = createAdminApi(locals.sessionToken, locals.clientIp);
    const form = await request.formData();
    const raw = readRuleForm(form);
    const { valid, errors } = validateRuleForm(raw);
    if (!valid) return fail(400, { action: 'create', errors });
    try {
      await adminApi.createRule(params.projectId, buildRulePayload(raw, form.get('enabled') != null));
      return { action: 'create', success: true };
    } catch (e) {
      return actionError('create', e);
    }
  },

  update: async ({ request, params, locals }) => {
    const adminApi = createAdminApi(locals.sessionToken, locals.clientIp);
    const form = await request.formData();
    const ruleId = String(form.get('ruleId') ?? '');
    if (ruleId === '') return fail(400, { action: 'update', message: 'Missing rule id.' });
    const raw = readRuleForm(form);
    const { valid, errors } = validateRuleForm(raw);
    if (!valid) return fail(400, { action: 'update', errors });
    try {
      await adminApi.patchRule(params.projectId, ruleId, buildRulePayload(raw, form.get('enabled') != null));
      return { action: 'update', success: true };
    } catch (e) {
      return actionError('update', e);
    }
  },

  toggle: async ({ request, params, locals }) => {
    const adminApi = createAdminApi(locals.sessionToken, locals.clientIp);
    const form = await request.formData();
    const ruleId = String(form.get('ruleId') ?? '');
    if (ruleId === '') return fail(400, { action: 'toggle', message: 'Missing rule id.' });
    const enabled = String(form.get('enabled') ?? '') === 'true';
    try {
      await adminApi.patchRule(params.projectId, ruleId, { enabled });
      return { action: 'toggle', success: true };
    } catch (e) {
      return actionError('toggle', e);
    }
  },

  delete: async ({ request, params, locals }) => {
    const adminApi = createAdminApi(locals.sessionToken, locals.clientIp);
    const form = await request.formData();
    const ruleId = String(form.get('ruleId') ?? '');
    if (ruleId === '') return fail(400, { action: 'delete', message: 'Missing rule id.' });
    try {
      await adminApi.deleteRule(params.projectId, ruleId);
      return { action: 'delete', success: true };
    } catch (e) {
      return actionError('delete', e);
    }
  },

  reorder: async ({ request, params, locals }) => {
    const adminApi = createAdminApi(locals.sessionToken, locals.clientIp);
    const form = await request.formData();
    const ruleId = String(form.get('ruleId') ?? '');
    // `direction` comes from the menu of a rule, `to` (a position) from a drop.
    const direction = String(form.get('direction') ?? '');
    const to = String(form.get('to') ?? '');
    if (ruleId === '' || (direction !== 'up' && direction !== 'down' && !/^\d+$/.test(to))) {
      return fail(400, { action: 'reorder', message: 'Invalid reorder request.' });
    }

    // Source the current order server-side — the reorder API demands the exact
    // current id set, so a stale client order can't be trusted.
    let order: string[];
    try {
      const { rules } = await adminApi.listRules(params.projectId);
      order = rules.map((r) => r.id);
    } catch (e) {
      return actionError('reorder', e);
    }

    const idx = order.indexOf(ruleId);
    if (idx === -1) return fail(400, { action: 'reorder', message: 'Rule not found.' });
    const target = direction === 'up' ? idx - 1 : direction === 'down' ? idx + 1 : Number(to);
    if (target < 0 || target >= order.length || target === idx) {
      // Already there, or at the end in that direction: no API call.
      return { action: 'reorder', success: true };
    }
    order.splice(target, 0, ...order.splice(idx, 1));

    try {
      await adminApi.reorderRules(params.projectId, order);
      return { action: 'reorder', success: true };
    } catch (e) {
      return actionError('reorder', e);
    }
  },
} satisfies Actions;
