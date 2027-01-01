import type { SubmitFunction } from '$app/forms';

/**
 * The `enhance` callback of a form on a page whose address holds its state
 * (`?rule=`, `?team=`, `?new`). By default SvelteKit then goes to the address of
 * the action, as a browser does, and that state is lost.
 */
export const inPlace: SubmitFunction = () => ({ update }) => update({ reset: false, navigate: false });
