import { stripVTControlCharacters } from 'node:util';
import { error } from '@sveltejs/kit';
import type { Actions } from './$types';
import { createApi } from '#lib/server/api.js';
import { setStatus } from '#lib/server/mute.js';
import { canMuteTests } from '#lib/permissions.js';
import type { Project, SessionUser, TeamSummary } from '../../../app.d';

// Typed locally (rather than via `./$types`' `PageServerLoad`) so that importing
// `load` from a test keeps its precise, inferred return type instead of widening
// to `PageServerLoad`'s generic default (which includes `void`) — same
// rationale as routes/+page.server.ts.
interface PageServerLoadEvent {
  params: { testName: string };
  url: URL;
  parent: () => Promise<{ selectedProject: Project | null }>;
  locals: {
    sessionToken: string | null;
    clientIp: string | null;
    user: SessionUser | null;
    teams: TeamSummary[];
  };
}

export async function load({ params, url, parent, locals }: PageServerLoadEvent) {
  const projectId = url.searchParams.get('project');
  if (!projectId) {
    throw error(400, 'Project ID is required');
  }

  const { selectedProject } = await parent();
  const api = createApi(locals.sessionToken, locals.clientIp);
  // The history is the page: without it, show the error page. The health
  // degrades on its own, so that an API that predates it still shows a history.
  const [testHistory, health] = await Promise.all([
    api.getTestHistory(params.testName, projectId),
    api.getTestHealth(params.testName, projectId).catch(() => null),
  ]);

  return {
    testHistory: {
      ...testHistory,
      history: testHistory.history.map((run) => ({
        ...run,
        errorMessage: run.errorMessage && stripVTControlCharacters(run.errorMessage),
      })),
    },
    health,
    projectId,
    canMute: canMuteTests(locals.user, locals.teams, selectedProject),
    now: Date.now(),
  };
}

export const actions = { setStatus } satisfies Actions;
