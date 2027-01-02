// Uploads authenticated by GitHub Actions instead of a project token. The real
// app and database, with a local key standing in for GitHub's.
import { generateKeyPairSync, createSign, createHmac, randomInt } from 'node:crypto';
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { eq, like } from 'drizzle-orm';
import { db, projects } from '../db';
import { __resetJwksCache, githubOidcWarning } from '../services/auth/github-oidc';

const hasDatabase = !!process.env.DATABASE_URL;
const describeWithDb = hasDatabase ? describe : describe.skip;

const AUDIENCE = 'https://api.fk.test';
const OWNER = '424242';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

// Unique per run: names and sources must not collide with leftovers.
const prefix = `oidc-${Date.now()}-`;
const repoId = () => String(randomInt(1e9, 1e12));

function claims(overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: 'https://token.actions.githubusercontent.com',
    aud: AUDIENCE,
    iat: now - 10,
    nbf: now - 10,
    exp: now + 300,
    repository: `jane/${prefix}repo`,
    repository_id: '1',
    repository_owner_id: OWNER,
    ...overrides,
  };
}

function sign(payload: unknown, { kid = 'k1', key = privateKey } = {}) {
  const body = `${encode({ alg: 'RS256', typ: 'JWT', kid })}.${encode(payload)}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(key, 'base64url')}`;
}

const REPORT = '<testsuite name="s" tests="1"><testcase classname="c" name="works" time="0.1"/></testsuite>';

let app: typeof import('../index').default;
let fetchMock: ReturnType<typeof vi.fn>;

const upload = (token: string, query = '') =>
  app.request(`/api/v1/reports?commit=abc${query}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/xml' },
    body: REPORT,
  });

describe('githubOidcWarning', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['', '', false],
    ['1', AUDIENCE, false],
    ['1', '', true],
    ['', AUDIENCE, true],
  ])('owners %j and audience %j: warns = %s', (owners, audience, warns) => {
    vi.stubEnv('GITHUB_OIDC_OWNER_IDS', owners);
    vi.stubEnv('GITHUB_OIDC_AUDIENCE', audience);
    expect(githubOidcWarning() !== null).toBe(warns);
  });
});

describeWithDb('uploads from GitHub Actions without a token', () => {
  beforeAll(async () => {
    app = (await import('../index')).default;
  });

  beforeEach(() => {
    __resetJwksCache();
    vi.stubEnv('GITHUB_OIDC_OWNER_IDS', `7, ${OWNER}`);
    vi.stubEnv('GITHUB_OIDC_AUDIENCE', `${AUDIENCE}/`);
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ keys: [jwk] })));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await db.delete(projects).where(like(projects.name, `${prefix}%`));
  });

  it('creates the project on the first upload, and reuses it', async () => {
    const token = sign(claims({ repository_id: repoId() }));
    const first = await upload(token);
    expect(first.status).toBe(201);
    const { testRun } = await first.json();
    expect(testRun.project).toBe(`${prefix}repo`);

    const second = await (await upload(token)).json();
    expect(second.testRun.projectId).toBe(testRun.projectId);
    // GitHub's keys are kept between uploads.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('follows a repository and a project that were renamed', async () => {
    const id = repoId();
    const a = await (await upload(sign(claims({ repository_id: id, repository: `jane/${prefix}old` })))).json();
    await db.update(projects).set({ name: `${prefix}custom` }).where(eq(projects.id, a.testRun.projectId));
    const b = await (await upload(sign(claims({ repository_id: id, repository: `jane/${prefix}new` })))).json();
    expect(b.testRun).toMatchObject({ projectId: a.testRun.projectId, project: `${prefix}custom` });
  });

  it('gives one repository several projects with ?project=', async () => {
    const token = sign(claims({ repository_id: repoId(), repository: `jane/${prefix}multi` }));
    const main = await (await upload(token)).json();
    const site = await (await upload(token, `&project=${prefix}site`)).json();
    expect(site.testRun.project).toBe(`${prefix}site`);
    expect(site.testRun.projectId).not.toBe(main.testRun.projectId);
  });

  it("refuses the name of another repository's project", async () => {
    const query = `&project=${prefix}mine`;
    expect((await upload(sign(claims({ repository_id: repoId() })), query)).status).toBe(201);
    const res = await upload(sign(claims({ repository_id: repoId() })), query);
    expect(res.status).toBe(409);
  });

  it('creates one project for two first uploads at the same time', async () => {
    const token = sign(claims({ repository_id: repoId(), repository: `jane/${prefix}race` }));
    const answers = await Promise.all([upload(token), upload(token), upload(token)]);
    expect(answers.map((res) => res.status)).toEqual([201, 201, 201]);
    const ids = await Promise.all(answers.map(async (res) => (await res.json()).testRun.projectId));
    expect(new Set(ids).size).toBe(1);
  });

  it('refuses a project name with other characters', async () => {
    const res = await upload(sign(claims({ repository_id: repoId() })), '&project=%3Cb%3E');
    expect(res.status).toBe(400);
  });

  it('refuses a repository of another owner', async () => {
    const res = await upload(sign(claims({ repository_owner_id: '999' })));
    expect(res.status).toBe(403);
  });

  const now = Math.floor(Date.now() / 1000);
  it.each<[string, () => string]>([
    ['another audience', () => sign(claims({ aud: 'https://other.test' }))],
    ['another issuer', () => sign(claims({ iss: 'https://evil.test' }))],
    ['an expired token', () => sign(claims({ exp: now - 60 }))],
    ['a token without expiry', () => sign(claims({ exp: undefined }))],
    ['another key', () => sign(claims(), { key: stranger.privateKey })],
    ['an unknown key id', () => sign(claims(), { kid: 'nope' })],
    ['a changed payload', () => {
      const [header, , signature] = sign(claims()).split('.');
      return `${header}.${encode(claims({ repository_id: '2' }))}.${signature}`;
    }],
    ['no signature', () => `${encode({ alg: 'none', kid: 'k1' })}.${encode(claims())}.`],
    ['the public key used as a shared secret', () => {
      const body = `${encode({ alg: 'HS256', kid: 'k1' })}.${encode(claims())}`;
      const secret = publicKey.export({ type: 'spki', format: 'pem' });
      return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
    }],
    ['garbage', () => 'a.b.c'],
  ])('refuses %s', async (_, token) => {
    expect((await upload(token())).status).toBe(401);
  });

  it('asks GitHub again for an unknown key, but not on every request', async () => {
    await upload(sign(claims(), { kid: 'x1' }));
    await upload(sign(claims(), { kid: 'x2' }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('answers 503 when the keys of GitHub cannot be read', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    expect((await upload(sign(claims()))).status).toBe(503);
  });

  it.each(['GITHUB_OIDC_OWNER_IDS', 'GITHUB_OIDC_AUDIENCE'])('is off without %s', async (name) => {
    vi.stubEnv(name, '');
    expect((await upload(sign(claims()))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads the quarantine list of its own project only', async () => {
    vi.stubEnv('READ_TOKEN', 'read-secret');
    const mine = sign(claims({ repository_id: repoId(), repository: `jane/${prefix}reader` }));
    const other = sign(claims({ repository_id: repoId() }));
    const { testRun } = await (await upload(mine)).json();
    const read = (id: string, token: string) =>
      app.request(`/api/v1/projects/${id}/quarantine`, { headers: { Authorization: `Bearer ${token}` } });
    expect((await read(testRun.projectId, mine)).status).toBe(200);
    expect((await read(testRun.projectId, other)).status).toBe(401);
    expect((await read('not-a-uuid', mine)).status).toBe(401);
  });
});
