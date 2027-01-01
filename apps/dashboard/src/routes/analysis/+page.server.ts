import { createApi } from '#lib/server/api.js';
import type { Project } from '../../app.d';

// Mirror the API's own clamps (apps/api/src/routes/projects.ts `GET /:id/analysis`)
// so the UI never displays values the server would have silently corrected.
function parseDays(raw: string | null): number {
  return Math.min(Math.max(parseInt(raw || '14', 10) || 14, 1), 90);
}

function parseThreshold(raw: string | null): number {
  const parsed = parseFloat(raw || '0.05');
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1) : 0.05;
}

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

  const days = parseDays(url.searchParams.get('days'));
  const threshold = parseThreshold(url.searchParams.get('threshold'));

  const query = (url.searchParams.get('q') ?? '').trim();

  if (!selectedProject) {
    return { analysis: null, currentProject: null, days, threshold, query };
  }

  const api = createApi(locals.sessionToken, locals.clientIp);
  const analysis = await api.getAnalysis(selectedProject.id, days, threshold);

  return {
    analysis,
    currentProject: selectedProject,
    days,
    threshold,
    query,
  };
}
