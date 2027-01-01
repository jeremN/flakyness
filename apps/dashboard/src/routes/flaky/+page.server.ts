import type { PageServerLoad } from './$types';
import { redirectToTests } from '#lib/server/tests-redirect.js';

export const load: PageServerLoad = ({ url }) => redirectToTests(url);
