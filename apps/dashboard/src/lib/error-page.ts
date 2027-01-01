import type { IconName } from './icons';

export function errorTitle(status: number): string {
  switch (status) {
    case 404: return 'This page does not exist';
    case 403: return 'You cannot open this page';
    case 500: return 'The server had a problem';
    default: return 'Something went wrong';
  }
}

export function errorIcon(status: number): IconName {
  switch (status) {
    case 404: return 'search-x';
    case 403: return 'lock';
    default: return 'circle-alert';
  }
}

/** The line under the title. A 404 only ever says "Not found", so it is replaced. */
export function errorText(status: number, message: string | undefined): string {
  if (status === 404) return 'The link may be old, or the run was deleted.';
  return message || 'Try again in a moment.';
}
