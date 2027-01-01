import type { PageServerLoad } from './$types';
import { loadProjectList } from '#lib/server/admin-projects.js';

export const load: PageServerLoad = ({ locals }) => loadProjectList(locals);
