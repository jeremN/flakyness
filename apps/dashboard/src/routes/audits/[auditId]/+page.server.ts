import { createApi } from '#lib/server/api.js';
import { isHttpError } from '@sveltejs/kit';
import type { AuditDetail, Project } from '../../../app.d';

// Typed locally, like routes/runs/[runId]/+page.server.ts.
interface PageServerLoadEvent {
  parent: () => Promise<{ selectedProject: Project | null }>;
  params: { auditId: string };
  locals: { sessionToken: string | null; clientIp: string | null };
}

export async function load({ parent, params, locals }: PageServerLoadEvent) {
  const { selectedProject } = await parent();
  let auditDetail: AuditDetail | null = null;
  let loadFailed = false;

  if (selectedProject) {
    try {
      auditDetail = await createApi(locals.sessionToken, locals.clientIp).getAuditDetail(selectedProject.id, params.auditId);
    } catch (err) {
      // No such audit is a final answer, for the error page. Anything else may
      // pass, so this page offers to try again.
      if (isHttpError(err) && err.status === 404) throw err;
      loadFailed = true;
    }
  }
  return { auditDetail, projectId: selectedProject?.id ?? null, loadFailed, now: Date.now() };
}
