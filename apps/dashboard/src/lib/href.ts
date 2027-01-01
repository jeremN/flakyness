// Append `project=<id>` to a href, choosing `?` or `&` by whether the href
// already has a query string. An `undefined` projectId leaves the href
// untouched. Used by the layout nav.
export function appendProjectParam(href: string, projectId: string | undefined): string {
  if (!projectId) return href;
  const sep = href.includes('?') ? '&' : '?';
  return `${href}${sep}project=${projectId}`;
}

// Build a href for `url` with `key` set to `value` (or removed entirely when
// `value` is null), preserving the pathname and every OTHER query param.
// Unlike appendProjectParam above, this REPLACES an existing value for `key`
// rather than appending a duplicate — needed because the project list and
// TeamSwitcher both link to variations of the CURRENT page, which may
// already carry a `project=` or `team=` param from a previous click. Shared
// by TeamSwitcher.svelte (`team=`) and the root layout's project link list
// (`project=`) so clicking one filter never clobbers the other.
// Takes only `pathname` and `search`, so SvelteKit 3's readonly `page.url`
// fits without a copy.
export function withQueryParam(
  url: Pick<URL, 'pathname' | 'search'>,
  key: string,
  value: string | null,
): string {
  const params = new URLSearchParams(url.search);
  if (value) {
    params.set(key, value);
  } else {
    params.delete(key);
  }
  const qs = params.toString();
  return qs ? `${url.pathname}?${qs}` : url.pathname;
}

// Where switching to another project leads from `url`. A run, a test and a
// project's settings belong to one project, so these pages lead to the list
// (or the home page) of the new one instead of to a page it does not have.
export function projectSwitchHref(url: Pick<URL, 'pathname' | 'search'>, projectId: string): string {
  const path = url.pathname;
  const pathname = path.startsWith('/runs/')
    ? '/runs'
    : path.startsWith('/tests/')
      ? '/tests'
      : path.startsWith('/admin')
        ? '/'
        : path;
  return withQueryParam({ pathname, search: url.search }, 'project', projectId);
}

// The address of a form action on the current page. The query string stays in
// it, so that without JavaScript the reader comes back to the same filters.
export function formActionHref(url: Pick<URL, 'search'>, action: string): string {
  return url.search.length > 1 ? `${url.search}&/${action}` : `?/${action}`;
}
