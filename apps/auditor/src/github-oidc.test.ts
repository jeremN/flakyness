import { describe, it, expect, vi } from 'vitest';
import { githubActionsToken } from './github-oidc';

const env = {
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://pipelines.test/token?api-version=2.0',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
};

describe('githubActionsToken', () => {
  it('asks for a token made for this API, without a trailing slash', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ value: 'a.b.c' })));
    await expect(githubActionsToken('https://fk.test/', env, fetchImpl)).resolves.toBe('a.b.c');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe('https://pipelines.test/token?api-version=2.0&audience=https%3A%2F%2Ffk.test');
    expect(init.headers).toEqual({ Authorization: 'Bearer request-token' });
  });

  it('is null outside GitHub Actions', async () => {
    const fetchImpl = vi.fn();
    await expect(githubActionsToken('https://fk.test', {}, fetchImpl)).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fails when GitHub refuses or answers without a token', async () => {
    const refused = vi.fn(async () => new Response('', { status: 403 }));
    await expect(githubActionsToken('https://fk.test', env, refused)).rejects.toThrow('HTTP 403');
    const empty = vi.fn(async () => new Response('{}'));
    await expect(githubActionsToken('https://fk.test', env, empty)).rejects.toThrow('without an identity token');
  });
});
