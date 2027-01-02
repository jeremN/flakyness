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
    href: '/tests',
    label: 'Tests',
    icon: 'list-checks',
    owns: (path) => path.startsWith('/tests/'),
  },
  { href: '/runs', label: 'Runs', icon: 'history', owns: (path) => path.startsWith('/runs/') },
  { href: '/audits', label: 'Audits', icon: 'gauge', owns: (path) => path.startsWith('/audits/') },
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

/** The main button of a page, shown at the end of the top bar. */
export interface PageAction {
  label: string;
  icon?: IconName;
  /** Where the button leads. */
  href?: string;
  /** Or the id of the form that the button submits. */
  form?: string;
}

/** The id of the form on a project's settings page. */
export const SETTINGS_FORM = 'project-settings';

// The dialogs and panels open from the address, so that these can be links.
const ACTIONS: { path: RegExp; action: PageAction; globalAdmin?: boolean }[] = [
  { path: /^\/admin(\/new)?$/, action: { label: 'New project', icon: 'plus', href: '/admin/new' }, globalAdmin: true },
  { path: /^\/admin\/teams$/, action: { label: 'New team', icon: 'plus', href: '/admin/teams?new' }, globalAdmin: true },
  { path: /^\/admin\/users$/, action: { label: 'New user', icon: 'plus', href: '/admin/users?new' }, globalAdmin: true },
  { path: /^\/admin\/[^/]+\/rules$/, action: { label: 'Add a rule', icon: 'plus', href: '?rule=new' } },
  { path: /^\/admin\/[^/]+$/, action: { label: 'Save changes', form: SETTINGS_FORM } },
];

export function pageAction(path: string, isGlobalAdmin: boolean): PageAction | null {
  const match = ACTIONS.find((entry) => entry.path.test(path));
  return match && (isGlobalAdmin || !match.globalAdmin) ? match.action : null;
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
