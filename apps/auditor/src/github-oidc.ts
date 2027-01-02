/**
 * The identity token of the current GitHub Actions job, for an API that knows
 * its owner (docs/API.md, "GitHub Actions without a token"). Null outside
 * GitHub Actions and in a job without the `id-token: write` permission.
 */
export async function githubActionsToken(
  apiUrl: string,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  const requestUrl = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) return null;

  const url = new URL(requestUrl);
  url.searchParams.set('audience', apiUrl.replace(/\/+$/, ''));
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${requestToken}` } });
  if (!res.ok) throw new Error(`GitHub refused an identity token: HTTP ${res.status}`);
  const { value } = (await res.json()) as { value?: string };
  if (!value) throw new Error('GitHub answered without an identity token');
  return value;
}
