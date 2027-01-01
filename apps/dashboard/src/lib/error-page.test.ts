import { describe, it, expect } from 'vitest';
import { errorIcon, errorText, errorTitle } from './error-page';

describe('error page', () => {
  it.each([
    [404, 'This page does not exist', 'search-x'],
    [403, 'You cannot open this page', 'lock'],
    [500, 'The server had a problem', 'circle-alert'],
    [418, 'Something went wrong', 'circle-alert'],
  ])('%i: %s', (status, title, icon) => {
    expect(errorTitle(status)).toBe(title);
    expect(errorIcon(status)).toBe(icon);
  });

  it('explains a 404, and repeats the message of the others', () => {
    expect(errorText(404, 'Not found')).toBe('The link may be old, or the run was deleted.');
    expect(errorText(502, 'Cannot reach the API')).toBe('Cannot reach the API');
    expect(errorText(500, undefined)).toBe('Try again in a moment.');
  });
});
