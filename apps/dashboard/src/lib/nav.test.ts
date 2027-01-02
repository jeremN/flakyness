import { describe, expect, it } from 'vitest';
import { adminNav, initials, isActive, MAIN_NAV, pageAction } from './nav';
import { icons } from './icons';

const active = (path: string) =>
  [...MAIN_NAV, ...adminNav(true)].filter((item) => isActive(item, path)).map((item) => item.label);

describe('navigation', () => {
  it.each([
    ['/', ['Overview']],
    ['/tests', ['Tests']],
    ['/tests/signs%20in', ['Tests']],
    ['/runs/r1', ['Runs']],
    ['/audits/a1', ['Audits']],
    ['/admin', ['Projects']],
    ['/admin/new', ['Projects']],
    ['/admin/p1/rules', ['Projects']],
    ['/admin/teams', ['Teams']],
    ['/admin/users', ['Users']],
    ['/nope', []],
  ])('%s belongs to %j', (path, labels) => {
    expect(active(path)).toEqual(labels);
  });

  it('keeps teams and users for global admins', () => {
    expect(adminNav(false).map((item) => item.label)).toEqual(['Projects']);
  });
});

describe('pageAction', () => {
  it.each([
    ['/admin', 'New project', undefined],
    ['/admin/new', 'New project', undefined],
    ['/admin/p1', 'Save changes', 'Save changes'],
    ['/admin/p1/rules', 'Add a rule', 'Add a rule'],
    ['/admin/teams', 'New team', undefined],
    ['/admin/users', 'New user', undefined],
    ['/tests', undefined, undefined],
  ])('%s: %s for a global admin, %s for a team admin', (path, global, team) => {
    expect(pageAction(path, true)?.label).toBe(global);
    expect(pageAction(path, false)?.label).toBe(team);
  });
});

describe('initials', () => {
  it.each([['Camille Martin', 'CM'], ['Ada', 'A'], ['lea@demo.test', 'L'], ['Jean de La Tour', 'JT'], ['', '?']])(
    '%j gives %s',
    (name, expected) => expect(initials(name)).toBe(expected)
  );
});

it('every redrawn stroke of an icon exists', () => {
  for (const [name, { paths, motion }] of Object.entries(icons)) {
    if (typeof motion !== 'object') continue;
    expect(motion.draw.every((i) => i < paths.length), name).toBe(true);
  }
});
