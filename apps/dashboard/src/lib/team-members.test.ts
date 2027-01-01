import { describe, it, expect } from 'vitest';
import type { AdminUser } from '../app.d';
import { accessLabel, findUser, membersOfTeam, projectState, teamSummary, usersAvailableForTeam } from './team-members';

function user(overrides: Partial<AdminUser> = {}): AdminUser {
  return {
    id: 'u1',
    email: 'alice@example.com',
    displayName: 'Alice',
    isGlobalAdmin: false,
    mustChangePassword: false,
    createdAt: '2026-01-01T00:00:00Z',
    lastLoginAt: null,
    teams: [],
    ...overrides,
  };
}

describe('membersOfTeam', () => {
  it('returns a user who belongs to the team, with their role in that team', () => {
    const alice = user({ id: 'u1', teams: [{ id: 't1', name: 'Team One', role: 'team_admin' }] });
    const result = membersOfTeam([alice], 't1');
    expect(result).toEqual([{ userId: 'u1', email: 'alice@example.com', displayName: 'Alice', role: 'team_admin' }]);
  });

  it('excludes a user who belongs to a different team', () => {
    const bob = user({ id: 'u2', email: 'bob@example.com', teams: [{ id: 't2', name: 'Team Two', role: 'member' }] });
    expect(membersOfTeam([bob], 't1')).toEqual([]);
  });

  it('excludes a user with no team memberships at all', () => {
    const carol = user({ id: 'u3', teams: [] });
    expect(membersOfTeam([carol], 't1')).toEqual([]);
  });

  it('picks the role from the matching team entry, not from a different membership on the same user', () => {
    // A user can belong to multiple teams with different roles in each —
    // the returned role must come from the entry matching `teamId`, not
    // from whichever entry happens to be first in the array.
    const dana = user({
      id: 'u4',
      teams: [
        { id: 't2', name: 'Team Two', role: 'team_admin' },
        { id: 't1', name: 'Team One', role: 'member' },
      ],
    });
    expect(membersOfTeam([dana], 't1')).toEqual([
      { userId: 'u4', email: dana.email, displayName: dana.displayName, role: 'member' },
    ]);
  });

  it('preserves input order across multiple matching users', () => {
    const a = user({ id: 'a', teams: [{ id: 't1', name: 'Team One', role: 'member' }] });
    const b = user({ id: 'b', teams: [{ id: 't1', name: 'Team One', role: 'team_admin' }] });
    expect(membersOfTeam([a, b], 't1').map((m) => m.userId)).toEqual(['a', 'b']);
  });

  it('returns an empty array for an empty user list', () => {
    expect(membersOfTeam([], 't1')).toEqual([]);
  });
});

describe('usersAvailableForTeam', () => {
  it('includes a user who is not a member of the team', () => {
    const bob = user({ id: 'u2', teams: [] });
    expect(usersAvailableForTeam([bob], 't1').map((u) => u.id)).toEqual(['u2']);
  });

  it('excludes a user who is already a member of the team', () => {
    const alice = user({ id: 'u1', teams: [{ id: 't1', name: 'Team One', role: 'member' }] });
    expect(usersAvailableForTeam([alice], 't1')).toEqual([]);
  });

  it('includes a user who belongs to a different team but not this one', () => {
    const bob = user({ id: 'u2', teams: [{ id: 't2', name: 'Team Two', role: 'member' }] });
    expect(usersAvailableForTeam([bob], 't1').map((u) => u.id)).toEqual(['u2']);
  });
});

describe('findUser', () => {
  const alice = user();
  const sam = user({ id: 'u2', email: 'sam@example.com', displayName: 'Sam' });
  const otherSam = user({ id: 'u3', email: 'sam2@example.com', displayName: 'Sam' });

  it('finds an email or a name, whatever the case', () => {
    expect(findUser([alice, sam], ' SAM@example.com ')).toBe(sam);
    expect(findUser([alice, sam], 'alice')).toBe(alice);
  });

  it('finds nobody rather than the wrong person', () => {
    expect(findUser([alice, sam, otherSam], 'Sam')).toBeNull();
    expect(findUser([alice], 'ali')).toBeNull();
    expect(findUser([user({ displayName: null })], '')).toBeNull();
  });
});

it('accessLabel names the highest access', () => {
  const member = { id: 't1', name: 'One', role: 'member' as const };
  const lead = { id: 't2', name: 'Two', role: 'team_admin' as const };
  expect(accessLabel(user({ isGlobalAdmin: true, teams: [member] }))).toBe('Global admin');
  expect(accessLabel(user({ teams: [member, lead] }))).toBe('Team admin');
  expect(accessLabel(user({ teams: [member] }))).toBe('Member');
  expect(accessLabel(user())).toBe('No team');
});

it('teamSummary counts members and projects', () => {
  expect(teamSummary({ memberCount: 3, projectCount: 1 })).toBe('3 members, 1 project');
  expect(teamSummary({ memberCount: 1, projectCount: 2 })).toBe('1 member, 2 projects');
  expect(teamSummary({ memberCount: 0, projectCount: 0 })).toBe('No member yet, 0 projects');
});

it('projectState does not call a project without a run healthy', () => {
  const state = (totalRuns: number, activeFlakyTests: number) =>
    projectState({ stats: { totalRuns, activeFlakyTests, totalTests: 0, lastRunAt: null } });
  expect(state(0, 0)).toBe('No report yet');
  expect(state(4, 0)).toBe('No problem tests');
  expect(state(4, 1)).toBe('1 problem test');
  expect(state(4, 5)).toBe('5 problem tests');
});
