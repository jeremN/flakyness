import type { IconName } from './icons';

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  /** Paths, other than `href` itself, that belong to this entry. */
  owns?: (path: string) => boolean;
}

export const MAIN_NAV: NavItem[] = [
  { href: '/', label: 'Overview', icon: 'house' },
  {
    href: '/flaky',
    label: 'Tests',
    icon: 'list-checks',
    owns: (path) => path === '/analysis' || path.startsWith('/tests/'),
  },
  { href: '/runs', label: 'Runs', icon: 'history', owns: (path) => path.startsWith('/runs/') },
];

const PROJECTS: NavItem = {
  href: '/admin',
  label: 'Projects',
  icon: 'folder',
  owns: (path) => path.startsWith('/admin/') && !/^\/admin\/(teams|users)(\/|$)/.test(path),
};

/** Teams and users can only be managed by a global admin. */
export function adminNav(isGlobalAdmin: boolean): NavItem[] {
  if (!isGlobalAdmin) return [PROJECTS];
  return [
    PROJECTS,
    { href: '/admin/teams', label: 'Teams', icon: 'users' },
    { href: '/admin/users', label: 'Users', icon: 'user' },
  ];
}

export function isActive(item: NavItem, path: string): boolean {
  return path === item.href || (item.owns?.(path) ?? false);
}

/** "Camille Martin" gives "CM"; an email gives its first letter. */
export function initials(name: string): string {
  const words = name.split('@')[0].split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? '?';
  const last = words.length > 1 ? words[words.length - 1][0] : '';
  return (first + last).toUpperCase();
}
