import { error } from '@sveltejs/kit';
import { AdminApiError, createAdminApi, NotAuthenticatedError } from '#lib/server/adminApi.js';
import type { AdminProject, SessionUser, TeamSummary } from '../../app.d';

interface Locals {
  user: SessionUser | null;
  teams: TeamSummary[];
  sessionToken: string | null;
  clientIp: string | null;
}

/** The list of projects, shown by /admin and, behind its dialog, by /admin/new. */
export async function loadProjectList({ user, teams, sessionToken, clientIp }: Locals) {
  const adminApi = createAdminApi(sessionToken, clientIp);
  // Ages ("12 min ago") are computed from this on the server and in the browser.
  const now = Date.now();
  try {
    const [{ projects }, known] = await Promise.all([
      adminApi.listProjects(),
      // Only a global admin may list every team; the others see projects of their own.
      user?.isGlobalAdmin ? adminApi.listTeams() : { teams },
    ]);
    return {
      adminProjects: projects,
      adminEnabled: true,
      assignableTeams: known.teams.map(({ id, name }) => ({ id, name })),
      now,
    };
  } catch (e) {
    if (e instanceof NotAuthenticatedError) {
      return { adminProjects: [] as AdminProject[], adminEnabled: false, assignableTeams: [], now };
    }
    const status = e instanceof AdminApiError ? e.statusCode : 502;
    throw error(status, e instanceof Error ? e.message : 'Failed to load projects');
  }
}
