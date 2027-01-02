// The `--grep-invert` pattern that makes Playwright skip the muted tests.
//
// Playwright does not compare a pattern with the name of the test alone, but
// with one line made of the project, the file, the title of each group and the
// title of the test, separated by spaces, with the tags after the title they
// belong to:
//
//   chromium e2e/login.spec.ts Login @smoke works @slow
//
// `fixtures/playwright-grep` runs the real Playwright against this.

/** Names are cut at this length when they are stored (parsers/playwright.ts). */
const MAX_NAME_LENGTH = 500;
const SEPARATOR = ' › ';
const TAGS = '(?: @\\S+)*';

/** Escape regex metacharacters, so that a title is matched literally. */
export function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `Login › works` → `Login @any @tag works`, or the same name as one title. */
function titles(testName: string): string {
  return testName.split(SEPARATOR).map(escapeRegex).join(`(?:${TAGS} |${SEPARATOR})`);
}

function patternOf(testName: string, testFile: string): string {
  // On Windows, Playwright writes the file with backslashes.
  const file = escapeRegex(testFile).replaceAll('/', '[\\\\/]');
  const end = testName.length >= MAX_NAME_LENGTH ? '' : `${TAGS}$`;
  const test = `(?:^|\\s)${file}${TAGS} ${titles(testName)}${end}`;

  // With several Playwright projects, the parser adds `[project]` to the name.
  const suffix = / \[([^\]]+)\]$/.exec(testName);
  if (!suffix) return test;
  const inProject = `^\\s*${escapeRegex(suffix[1])} ${file}${TAGS} ${titles(testName.slice(0, suffix.index))}${TAGS}$`;
  return `${inProject}|${test}`;
}

/**
 * Build the pattern from muted tests ONLY. `""` (empty string) when there are
 * none: NOT null, and NOT a regex that matches everything. A CI job doing
 * `playwright test --grep-invert "$(curl …)"` with a bad empty value would
 * skip the entire suite and go green for the wrong reason.
 *
 * A test without a file did not come from Playwright, and is left out.
 */
export function buildGrepInvert(muted: { testName: string; testFile: string | null }[]): string {
  return muted.flatMap(({ testName, testFile }) => (testFile ? [patternOf(testName, testFile)] : [])).join('|');
}
