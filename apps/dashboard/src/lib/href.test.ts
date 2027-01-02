import { describe, it, expect } from 'vitest';
import { appendProjectParam, formActionHref, withQueryParam, projectSwitchHref } from './href';

describe('appendProjectParam', () => {
  it('leaves the href untouched when projectId is undefined', () => {
    expect(appendProjectParam('/tests?state=muted', undefined)).toBe('/tests?state=muted');
  });
  it('uses & when a query string already exists', () => {
    expect(appendProjectParam('/tests?state=muted', 'p1')).toBe('/tests?state=muted&project=p1');
  });
  it('uses ? when there is no query string', () => {
    expect(appendProjectParam('/runs', 'p1')).toBe('/runs?project=p1');
  });
});

describe('withQueryParam', () => {
  it('adds the param when the URL has no query string at all', () => {
    expect(withQueryParam(new URL('http://x/tests'), 'team', 't1')).toBe('/tests?team=t1');
  });

  it('preserves an unrelated existing param', () => {
    expect(withQueryParam(new URL('http://x/tests?project=p1'), 'team', 't1')).toBe('/tests?project=p1&team=t1');
  });

  it('REPLACES an existing value for the same key rather than duplicating it', () => {
    // The property appendProjectParam above does NOT have — this is why the
    // project link list and TeamSwitcher need this function instead.
    expect(withQueryParam(new URL('http://x/tests?team=t1'), 'team', 't2')).toBe('/tests?team=t2');
  });

  it('removes the key entirely when value is null, leaving other params intact', () => {
    expect(withQueryParam(new URL('http://x/tests?project=p1&team=t1'), 'team', null)).toBe('/tests?project=p1');
  });

  it('drops the query string entirely when removing the only param', () => {
    expect(withQueryParam(new URL('http://x/tests?team=t1'), 'team', null)).toBe('/tests');
  });
});

describe('projectSwitchHref', () => {
  const href = (path: string, search = '?project=p1') => projectSwitchHref({ pathname: path, search }, 'p2');

  it('stays on a page every project has, keeping the other params', () => {
    expect(href('/tests', '?team=t1&project=p1')).toBe('/tests?team=t1&project=p2');
    expect(href('/')).toBe('/?project=p2');
  });

  it('leaves a page that belongs to one project', () => {
    expect(href('/runs/r1')).toBe('/runs?project=p2');
    expect(href('/audits/a1')).toBe('/audits?project=p2');
    expect(href('/tests/login%20works')).toBe('/tests?project=p2');
    expect(href('/admin/p1/rules', '')).toBe('/?project=p2');
  });
});

it('formActionHref keeps the filters of the page in the address', () => {
  expect(formActionHref({ search: '?project=p1&state=muted' }, 'setStatus')).toBe('?project=p1&state=muted&/setStatus');
  expect(formActionHref({ search: '' }, 'setStatus')).toBe('?/setStatus');
  expect(formActionHref({ search: '?' }, 'setStatus')).toBe('?/setStatus');
});
