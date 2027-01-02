import { verifyWithJwks } from 'hono/utils/jwt/jwt';
import type { HonoJsonWebKey } from 'hono/utils/jwt/jws';
import { z } from 'zod';
import { logger } from '../../middleware/logger';

/**
 * Uploads without a project token: a GitHub Actions job proves which
 * repository it runs in with a short-lived token signed by GitHub.
 * https://docs.github.com/en/actions/reference/security/oidc
 *
 * Off unless both variables are set:
 * - GITHUB_OIDC_OWNER_IDS: numeric ids of the accounts whose repositories may
 *   upload. Anyone can get a token from GitHub for their own repository, so
 *   this list is the access control. Ids and not names, because a released
 *   account name can be registered by someone else.
 * - GITHUB_OIDC_AUDIENCE: the public URL of this API. Without it, whoever runs
 *   another Flackyness could replay here the tokens that were sent to them. It
 *   can't be read from the request, which the sender controls.
 */
const ISSUER = 'https://token.actions.githubusercontent.com';
const JWKS_URL = `${ISSUER}/.well-known/jwks`;
const JWKS_TTL_MS = 60 * 60 * 1000;
/** A token with an unknown key must not cost one request to GitHub each time. */
const JWKS_MIN_REFRESH_MS = 60 * 1000;
const JWKS_TIMEOUT_MS = 5000;

const claimsSchema = z.object({
  repository: z.string().regex(/^[^/]+\/[^/]+$/),
  repository_id: z.string().regex(/^\d+$/),
  repository_owner_id: z.string().regex(/^\d+$/),
  exp: z.number(),
});

export interface GithubIdentity {
  /** "owner/name", for display only: it can change. */
  repository: string;
  repositoryId: string;
}

export type GithubOidcResult =
  | { ok: true; identity: GithubIdentity }
  | { ok: false; reason: 'invalid' | 'owner-not-allowed' | 'unavailable' };

export interface GithubOidcConfig {
  ownerIds: string[];
  audience: string;
}

const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, '');

/** The configuration, or null when the feature is off. */
export function githubOidcConfig(): GithubOidcConfig | null {
  const ownerIds = (process.env.GITHUB_OIDC_OWNER_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  const audience = withoutTrailingSlash((process.env.GITHUB_OIDC_AUDIENCE ?? '').trim());
  return ownerIds.length > 0 && audience !== '' ? { ownerIds, audience } : null;
}

/** The boot warning for a half-done configuration, or null. */
export function githubOidcWarning(): string | null {
  const owners = process.env.GITHUB_OIDC_OWNER_IDS?.trim();
  const audience = process.env.GITHUB_OIDC_AUDIENCE?.trim();
  if (Boolean(owners) === Boolean(audience)) return null;
  return (
    'GITHUB_OIDC_OWNER_IDS and GITHUB_OIDC_AUDIENCE work together and only one ' +
    'is set: uploads without a project token stay refused. See docs/API.md.'
  );
}

/** Project tokens contain no dot, so the two kinds can't be confused. */
export function looksLikeJwt(token: string): boolean {
  return token.split('.').length === 3;
}

let cache: { keys: HonoJsonWebKey[]; fetchedAt: number } | null = null;
let lastAttemptAt = 0;

/** Test-only: forget the keys of GitHub. */
export function __resetJwksCache(): void {
  cache = null;
  lastAttemptAt = 0;
}

/** GitHub's public keys, or null when they can't be read. */
async function loadKeys(kid: string): Promise<HonoJsonWebKey[] | null> {
  const now = Date.now();
  const known = cache?.keys.some((key) => key.kid === kid) ?? false;
  if (cache && known && now - cache.fetchedAt < JWKS_TTL_MS) return cache.keys;
  if (cache && now - lastAttemptAt < JWKS_MIN_REFRESH_MS) return cache.keys;

  lastAttemptAt = now;
  try {
    const response = await fetch(JWKS_URL, { signal: AbortSignal.timeout(JWKS_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = (await response.json()) as { keys?: HonoJsonWebKey[] };
    if (!Array.isArray(body.keys)) throw new Error('no keys in the answer');
    cache = { keys: body.keys, fetchedAt: now };
    return cache.keys;
  } catch (err) {
    logger.error('Could not read the public keys of GitHub Actions', {
      error: {
        name: err instanceof Error ? err.name : 'Error',
        message: err instanceof Error ? err.message : 'Unknown error',
      },
    });
    // A key that GitHub published once still verifies its own tokens.
    return known && cache ? cache.keys : null;
  }
}

function keyIdOf(token: string): string | null {
  try {
    const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
    return typeof header?.kid === 'string' ? header.kid : null;
  } catch {
    return null;
  }
}

/** Verify a token of GitHub Actions and return the repository it comes from. */
export async function verifyGithubToken(
  token: string,
  config: GithubOidcConfig
): Promise<GithubOidcResult> {
  const kid = keyIdOf(token);
  if (!kid) return { ok: false, reason: 'invalid' };

  const keys = await loadKeys(kid);
  if (!keys) return { ok: false, reason: 'unavailable' };

  let payload: unknown;
  try {
    payload = await verifyWithJwks(token, {
      keys,
      allowedAlgorithms: ['RS256'],
      verification: { iss: ISSUER, aud: config.audience },
    });
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  const claims = claimsSchema.safeParse(payload);
  if (!claims.success) return { ok: false, reason: 'invalid' };
  if (!config.ownerIds.includes(claims.data.repository_owner_id)) {
    return { ok: false, reason: 'owner-not-allowed' };
  }
  return {
    ok: true,
    identity: {
      repository: claims.data.repository,
      repositoryId: claims.data.repository_id,
    },
  };
}
