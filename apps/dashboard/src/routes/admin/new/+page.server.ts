import type { Actions, PageServerLoad } from './$types';
import { fail } from '@sveltejs/kit';
import { createAdminApi, AdminApiError, NotAuthenticatedError } from '#lib/server/adminApi.js';
import { loadProjectList } from '#lib/server/admin-projects.js';

export const load: PageServerLoad = ({ locals }) => loadProjectList(locals);

export const actions = {
  default: async ({ request, locals }) => {
    const adminApi = createAdminApi(locals.sessionToken, locals.clientIp);
    const form = await request.formData();
    const name = String(form.get('name') ?? '').trim();
    const gitlabProjectId = String(form.get('gitlabProjectId') ?? '').trim();
    const teamId = String(form.get('teamId') ?? '');

    if (!name) {
      return fail(400, { message: 'Project name is required.', name, teamId });
    }

    try {
      const body: { name: string; gitlabProjectId?: string; teamId?: string } = { name };
      if (gitlabProjectId) body.gitlabProjectId = gitlabProjectId;
      if (teamId) body.teamId = teamId;
      const result = await adminApi.createProject(body);
      return {
        created: true,
        token: result.token,
        warning: result.warning,
        projectName: result.project.name,
      };
    } catch (e) {
      if (e instanceof NotAuthenticatedError) return fail(403, { message: e.message, name, teamId });
      if (e instanceof AdminApiError) return fail(e.statusCode, { message: e.message, name, teamId });
      return fail(502, { message: 'Unexpected error contacting the API.', name, teamId });
    }
  },
} satisfies Actions;
