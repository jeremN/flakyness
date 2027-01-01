import type { Actions } from './$types';
import { createApi } from '#lib/server/api.js';
import { setStatus } from '#lib/server/mute.js';
import { canMuteTests } from '#lib/permissions.js';
import type { Project, SessionUser, TeamSummary } from '../../app.d';

// Typed locally (rather than via `./$types`' `PageServerLoad`) so that importing
// `load` from a test keeps its precise, inferred return type instead of widening
// to `PageServerLoad`'s generic default (which includes `void`).
interface PageServerLoadEvent {
  url: URL;
  parent: () => Promise<{ selectedProject: Project | null }>;
  locals: {
    sessionToken: string | null;
    clientIp: string | null;
    user: SessionUser | null;
    teams: TeamSummary[];
  };
}

// Mirrors the API's own clamp. `null` leaves the choice to the project.
function parseDays(raw: string | null): number | null {
  const days = parseInt(raw ?? '', 10);
  return Number.isNaN(days) ? null : Math.min(Math.max(days, 1), 90);
}

export async function load({ url, parent, locals }: PageServerLoadEvent) {
  const { selectedProject } = await parent();
  const now = Date.now();
  // `state` and `q` are read by the page, not here: SvelteKit runs this again
  // when a parameter it read changes, and filtering needs no new data.
  const days = parseDays(url.searchParams.get('days'));
  if (!selectedProject) return { list: null, canMute: false, now };

  const api = createApi(locals.sessionToken, locals.clientIp);
  return {
    list: await api.getProjectTests(selectedProject.id, days),
    canMute: canMuteTests(locals.user, locals.teams, selectedProject),
    now,
  };
}

export const actions = { setStatus } satisfies Actions;
