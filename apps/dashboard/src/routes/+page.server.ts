import type { Actions } from './$types';
import { createApi } from '#lib/server/api.js';
import { setStatus } from '#lib/server/mute.js';
import { canMuteTests } from '#lib/permissions.js';
import type { Project, SessionUser, TeamSummary } from '../app.d';

// Typed locally (rather than via `./$types`' `PageServerLoad`) so that importing
// `load` from a test keeps its precise, inferred return type instead of widening
// to `PageServerLoad`'s generic default (which includes `void`).
interface PageServerLoadEvent {
  parent: () => Promise<{ selectedProject: Project | null }>;
  locals: {
    sessionToken: string | null;
    clientIp: string | null;
    user: SessionUser | null;
    teams: TeamSummary[];
  };
}

export async function load({ parent, locals }: PageServerLoadEvent) {
  const { selectedProject } = await parent();
  // Ages ("12 min") are computed from this, so the server and the browser
  // render the same text.
  const now = Date.now();

  if (!selectedProject) {
    return { health: null, recentRuns: null, latestAudit: null, canManage: false, now };
  }

  const api = createApi(locals.sessionToken, locals.clientIp);
  const loadingHealth = api.getProjectHealth(selectedProject.id);
  const [health, recentRuns, audits] = await Promise.allSettled([
    loadingHealth,
    api.getProjectRuns(selectedProject.id, 4),
    // Only the default branch: an audit of somebody's branch says nothing about the project.
    loadingHealth.then(({ defaultBranch }) => api.getAudits(selectedProject.id, { limit: 1, branch: defaultBranch })),
  ]);

  // `null` means "could not be loaded", which the page says; it never shows an
  // empty list instead.
  return {
    health: health.status === 'fulfilled' ? health.value : null,
    recentRuns: recentRuns.status === 'fulfilled' ? recentRuns.value : null,
    // Most projects have no audit, and this page is about the tests: without
    // one, or when it could not be loaded, its card is left out.
    latestAudit: audits.status === 'fulfilled' ? (audits.value.runs[0] ?? null) : null,
    // Muting a test and managing the project's token follow the same rule.
    canManage: canMuteTests(locals.user, locals.teams, selectedProject),
    now,
  };
}

export const actions = { setStatus } satisfies Actions;
