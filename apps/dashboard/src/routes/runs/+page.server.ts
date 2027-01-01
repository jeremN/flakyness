import { createApi } from '#lib/server/api.js';
import { parseOutcome, parsePage, RUNS_PAGE } from '#lib/runs.js';
import type { Project } from '../../app.d';

// Typed locally (rather than via `./$types`' `PageServerLoad`) so that importing
// `load` from a test keeps its precise, inferred return type instead of widening
// to `PageServerLoad`'s generic default (which includes `void`).
interface PageServerLoadEvent {
  url: URL;
  parent: () => Promise<{ selectedProject: Project | null }>;
  locals: { sessionToken: string | null; clientIp: string | null };
}

export async function load({ url, parent, locals }: PageServerLoadEvent) {
  const { selectedProject } = await parent();
  const filters = {
    status: parseOutcome(url.searchParams.get('status')),
    branch: url.searchParams.get('branch') || null,
    page: parsePage(url.searchParams.get('page')),
  };
  const now = Date.now();
  if (!selectedProject) return { list: null, filters, now };

  const list = await createApi(locals.sessionToken, locals.clientIp).getRunList(selectedProject.id, {
    limit: RUNS_PAGE,
    offset: (filters.page - 1) * RUNS_PAGE,
    status: filters.status,
    branch: filters.branch,
  });
  return { list, filters, now };
}
