import { AUDITS_SHOWN, branchToShow } from '#lib/audits.js';
import { createApi } from '#lib/server/api.js';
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
  const asked = url.searchParams.get('branch') || null;
  if (!selectedProject) return { audits: null, branch: asked };

  const api = createApi(locals.sessionToken, locals.clientIp);
  const audits = await api.getAudits(selectedProject.id, { limit: AUDITS_SHOWN, branch: asked });
  // Without a branch the answer mixes them all, which is fine when there is one.
  if (asked || audits.branches.length <= 1) return { audits, branch: asked ?? branchToShow(audits) };

  const branch = branchToShow(audits);
  return { audits: await api.getAudits(selectedProject.id, { limit: AUDITS_SHOWN, branch }), branch };
}
