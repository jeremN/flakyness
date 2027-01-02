import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';
import { parsePlaywrightReport } from '../parsers/playwright';
import { buildGrepInvert, escapeRegex } from './grep-invert';

const fixture = fileURLToPath(new URL('../../fixtures/playwright-grep', import.meta.url));
const cli = join(dirname(createRequire(import.meta.url).resolve('@playwright/test/package.json')), 'cli.js');

/** Run the real Playwright on the fixture, and read its report like an upload. */
async function run(env: Record<string, string>, grepInvert = '') {
  const args = [cli, 'test', '--reporter=json', ...(grepInvert ? ['--grep-invert', grepInvert] : [])];
  const { stdout } = await promisify(execFile)(process.execPath, args, {
    cwd: fixture,
    env: { ...process.env, ...env },
  });
  return parsePlaywrightReport(JSON.parse(stdout)).results;
}
const label = (t: { testName: string; testFile: string }) => `${t.testFile}: ${t.testName}`;

describe.each([
  ['one project', { ONE_PROJECT: '1' }],
  ['two projects', {}],
])('buildGrepInvert, with the real Playwright and %s', (_, env: Record<string, string>) => {
  let all: Awaited<ReturnType<typeof run>>;
  beforeAll(async () => {
    all = await run(env);
  }, 30_000);

  // One test in three at a time, so that each is once muted beside others that
  // are not. Not one in two: that would mute a whole Playwright project, and
  // names only hold the project when there are several.
  it.concurrent.each([0, 1, 2])('skips the muted tests and no other (part %i of 3)', async (part) => {
    const muted = all.filter((_test, i) => i % 3 === part);
    const kept = all.filter((_test, i) => i % 3 !== part);
    expect(muted.length).toBeGreaterThan(1);
    expect((await run(env, buildGrepInvert(muted))).map(label).sort()).toEqual(kept.map(label).sort());
  }, 30_000);
});

describe('buildGrepInvert', () => {
  const matches = (testName: string, line: string) =>
    new RegExp(buildGrepInvert([{ testName, testFile: 'a/b.spec.ts' }]), 'gi').test(line);

  it('is an empty string without muted tests, and ignores a test without a file', () => {
    expect(buildGrepInvert([])).toBe('');
    expect(buildGrepInvert([{ testName: 't', testFile: null }, { testName: 't', testFile: '' }])).toBe('');
  });

  it('accepts the separators of Windows, and a file at the start of the line', () => {
    expect(matches('G › t', 'chromium a\\b.spec.ts G t')).toBe(true);
    expect(matches('G › t', 'a/b.spec.ts G t')).toBe(true);
    expect(matches('G › t', 'chromium other-a/b.spec.ts G t')).toBe(false);
  });

  it('still matches a name that was cut when it was stored', () => {
    const title = 'x'.repeat(600);
    expect(matches(title.slice(0, 500), ` chromium a/b.spec.ts ${title} @tag`)).toBe(true);
    expect(matches(title.slice(0, 499), ` chromium a/b.spec.ts ${title}`)).toBe(false);
  });

  it('escapes what a regex would read', () => {
    expect(escapeRegex('a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o')).toBe(
      'a\\.b\\*c\\+d\\?e\\^f\\$g\\{h\\}i\\(j\\)k\\|l\\[m\\]n\\\\o'
    );
  });
});
