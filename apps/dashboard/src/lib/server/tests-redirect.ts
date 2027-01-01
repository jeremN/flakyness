import { redirect } from '@sveltejs/kit';

/**
 * `/flaky` and `/analysis` became one page. Their addresses stay valid: the
 * notifications already sent, and those of an older API, link to `/flaky`.
 */
export function redirectToTests(url: URL): never {
  const params = new URLSearchParams();
  for (const key of ['project', 'team', 'days', 'q']) {
    const value = url.searchParams.get(key);
    if (value) params.set(key, value);
  }
  if (url.searchParams.get('status') === 'ignored') params.set('state', 'muted');
  const query = params.toString();
  redirect(308, query ? `/tests?${query}` : '/tests');
}
