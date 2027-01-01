import type { Actions, PageServerLoad } from './$types';
import { createApi } from '#lib/server/api.js';
import { setStatus } from '#lib/server/mute.js';
import { canMuteTests } from '#lib/permissions.js';

export const load: PageServerLoad = async ({ url, parent, locals }) => {
  const { selectedProject } = await parent();

  if (!selectedProject) {
    return { flakyTests: [], currentProject: null, status: 'active', canMute: false };
  }

  const status = url.searchParams.get('status') || 'active';
  const api = createApi(locals.sessionToken, locals.clientIp);
  const flakyTests = await api.getFlakyTests(selectedProject.id, status);

  return {
    flakyTests,
    currentProject: selectedProject,
    status,
    canMute: canMuteTests(locals.user, locals.teams, selectedProject),
  };
};

export const actions = { setStatus } satisfies Actions;
