# Flackyness API Documentation

Base URL: `http://localhost:8080` (development) or your production URL

## Authentication

All write endpoints require Bearer token authentication:

```http
Authorization: Bearer your-project-token
```

**Read endpoints** (`GET /api/v1/projects/*`, `GET /api/v1/tests/*`) are open
by default. If the server sets `READ_TOKEN`, they require a Bearer token that
is **either**:

| Token | Scope |
|---|---|
| `READ_TOKEN` | every project on the instance |
| a project token | that project only |

`GET /api/v1/projects` and `GET /api/v1/tests/flaky/:id` accept `READ_TOKEN`
only — they are not scoped to a single project.

A project token presented for a *different* project gets `401`, so a project
token can never read another project's data.

Tokens are generated per-project and should be stored securely (e.g., GitLab CI/CD variables).

### GitHub Actions without a token

A GitHub Actions job can upload reports and audits without a project token. It
proves which repository it runs in with an
[identity token signed by GitHub](https://docs.github.com/en/actions/reference/security/oidc),
sent as the Bearer token. Nothing to create beforehand: the first upload of a
repository creates its project. Off by default. To turn it on, set both on the API:

| Variable | Value |
|---|---|
| `GITHUB_OIDC_OWNER_IDS` | Numeric ids of the accounts whose repositories may upload, separated by commas (`https://api.github.com/users/<name>` shows it). Every repository of these accounts can create projects. |
| `GITHUB_OIDC_AUDIENCE` | The public URL of this API. The workflow must ask for a token with this audience. The GitHub Action and the auditor do it with their API URL, so use the same one. |

- The project takes the name of the repository. `?project=<name>` on
  `POST /reports` and `POST /audits` gives a repository several projects (1 to
  100 letters, digits, spaces, dots, hyphens or underscores).
- A project belongs to the repository that created it. Another repository can't
  write to it, and renaming the repository or the project keeps the link.
- A project created with a token is never adopted: the same name gives `409`.
- The identity token also reads the repository's own projects where a project
  token would.
- New projects have no team, so only global admins see them until one is set.

Any workflow of an allowed repository that has `id-token: write` can upload,
including a pull request from a branch of that repository. Same exposure as a
repository secret.

| Status | Meaning |
|---|---|
| `401` | Invalid or expired token, or another audience |
| `403` | The owner of the repository is not allowed |
| `409` | The name belongs to another project |
| `503` | The API could not read GitHub's public keys |

---

## Authentication (user accounts)

> **Enforced (plan 058).** Signing in now changes what you can see and do:
> per-team read scoping and role-gated writes are live — see
> [Authorization model](#authorization-model) below. `READ_TOKEN` and
> `ADMIN_TOKEN` behave exactly as before; per-project ingest tokens are now
> also scoped to their own project on reads (previously, on a deployment with
> `READ_TOKEN` unset, a project token could read every project).

User accounts (`users`/`sessions`, migration `0011`) sign in with a
scrypt-hashed password and get back an HttpOnly session cookie (`fk_session`),
mounted at `/api/v1/auth`. Where it is accepted in place of a Bearer token
differs by credential, and the split is deliberate:

- **In place of `ADMIN_TOKEN`: yes, on the admin API.** `adminOrGlobalAdminAuth`
  (`middleware/auth.ts:118-124`) admits either a valid `ADMIN_TOKEN` bearer or
  a session with standing on that surface, and then authorizes per user. An
  install with no `ADMIN_TOKEN` set at all is a supported — in fact preferred —
  deployment; the static token is break-glass. The same applies to the mute
  route, which is why `PATCH /api/v1/tests/flaky/:id` answers `403` rather
  than `401` to a session that is recognised but lacks the role.
- **In place of `READ_TOKEN`: yes. In place of a project token: no.** Since
  backlog #41, `readAuth` admits a validated session on its own: on an install
  with `READ_TOKEN` set, a signed-in user reads without the bearer, and
  `resolveAccess` scopes them to their teams' projects (a cross-team read is
  `404`). `projectAuth` (ingest) still reads the `Authorization` header only.
  A client that sends both the cookie and the `READ_TOKEN` bearer, as the
  dashboard does, authenticates as the user: the session wins, see
  `middleware/access.ts:42-43`.

Accounts are provisioned by a global admin via
[User Provisioning](#user-provisioning) (`/api/v1/admin/users`, `ADMIN_TOKEN`
gated) — see that section for the create/list/update/reset-password/delete
endpoints. Teams and per-team membership are managed via
[Team & Membership](#team--membership) (`/api/v1/admin/teams`, also
`ADMIN_TOKEN` gated).

**`COOKIE_SECURE`** controls the `Secure` attribute on the `fk_session`
cookie. `true` forces it on, `false` forces it off; left unset, it defaults
to `NODE_ENV === 'production'` — secure automatically in production, and off
elsewhere so the plain-HTTP docker-compose default and the E2E build keep
working without extra configuration. The API logs a one-time warning at boot
whenever it will issue cookies without `Secure`.

> **Session lifetime is 7 days of _inactivity_, not 7 days total.** Each
> authenticated request more than an hour after the last one pushes the
> expiry out by another 7 days, so a user who visits daily never has to sign
> in again. There is deliberately no absolute lifetime cap. To end a session
> early, call `POST /auth/logout`; changing a password revokes every session
> the user holds.

**Rate limiting.** `POST /login` and `POST /change-password` are the only
two requests here that are a password guess, so they're throttled at 10
requests/minute per IP — see [Rate Limiting](#rate-limiting). `GET /me` and
`POST /logout` carry no credential to guess and use the normal 100/minute
limit instead: an earlier revision put all four behind the strict limiter,
which meant every server-rendered dashboard page view (2–5 `/me` calls each)
shared one bucket across every user behind the dashboard container's single
IP, and could 429 ordinary browsing.

### Sign In

```http
POST /api/v1/auth/login
```

**Body:**
```json
{
  "email": "jane@example.com",
  "password": "correct horse battery staple"
}
```
`email` is lower-cased (not trimmed) before lookup, so a differently-cased
address signs into the same account. It is **not** trimmed: `email`
validation (`z.string().email()`) rejects leading/trailing whitespace before
lower-casing ever runs, so a padded address (`"  jane@example.com  "`) `400`s
rather than being silently cleaned up.

**Response (200):**
```json
{
  "user": {
    "id": "uuid",
    "email": "jane@example.com",
    "displayName": "Jane Doe",
    "isGlobalAdmin": false
  },
  "mustChangePassword": false
}
```
Also sets `Set-Cookie: fk_session=<token>; HttpOnly; SameSite=Lax; Path=/;
Max-Age=604800` (plus `Secure` when `COOKIE_SECURE` says so — see above).
`mustChangePassword` signals a forced first-login reset.

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed body (missing/invalid `email` or `password`). |
| `401` | `{ "error": "Invalid email or password" }` — identical for an unknown email and a wrong password, so a failed attempt cannot be used to enumerate accounts. |
| `429` | Rate limited — 10 attempts/minute per IP. |

**Example:**
```bash
curl -sX POST "http://localhost:8080/api/v1/auth/login" \
  -H "Content-Type: application/json" \
  -c cookies.txt \
  -d '{"email": "jane@example.com", "password": "correct horse battery staple"}'
```

### Sign Out

```http
POST /api/v1/auth/logout
```

No body. Idempotent — calling it with no session cookie still succeeds,
since the caller's goal ("I am not signed in") is already true.

**Response (200):**
```json
{ "success": true }
```
Also deletes the session row (if any) and clears the `fk_session` cookie
(`Max-Age=0`).

No error responses beyond the normal rate limit (100 requests/minute per IP
— see the note above).

**Example:**
```bash
curl -sX POST "http://localhost:8080/api/v1/auth/logout" -b cookies.txt
```

### Get Current User

```http
GET /api/v1/auth/me
```

Requires a valid `fk_session` cookie. The dashboard's source of truth for
scoping its UI.

**Response (200):**
```json
{
  "user": {
    "id": "uuid",
    "email": "jane@example.com",
    "displayName": "Jane Doe",
    "isGlobalAdmin": false,
    "mustChangePassword": false
  },
  "teams": [
    {
      "id": "uuid",
      "name": "my-team",
      "role": "team_admin"
    }
  ]
}
```
`teams` is always present in the response shape. Each team includes the user's
per-team role (`team_admin` or `member`). The array is empty if the user is not
a member of any team.

**Error responses:**

| Status | Condition |
|--------|-----------|
| `401` | `{ "error": "Not authenticated" }` — no cookie, an unrecognized cookie, or a revoked/expired session. An expired session is also reaped from the database on this request. |

Rate limited at the normal 100 requests/minute per IP, not the stricter
auth limit — see the note above.

**Example:**
```bash
curl -s "http://localhost:8080/api/v1/auth/me" -b cookies.txt
```

### Change Password

```http
POST /api/v1/auth/change-password
```

Requires a valid `fk_session` cookie. Serves both a voluntary change and the
forced first-login reset (`mustChangePassword`).

**Body:**
```json
{
  "currentPassword": "correct horse battery staple",
  "newPassword": "a much longer replacement passphrase"
}
```
`newPassword` must be at least 12 characters — length only, no
character-class rules (NIST SP 800-63B recommends length over composition) —
and must **differ from the current password**. Reusing it is refused with
`400 password_reused`; NIST SP 800-63B §6.1.1 requires that a temporary secret
not be reused, and this route is the only exit from the
`password_change_required` boundary, so "rotating" a leaked temporary password
to itself would clear the flag while leaving the leaked secret live.

**Response (200):**
```json
{ "success": true }
```
Also clears `mustChangePassword`, revokes **every other** session the user
holds, and re-issues a fresh `fk_session` cookie for the caller — a password
change that left other devices signed in would not actually have revoked
anything.

Each change also increments the user's **password version** (session epoch).
Every session carries the version of the password it was issued from, and a
session with an older version is treated as signed out. This kills a session
that a concurrent login inserts after the revocation: that login verified the
old password before the change committed.

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | `newPassword` shorter than 12 characters, or a malformed body. |
| `400` | `{ "error": "New password must differ from the current one", "code": "password_reused" }` — key off `code`, not the message. Nothing is changed: the flag stays set, the hash is untouched, and no session is revoked or re-issued. |
| `401` | Not authenticated, or `{ "error": "Current password is incorrect" }`. |
| `409` | `{ "error": "Password was changed by another request. Sign in again.", "code": "password_conflict" }` — the password changed (for example, an admin reset) between the `currentPassword` check and the write. Nothing is changed and no session is issued. The caller's session is now stale: sign in again. |
| `429` | Rate limited — 10 attempts/minute per IP. |

**Example:**
```bash
curl -sX POST "http://localhost:8080/api/v1/auth/change-password" \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{"currentPassword": "old-password-at-least-12-chars", "newPassword": "new-password-at-least-12-chars"}'
```

### Authorization model

| Caller | Reads | Writes |
|---|---|---|
| Global admin (user or `ADMIN_TOKEN`) | every project, including unassigned ones | everything |
| `team_admin` | their teams' projects | their teams' projects (settings, rules, token rotation, mute) |
| `member` | their teams' projects | none |
| Project token | its own project | its own project (ingest) |
| `READ_TOKEN` | every project | none |
| Anonymous (only when `READ_TOKEN` is unset) | every project | none |

A read for a project outside your scope returns **`404`**, not `403` — the API
does not confirm that a project you cannot see exists. A write you lack the
*role* for, on a project you *can* see, returns **`403`**.

**Setting `READ_TOKEN` is still what closes an instance to anonymous readers.**
Teams scope users; they do not retroactively close a deployment whose operator
chose to leave reads open. See [Authentication](#authentication) above.

A handful of further behaviors worth knowing about, each real and each easy
to be surprised by if you only read the table above:

1. **Existence-hiding is partial.** For a **valid but nonexistent** project
   id, [Get Project Flaky Tests](#get-project-flaky-tests),
   [Get Quarantine List](#get-quarantine-list-ci-consumable),
   [Get Project Test Runs](#get-project-test-runs), and
   [Get Flake Rate Trend](#get-flake-rate-trend) return `200` with an empty
   payload, while a project that exists but belongs to another team returns
   `404`. So on those four routes a `404` *does* reveal that the id names a
   real project — but only to someone already holding a 122-bit random UUID.
   [Get Run Detail](#get-run-detail-per-run-results) likewise answers `Run not
   found` where the scope guard answers `Project not found`.
2. **Per-project ingest tokens are now scoped on reads too.** On a deployment
   with `READ_TOKEN` **unset**, a project-A token previously got `200` on
   project B's read routes (`readAuth` short-circuits when `READ_TOKEN` is
   unset) and saw every project in [List Projects](#list-projects). It now
   gets `404` and a one-element list. This is the intended
   `project token → its own project` rule and a tightening rather than a
   leak, but it is a live behavior change for open self-hosted installs.
3. **`teamId` is now returned by `GET /api/v1/projects`.** Additive; safe
   because the array is already scoped, so a caller only ever sees the team
   ids of projects they may already read.
4. **Muting still requires an admin bearer or a `team_admin` session — never
   a project token.** See
   [Mute / Unmute a Flaky Test](#mute--unmute-a-flaky-test).
5. **Part of the admin API is global-admin only, not merely
   `ADMIN_TOKEN`-or-session-gated like the rest.** Each of the following
   returns `403 "Global admin required"` for a `team_admin` session. Derived
   from the guards in the code rather than counted, so it does not go stale by
   arithmetic — the enforcement points are the router-wide gates in
   `routes/admin-teams.ts` and `routes/admin-users.ts`, and the per-route
   `canAdministerTeams()` checks in `routes/admin.ts`:

   - **Every route under `/api/v1/admin/teams`** — team list/create/rename/
     delete and all membership add/change-role/remove. Team CRUD is never
     delegated; a team_admin administers *within* a team, not the team set.
   - **Every route under `/api/v1/admin/users`** — user list, provision,
     update, reset-password, delete. Same reasoning: provisioning accounts is
     an operator act.
   - **`POST /api/v1/admin/projects`** — creating a project is an operator
     act, not a team act.
   - **`DELETE /api/v1/admin/projects/:id`** — destructive and irreversible.
   - **`PATCH /api/v1/admin/projects/:id` when the body carries `teamId`** —
     *conditional*: a team_admin may patch their own project's flakiness
     config, but not reassign it. Otherwise they could grant another team read
     access one-way, or orphan the project permanently. See
     [Update Project Flakiness Config](#update-project-flakiness-config).
   - **`GET /api/v1/admin/health`** — install-wide telemetry with no
     team-scope story.

   Note the direction of the old error here, since it may have been relied
   on: this list previously read "**two** admin endpoints", naming only the
   `teamId` reassignment and System Health. That was wrong in the
   **permissive** direction — a reader would have expected a team_admin to be
   able to create and delete projects, and to manage teams and users.

**`GET` and `PATCH /api/v1/tests/flaky/:id` agree (backlog #41).** With
`READ_TOKEN` set, a session-only caller used to get `401` on the `GET` while
the `PATCH` accepted it, so a `team_admin` could mute a test they could not
read. Now a session satisfies `readAuth`, so both routes accept the same
session and scope it the same way.

---

## Endpoints

### Health Check

```http
GET /health
```

**Response:**
```json
{
  "status": "ok",
  "timestamp": "2024-12-11T12:00:00.000Z"
}
```

---

### API Info

```http
GET /api/v1
```

**Response:**
```json
{
  "name": "Flackyness API",
  "version": "0.0.1"
}
```

---

### Projects

#### List Projects

```http
GET /api/v1/projects
```

**Response:**
```json
{
  "projects": [
    {
      "id": "uuid",
      "name": "my-project",
      "teamId": "uuid",
      "createdAt": "2024-12-01T00:00:00.000Z"
    }
  ]
}
```
`teamId` (plan 058) is the project's owning [team](#team--membership), or
`null` if unassigned. The array itself is already scoped to what the caller
may read (see [Authorization model](#authorization-model)) — a global admin
or `READ_TOKEN` sees every project, a signed-in user sees only their teams',
and a project token sees only its own.

#### Get Project Stats

```http
GET /api/v1/projects/:id/stats
```

**Response:**
```json
{
  "project": {
    "id": "uuid",
    "name": "my-project"
  },
  "activeFlakyTests": 5,
  "resolvedThisWeek": 2,
  "totalRuns": 150,
  "totalTests": 250
}
```

#### Get Project Flaky Tests

```http
GET /api/v1/projects/:id/flaky-tests?status=active&limit=50
```

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `status` | string | `active` | Filter by status: `active`, `resolved`, `ignored`, or `all` |
| `limit` | number | `50` | Number of flaky tests to return, clamped to `[1, 100]` |

**Response:**
```json
{
  "flakyTests": [
    {
      "id": "uuid",
      "testName": "user login should work",
      "testFile": "tests/auth.spec.ts",
      "firstDetected": "2024-12-01T00:00:00.000Z",
      "lastSeen": "2024-12-11T00:00:00.000Z",
      "flakeCount": 15,
      "totalRuns": 50,
      "flakeRate": "0.30",
      "status": "active"
    }
  ]
}
```

#### Get Quarantine List (CI-consumable)

```http
GET /api/v1/projects/:id/quarantine
GET /api/v1/projects/:id/quarantine?format=playwright
```

A machine-readable view of the project's flaky-test rows, shaped for a CI
job to act on directly. It splits rows into two sets that must never be
conflated:

- **`muted`** — `status = 'ignored'`. An operator explicitly muted the test
  via [Mute / Unmute a Flaky Test](#mute--unmute-a-flaky-test). Human
  judgment. **Safe to skip.**
- **`flaky`** — `status = 'active'`. Auto-detected by the current threshold.
  Machine judgment only. **Advisory** — retry or annotate it, but Flackyness
  deliberately does **not** offer a way to skip it automatically. Silently
  skipping a test nobody has signed off on could hide a real regression.

`grepInvert` is a ready-to-use Playwright `--grep-invert` regex. It follows the
line Playwright compares it with (project, file, titles and tags), so a muted
test is skipped in its own file only. It is built from
**`muted` tests only** — it never includes `flaky` (auto-detected) tests.
It is `""` (empty string) when there are no muted tests — not `null`, and
not a regex that matches everything. **Always check for an empty string
before passing it to `--grep-invert`**: passing an empty pattern runs zero
tests instead of the full suite, which is worse than not filtering at all.

There is no pagination limit — a CI consumer needs the *complete* quarantine
set, or the skip list is wrong. A hard safety cap of 1000 rows applies;
`truncated: true` signals the cap was hit (a project with over 1000
quarantined tests has a bigger problem than pagination).

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `format` | string | (unset) | `playwright` returns the bare `grepInvert` pattern as `text/plain`, so a CI job can do `curl … > skip.txt` without `jq`. Omit for the JSON shape below. |

**Response (JSON, default):**
```json
{
  "projectId": "uuid",
  "muted": [
    { "testName": "flaky login test", "testFile": "tests/auth.spec.ts", "flakeRate": "0.4200", "lastSeen": "2024-12-11T00:00:00.000Z" }
  ],
  "flaky": [
    { "testName": "checkout retries under load", "testFile": "tests/checkout.spec.ts", "flakeRate": "0.1100", "lastSeen": "2024-12-11T00:00:00.000Z" }
  ],
  "grepInvert": "(?:^|\\s)tests[\\\\/]auth\\.spec\\.ts(?: @\\S+)* flaky login test(?: @\\S+)*$",
  "truncated": false
}
```

**Response (`?format=playwright`):** `text/plain; charset=utf-8`, body is
just the `grepInvert` string (may be empty).

An unknown-but-well-formed project id returns `200` with empty arrays and
`grepInvert === ""` (an empty quarantine list is a valid answer, not a
`404`). A malformed id returns `400`.

**Example — skip only operator-muted tests in CI:**
```bash
SKIP=$(curl -s "$FLACKYNESS_URL/api/v1/projects/$PROJECT_ID/quarantine?format=playwright")
if [ -n "$SKIP" ]; then
  npx playwright test --grep-invert "$SKIP"
else
  npx playwright test
fi
```
The `-n` guard is not decoration — it is what stops an empty pattern from
being passed to `--grep-invert`, which would otherwise skip the entire suite.

#### Get Project Test Runs

```http
GET /api/v1/projects/:id/runs?limit=20
```

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `limit` | number | `20` | Number of runs to return, clamped to `[1, 100]` |
| `offset` | number | `0` | Number of runs to skip |
| `status` | string | — | `failed` returns the runs with a failed test, `passed` the others (those with retries included) |
| `branch` | string | — | Runs of this branch only |

**Response:**
```json
{
  "runs": [
    {
      "id": "uuid",
      "branch": "main",
      "commitSha": "abc123def456",
      "pipelineId": "12345",
      "startedAt": "2024-12-11T12:00:00.000Z",
      "finishedAt": "2024-12-11T12:05:00.000Z",
      "totalTests": 100,
      "passed": 95,
      "failed": 3,
      "skipped": 1,
      "flaky": 1,
      "createdAt": "2024-12-11T12:00:00.000Z"
    }
  ],
  "counts": { "all": 36, "failed": 21, "passed": 15 },
  "branches": ["main", "fix/cart-sync"],
  "defaultBranch": "main",
  "lastRunAt": "2024-12-11T12:00:00.000Z"
}
```

- `runs` are newest first.
- `counts` covers every stored run, or those of `branch` when it is set. It
  does not depend on `status`, `limit` or `offset`.
- `branches` holds every branch with a run, the most recently active first,
  100 at most.

#### Get Run Detail (per-run results)

```http
GET /api/v1/projects/:id/runs/:runId
GET /api/v1/projects/:id/runs/:runId?status=all
```

Returns one run's summary plus its individual test results. The run lookup
is scoped by **both** `:id` and `:runId` (`WHERE test_runs.id = :runId AND
test_runs.project_id = :id`) — a well-formed `runId` that belongs to a
*different* project returns `404`, not that project's data.

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `status` | string | `failed`+`flaky` | `all` returns every result; `failed`, `flaky`, `passed`, or `skipped` returns only that one status; omitted (or unparseable) defaults to `failed`+`flaky` results only — the default view is "what needs attention", not the full suite. |

Results are ordered `failed`, then `flaky`, then `skipped`, then `passed`;
within a status, alphabetically by `testName`. Capped at 2000 rows —
the default scope will essentially never hit this, but `?status=all` on a
large suite could otherwise return an unbounded payload; `truncated: true`
signals the cap was hit (same semantics as the quarantine endpoint's flag).
The ordering is applied before the cap, so a truncated response drops
`passed` rows first and never hides a `failed` or `flaky` result.

**Response:**
```json
{
  "run": {
    "id": "uuid",
    "branch": "main",
    "commitSha": "abc123def456",
    "pipelineId": "12345",
    "startedAt": "2024-12-11T12:00:00.000Z",
    "finishedAt": "2024-12-11T12:05:00.000Z",
    "createdAt": "2024-12-11T12:00:00.000Z",
    "totalTests": 100,
    "passed": 95,
    "failed": 3,
    "skipped": 1,
    "flaky": 1
  },
  "results": [
    {
      "testName": "checkout should redirect after payment",
      "testFile": "tests/checkout.spec.ts",
      "status": "failed",
      "durationMs": 4200,
      "retryCount": 1,
      "errorMessage": "Expected redirect to /success, got /checkout",
      "tags": [],
      "annotations": [],
      "failureDetail": {
        "errors": [
          {
            "message": "Expected redirect to /success, got /checkout",
            "stack": "Error: Expected redirect to /success, got /checkout\n    at /app/tests/checkout.spec.ts:42:11",
            "snippet": "  40 |   await page.click('#pay');\n  41 |   await expect(page).toHaveURL('/success');\n> 42 |   // failed here"
          }
        ],
        "stdout": "Starting checkout flow...\n",
        "attachments": [
          { "name": "screenshot", "contentType": "image/png", "path": "test-results/checkout-failed/screenshot.png" }
        ]
      },
      "earlier": { "runs": 20, "problems": 5, "failedInARow": 5 }
    }
  ],
  "truncated": false,
  "slowest": [
    { "testName": "checkout should redirect after payment", "durationMs": 4200 }
  ]
}
```

- `earlier` sums up what the test did **before** this run on the same branch,
  over the project's `windowDays`: its results, how many failed or passed on
  retry, and how many failed in a row right before this run. A failure with
  `runs` above 0 and `problems` at 0 is new. `earlier` is `null` for a result
  that is neither `failed` nor `flaky`.
- `slowest` holds the 4 slowest tests of the run, whatever `status` is.

**Note:** `errorMessage` is only the first error's message text, truncated
to 10,000 characters. `failureDetail` carries richer detail for the same
result: every distinct error's message/stack/snippet (up to 10), stdout and
stderr (each flattened and capped at 10,000 characters), and attachment
**metadata only** — `{ name, contentType, path }`. The attachment *files*
themselves (screenshots, videos, traces) are never stored by Flackyness —
only their name/type/path are recorded for cross-referencing the CI job's
own artifacts. `failureDetail` is `null` for passing results and for any
result ingested before this field existed.

A malformed `:id` or `:runId` returns `400`. A well-formed `:runId` that
doesn't exist, or belongs to a different project than `:id`, returns `404`.

#### Get Real-Time Flakiness Analysis

```http
GET /api/v1/projects/:id/analysis?days=14&threshold=0.05
```

Computes flakiness directly from stored test results (not cached). Responds
`404` if the project doesn't exist.

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `days` | number | project's `windowDays` override, else `14` | Analysis window in days, clamped to `[1, 90]` |
| `threshold` | number | project's `flakeThreshold` override, else `0.05` | Flake-rate threshold (0–1) above which a test is considered flaky, clamped to `[0, 1]` |

An explicit `days` or `threshold` query param always overrides the project's
stored config (see [Update Project Flakiness Config](#update-project-flakiness-config)).
`minRuns` is not query-overridable here; it always comes from the project's
resolved config (default `3`).

**Response:**
```json
{
  "windowDays": 14,
  "threshold": 0.05,
  "defaultBranch": "main",
  "flakyTests": [
    {
      "testName": "user login should work",
      "testFile": "tests/auth.spec.ts",
      "totalRuns": 20,
      "passCount": 15,
      "failCount": 2,
      "flakyCount": 3,
      "flakeRate": 0.15,
      "isFlaky": true,
      "lastSeen": "2024-12-11T12:00:00.000Z",
      "verdict": "flaky",
      "unstableCommits": 3,
      "totalCommits": 18,
      "consecutiveFailures": 0
    }
  ],
  "allTests": [
    {
      "testName": "user login should work",
      "testFile": "tests/auth.spec.ts",
      "totalRuns": 20,
      "passCount": 15,
      "failCount": 2,
      "flakyCount": 3,
      "flakeRate": 0.15,
      "isFlaky": true,
      "lastSeen": "2024-12-11T12:00:00.000Z",
      "verdict": "flaky",
      "unstableCommits": 3,
      "totalCommits": 18,
      "consecutiveFailures": 0
    }
  ]
}
```


##### Health verdict

`flakeRate` counts every failure, on any branch, so a test that fails on every
run reads as 100% flaky. `verdict` tells the two cases apart. It does not change
`isFlaky`, `flaky_tests` or their notifications, but auto-quarantine only mutes
a test whose verdict is `flaky`, unless a `consecutive` rule asks for it.

The first matching row wins:

| `verdict` | Meaning |
|-----------|---------|
| `broken` | The latest 3 or more results on the default branch all failed |
| `flaky` | The share of unstable commits reaches `threshold`, or the test broke and recovered at least twice on the default branch. A commit is unstable when the test passed on retry, or both passed and failed on it, on any branch |
| `failing` | The latest result on the default branch failed, but fewer than 3 in a row |
| `insufficient-data` | The test failed, and never ran on the default branch |
| `healthy` | None of the above |

`unstableCommits` / `totalCommits` and `consecutiveFailures` (on the default
branch) are the evidence. Skipped results are ignored. The default branch is
the project's `defaultBranch`, else `main` (see
[Update Project Flakiness Config](#update-project-flakiness-config)).

Results are matched by test name. If separate jobs upload the same test name
for the same commit from different environments (for example one browser per
job), a failure in only one of them reads as instability.

##### Slower and missing tests

Next to its verdict, a test can have a `slowdown` or be `missing`. Both are
computed live from the results of the window on the default branch, and do not
feed quarantine or notifications. They are `null` for a muted test.

- `slowdown`: `{ beforeMs, nowMs, since }`. The latest 3 passes all took at
  least 1.5 times the usual duration, and at least 500 ms more. The usual
  duration is the median of the passes before them, 5 at least. Only passes on
  the first attempt are timed. It ends by itself when the test is fast again, or
  once the new duration has become the usual one.
- `missing`: `{ lastSeen, missedRuns }`. The test ran at least `minRuns` times
  (never fewer than 2), then was absent from at least 2 later runs of the same
  suite. Two runs are the same suite when the later one holds at least half of
  the tests of the other, so a project can send several suites at different
  paces. The absence must also be 1.5 times longer than any earlier one of this
  test. A skipped test is not missing. A renamed test is: its old name stopped
  running. It ends when the test runs again, or as its last runs leave the
  window.

The tests of a suite that is no longer sent at all are not `missing`: see
`stoppedSuites` in [Get Project Health](#get-project-health).

#### Get Project Health

```http
GET /api/v1/projects/:id/health
```

One call with everything the dashboard's home page shows. Computed live from
stored results, over the project's own `windowDays`, `flakeThreshold` and
`minRuns`. Takes no query parameters. Responds `404` if the project doesn't
exist.

**Response:**
```json
{
  "windowDays": 14,
  "minRuns": 3,
  "defaultBranch": "main",
  "lastRunAt": "2024-12-11T12:00:00.000Z",
  "totalTests": 25,
  "counts": { "broken": 1, "failing": 0, "flaky": 2, "healthy": 21, "insufficient-data": 1 },
  "attentionCounts": { "broken": 1, "failing": 0, "flaky": 1 },
  "attention": [
    {
      "testName": "Orders > downloads an invoice",
      "verdict": "broken",
      "unstableCommits": 0,
      "totalCommits": 20,
      "consecutiveFailures": 6,
      "failingSince": "2024-12-10T06:00:00.000Z",
      "recent": ["passed", "failed", "failed", "failed", "failed", "failed", "failed"],
      "lastError": "TimeoutError: locator.click: Timeout 30000ms exceeded.",
      "flakyTestId": "9b2c0f0e-6a3b-4c43-8a59-2f1f6a0d7a11"
    }
  ],
  "muted": { "total": 1, "firstName": "Home > loads under 3 seconds" },
  "slower": { "total": 1, "firstName": "Search > finds a product" },
  "missing": { "total": 0, "firstName": null },
  "stoppedSuites": [
    {
      "lastRunId": "uuid",
      "lastRunAt": "2024-12-06T02:00:00.000Z",
      "tests": 1200,
      "firstTest": "Cart > adds an item",
      "firstFile": "src/cart.test.ts"
    }
  ],
  "daily": [
    { "date": "2024-12-10", "runs": 0, "failed": null, "retried": null },
    { "date": "2024-12-11", "runs": 4, "failed": 7, "retried": 6 }
  ]
}
```

- `counts` covers every test of the window, by [verdict](#health-verdict).
  `attention` and `attentionCounts` cover the `broken`, `failing` and `flaky`
  tests that are **not muted**. `attention` is sorted worst first and holds at
  most 50 tests.
- `lastRunAt` is the latest run ever received, inside the window or not. It is
  `null` for a project that never received a report.
- `recent` holds up to 12 results, oldest first, skipped ones left out. For
  `broken` and `failing` it covers the default branch only, like the verdict.
- `lastError` is the first line of the latest error, cut at 300 characters.
- `flakyTestId` is the id to [mute](#mute--unmute-a-flaky-test) the test with. It is `null`
  when the test has no flaky-test record.
- `slower` and `missing` count the tests with a
  [slowdown or an absence](#slower-and-missing-tests).
- `stoppedSuites` lists the suites that are no longer sent to the default
  branch while the project still sends others, largest first. A suite is
  recognised by the tests its runs share. It is listed after at least `minRuns`
  runs (never fewer than 2), then a silence of 3 days or more that is also 1.5
  times longer than any earlier one. The silence is measured up to the latest run
  of the project: when nothing arrives at all, only `lastRunAt` tells. `tests`
  counts those of its last run, and `firstTest` and `firstFile` help to
  recognise it. A suite leaves the list when it arrives again, or as its runs
  leave the window.
- `daily` holds 14 UTC days, today last, all branches together. `failed` and
  `retried` are `null`, not `0`, on a day without runs.

#### Get Project Tests

```http
GET /api/v1/projects/:id/tests?days=14
```

Every test of the window with its [verdict](#health-verdict), its latest
results and whether it is muted: the data of the dashboard's Tests page.
Responds `404` if the project doesn't exist.

**Query Parameters:**
| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `days` | number | No | the project's `windowDays` | Window in days, clamped to `[1, 90]` |

**Response:**
```json
{
  "windowDays": 14,
  "minRuns": 3,
  "defaultBranch": "main",
  "lastRunAt": "2024-12-11T12:00:00.000Z",
  "tests": [
    {
      "testName": "Orders > downloads an invoice",
      "testFile": "e2e/orders.spec.ts",
      "verdict": "broken",
      "unstableCommits": 0,
      "totalCommits": 20,
      "consecutiveFailures": 6,
      "failingSince": "2024-12-10T06:00:00.000Z",
      "slowdown": null,
      "missing": null,
      "recent": ["passed", "failed", "failed", "failed", "failed", "failed", "failed"],
      "lastError": "TimeoutError: locator.click: Timeout 30000ms exceeded.",
      "totalRuns": 20,
      "flakeRate": 0.3,
      "lastSeen": "2024-12-11T12:00:00.000Z",
      "muted": false,
      "mutedAt": null,
      "flakyTestId": "9b2c0f0e-6a3b-4c43-8a59-2f1f6a0d7a11"
    }
  ]
}
```

- The list is not paginated. Tests that need attention come first, worst
  first, then the slower and missing ones, then the muted ones, then the rest.
- `slowdown` and `missing` are explained in
  [Slower and missing tests](#slower-and-missing-tests).
- A muted test stays in the list even without results in the window, because
  CI skips it.
- `flakeRate` is the share of runs that failed or passed on retry. It is
  `null`, not `0`, for a test without runs.
- `mutedAt` is `null` for a test that is not muted, and for one muted before
  the history of mutes existed.
- `recent`, `lastError` and `flakyTestId` follow the rules of
  [Get Project Health](#get-project-health).

#### Get Flake Rate Trend

```http
GET /api/v1/projects/:id/trend?days=7
```

Daily flake rate aggregation for the requested window.

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `days` | number | `7` | Trend window in days, clamped to `[1, 90]` |

**Response:**
```json
{
  "days": ["Jul 4", "Jul 5", "Jul 6", "Jul 7", "Jul 8", "Jul 9", "Jul 10"],
  "rates": [1.2, null, 2.5, 1.8, 0.0, 3.1, 1.2]
}
```

`rates` are flake percentages (0–100) per day, computed as `(flaky + failed) / total * 100`.

**`rates[i]` is `null` — not `0` — for a day with zero runs.** "CI never ran
that day" and "CI ran and nothing flaked" are different facts; collapsing
them into `0` draws a confident flat line through a hole in the data (a
weekend, an outage, a paused pipeline) — precisely the case where this
endpoint actually knows nothing. A day with at least one run always reports
a plain number, including a genuine `0.0`. This mirrors the identical
`flakeRate: null` rule on [Get Per-Test Flake-Rate Trend](#get-per-test-flake-rate-trend);
a consumer (chart, alert) must not treat `null` as "healthy" and should
render it as a gap, not a zero.

The `days` query parameter is clamped to `[1, 90]`; an unparseable value
(e.g. `days=abc`) falls back to the default of `7` rather than producing an
empty series.

---

### Reports

#### Upload a Test Report (Playwright JSON, JUnit XML or CTRF)

```http
POST /api/v1/reports?branch=main&commit=abc123&pipeline=12345
```

The target project is identified by the Bearer token. `project` is only read for an
upload [from GitHub Actions without a token](#github-actions-without-a-token).

**Headers:**
```http
Authorization: Bearer your-project-token
Content-Type: application/json
```

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `branch` | string | No | Git branch name; defaults to `main`; max 255 chars |
| `commit` | string | Yes | Git commit SHA, max 40 chars |
| `pipeline` | string | No | CI pipeline ID; max 100 chars |
| `wait` | string | No | Set to exactly `true` to await flakiness reconciliation before responding — see [Synchronous ingest (`?wait=true`)](#synchronous-ingest-wait-true) below. Any other value (absent, `1`, `yes`) takes the default async behavior. |

**Body:** Raw Playwright JSON report (from `--reporter=json`), a JUnit XML report, or a
CTRF report. 10 MB at most.

##### Format detection

The format is detected from the **body content**, not `Content-Type` — CI
uploaders frequently send an inaccurate or generic content type. The body is
read once and dispatched by shape to the first recognized report format:
**JUnit XML** (the body starts with `<`), **Playwright JSON** (a JSON
object with a top-level `suites` key) or **CTRF** (a JSON object whose
`reportFormat` is `CTRF`, or whose `results` holds `summary` and `tests`). `Content-Type: application/json` or
`application/xml` are both accepted (or any other value) — send whichever
your CI tool defaults to.

A body matching a recognized format that fails to parse returns
`400 { "error": "Failed to parse <format> report: <details>" }` (`<format>`
is `JUnit`, `Playwright` or `CTRF`). A body matching no recognized format
returns `400 { "error": "Unrecognized report format" }`.

##### JUnit XML support

JUnit XML is the common output format for jest-junit, pytest, Go, Maven
Surefire, Cypress, and most other test runners. Both a `<testsuites>` root
(possibly wrapping multiple, possibly nested `<testsuite>` elements) and a
bare single `<testsuite>` root (pytest's default) are accepted.

Per `<testcase>`, status is derived structurally:

| Testcase contains | Status |
|--------------------|--------|
| a `<failure>` or `<error>` child | `failed` |
| a `<skipped>` child (and no `<failure>`/`<error>`) | `skipped` |
| none of the above | `passed` |

**JUnit reports never produce a `flaky` status and `retryCount` is always
`0`** — the JUnit format has no retry semantics (a rerun that an emitter
encodes as a duplicate `<testcase>` is not something Flackyness infers
within a single report). Flakiness for JUnit-sourced tests instead emerges
the same way it already does for everything else: from the flake-rate
`(failed + flaky) / total` computed **across multiple report uploads** for
the same test name (see [Get Real-Time Flakiness Analysis](#get-real-time-flakiness-analysis)).
A test that fails in 1 of 3 JUnit uploads is flagged flaky by that rate,
even though each individual upload only ever reports it as plainly `passed`
or `failed`.

Field mapping: `testName` is `classname › name` (or just `name` when
`classname` is empty/absent); `testFile` prefers the testcase's own `file`
attribute, then falls back to the containing `<testsuite>`'s `file`
attribute, then `classname`, then `''`. `durationMs` comes from the `time`
attribute (seconds → milliseconds), defaulting to `0` when absent. The same
name/file (500 char) and error-message (10,000 char) truncation the
Playwright parser applies also apply here. `tags` and `annotations` are
always empty arrays for JUnit-sourced results (JUnit has no equivalent
concept) — they persist as `NULL`, same as an empty Playwright report.
Reports over 50,000 `<testcase>` elements are rejected with a `400`.

##### CTRF support

[CTRF](https://ctrf.io) (Common Test Report Format) is one JSON format with
reporters for Cypress, Jest, Vitest, Mocha, Go, .NET and others. Prefer it to
JUnit XML when your tool retries tests: CTRF says which ones passed on a retry.

| Tool | How to write the report |
|------|-------------------------|
| Jest | `jest --reporters=default --reporters=jest-ctrf-json-reporter` |
| Cypress | [`cypress-ctrf-json-reporter`](https://www.npmjs.com/package/cypress-ctrf-json-reporter) in `setupNodeEvents` |
| Go | `go test -json ./... \| go-ctrf-json-reporter -o ctrf.json` ([source](https://github.com/ctrf-io/go-ctrf-json-reporter)) |
| .NET (Microsoft.Testing.Platform) | package `Microsoft.Testing.Extensions.CtrfReport` (preview), then `--report-ctrf` |
| .NET (VSTest) | `dotnet test --logger trx`, then [`DotnetCtrfJsonReporter`](https://github.com/ctrf-io/dotnet-ctrf-json-reporter) |

| CTRF test | Status |
|-----------|--------|
| `passed`, with `flaky: true` or a failed attempt in `retryAttempts` | `flaky` |
| `passed` | `passed` |
| `failed` | `failed` |
| `other`, with `rawStatus` `error`, `timeout`, `timedout`, `aborted` or `broken` | `failed` |
| `skipped`, `pending`, any other `other` | `skipped` |

Field mapping: `testName` is the suites and the name joined with ` › `. A suite
that is only the name of the file is left out, and a name that already contains
its suites (Jest, Vitest, xUnit) is kept as it is. `testFile` is `filePath`,
without the checkout folder of a GitHub runner. `durationMs` adds up all the
attempts. `retryCount` is the number of `retryAttempts`, or `retries`. The error
messages, output and attachment names are stored for failed and flaky tests only.
The counts are computed from the tests, not read from `summary`.

Only `name` and `status` are required on a test. Any other field that is missing
or of the wrong type is ignored. Reports over 50,000 tests are rejected with a
`400`.

**Response (201):**
```json
{
  "success": true,
  "testRun": {
    "id": "uuid",
    "projectId": "uuid",
    "project": "my-project",
    "branch": "main",
    "commit": "abc123",
    "pipeline": "12345",
    "summary": {
      "total": 100,
      "passed": 95,
      "failed": 2,
      "flaky": 3,
      "skipped": 0
    }
  }
}
```

##### Synchronous ingest (`?wait=true`)

By default, ingesting a report triggers flakiness reconciliation (the
recomputation that updates `flaky_tests`) **in the background** — the `201`
above is returned as soon as the report is stored, **before** `flaky_tests`
necessarily reflects it. This keeps high-throughput CI uploaders from
blocking on recomputation, but it means a client that immediately reads
flakiness state afterward (e.g. [Get Quarantine List](#get-quarantine-list-ci-consumable) or
[Get Project Flaky Tests](#get-project-flaky-tests)) is racing that background job — it may
still see pre-ingest state.

Pass `?wait=true` to opt into synchronous behavior instead: the response is
only sent once `flaky_tests` has been reconciled for this ingest, and the
body gains a `reconcile` field describing what changed:

```http
POST /api/v1/reports?branch=main&commit=abc123&wait=true
```

```json
{
  "success": true,
  "testRun": { "...": "unchanged, same shape as above" },
  "reconcile": {
    "newlyFlaky": ["auth.spec.ts › should log in"],
    "newlyResolved": []
  }
}
```

`newlyFlaky` / `newlyResolved` are test names that transitioned status as
part of *this* reconcile (see [Get Real-Time Flakiness Analysis](#get-real-time-flakiness-analysis)
for the underlying transition rules) — an empty array means nothing
transitioned, not that reconciliation didn't run. A client that then
immediately calls the quarantine or flaky-tests endpoints is guaranteed to
see this ingest's effect, with no polling required.

**Latency trade-off**: `?wait=true` adds the reconcile's DB work (a scan of
this project's `test_results` within the configured window, then an upsert)
to the request's latency — normally low tens of milliseconds, but it scales
with the project's history and test count. Do not set it as the default for
a high-throughput uploader; use it only where a caller specifically needs the
post-ingest guarantee (the shipped GitHub Action uses it for exactly this
reason — see [`docs/GITHUB_ACTION.md`](GITHUB_ACTION.md)).

**Bounded, and never turns a successful upload into a `500`**: the report is
already committed by the time reconciliation runs, so a reconcile that fails
or takes longer than 10 seconds does not fail the request — it still returns
`201`, with the failure reported in the body instead:

```json
{
  "success": true,
  "testRun": { "...": "..." },
  "reconcile": { "error": "Reconcile timed out after 10000ms" }
}
```

A slow reconcile under `?wait=true` keeps running in the background past the
timeout, same as the default path.

**Uploads that overlap share a reconcile**: one runs at a time per project.
Uploads that arrive meanwhile wait for the next one, which covers them all: each
gets the same `reconcile` result, and one notification is sent, with the branch
and commit of the latest upload.

---

### Audits

Quality audits (plan 060): accessibility, SEO and performance checks over a
list of URLs, produced by [`apps/auditor`](../apps/auditor/README.md). Audits
are stored apart from test runs — they never feed flakiness detection.

#### Upload an Audit Report

```http
POST /api/v1/audits?branch=main&commit=abc123&pipeline=12345
```

Authenticated like `POST /reports`: the project is identified by its Bearer
ingest token. Shares the ingest rate limiter — and, because it is the same
limiter instance, the same **60 requests/minute per token** budget as
`POST /reports`.

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `branch` | string | No | Branch the audit belongs to; defaults to `main`; max 255 chars. Regression baselines are **per branch**. |
| `commit` | string | No | Commit SHA, max 40 chars. Optional, unlike `/reports`: a scheduled audit of production has no commit. |
| `pipeline` | string | No | CI pipeline ID; max 100 chars |

**Body:** an AuditReport v1 (JSON):

```json
{
  "version": 1,
  "tool": { "name": "flackyness-auditor", "version": "0.0.1" },
  "startedAt": "2026-09-26T08:00:00.000Z",
  "finishedAt": "2026-09-26T08:01:10.000Z",
  "pages": [
    {
      "url": "https://www.example.com/",
      "device": "mobile",
      "checks": [
        { "category": "a11y", "score": 0.93,
          "issues": [{ "id": "color-contrast", "severity": "serious", "message": "Elements must meet minimum color contrast ratio thresholds", "count": 3 }] },
        { "category": "seo", "score": 1, "issues": [] },
        { "category": "perf", "score": 0.78,
          "metrics": { "lcp": 2900, "fcp": 1400, "cls": 0.02, "tbt": 180, "ttfb": 320 },
          "issues": [{ "id": "lcp-needs-improvement", "severity": "moderate", "message": "Largest Contentful Paint is 2900 ms (good: <= 2500 ms)" }] }
      ]
    },
    { "url": "https://www.example.com/down", "device": "mobile", "error": "net::ERR_CONNECTION_REFUSED", "checks": [] }
  ]
}
```

| Field | Constraint |
|-------|------------|
| `pages` | 1–500 entries. Over the cap is `400`, never truncated. |
| `pages[].device` | `mobile` \| `desktop` |
| `pages[].error` | Set when the page never loaded; stored on the run (`pageErrors`), not as result rows. |
| `checks[].category` | `a11y` \| `seo` \| `perf`, each at most once per page |
| `checks[].score` | `0`–`1`, or `null` when the check ran but could not score (**not** `0`) |
| `checks[].issues` | ≤ 200. `id` is stable across runs — regressions key on it. `severity`: `critical` \| `serious` \| `moderate` \| `minor` \| `info` |
| `checks[].metrics` | ≤ 20 finite numbers. Perf uses `lcp`, `fcp`, `tbt`, `ttfb` (ms) and `cls`. |

**Response** `201`:

```json
{
  "success": true,
  "auditRun": {
    "id": "…", "projectId": "…", "project": "my-app", "branch": "main", "commit": "abc123", "pipeline": "12345",
    "summary": { "pages": 2, "failedPages": 1, "checks": 3, "scores": { "a11y": 0.93, "seo": 1, "perf": 0.78 } }
  },
  "previousRunId": "…",
  "regressions": [
    { "kind": "new_issue", "url": "https://www.example.com/", "device": "mobile", "category": "a11y",
      "issueId": "color-contrast", "severity": "serious", "message": "…" },
    { "kind": "score", "url": "…", "device": "mobile", "category": "perf", "previous": 0.91, "current": 0.78 },
    { "kind": "metric", "url": "…", "device": "mobile", "category": "perf", "metric": "lcp", "previous": 2100, "current": 2900 }
  ]
}
```

`summary.scores` is the mean per category; a category with no scored result
is `null`, never `0`.

##### Regressions

Computed synchronously against the **previous audit run on the same branch**
(`previousRunId`; `null` and `regressions: []` for the first run on a branch),
so a CI job can fail on them without a second request. Only
`(url, device, category)` triples present in both runs are compared — a new
page has no baseline. Ordered: new issues (by severity), then score drops, then
metrics.

| Kind | Rule |
|------|------|
| `new_issue` | An issue `id` absent from the baseline. `info` issues never count. A higher `count` on an existing id is **not** a regression. |
| `score` | Dropped by **≥ 0.05**. Skipped when either side is `null`. |
| `metric` | `lcp`/`fcp`: grew ≥ 20% **and** ≥ 250 ms. `ttfb`/`tbt`: ≥ 20% **and** ≥ 100 ms. `cls`: grew ≥ 0.05. Both arms are required so jitter on a fast page and a wobble on a slow one are both ignored. |

**Errors:** `400` for a non-JSON body or an invalid report (`{ "error": "Invalid audit report: <path>: <reason>" }`), `401` for a missing/invalid token.

#### List Audit Runs

```http
GET /api/v1/projects/:id/audits?branch=main&limit=30
```

Read-authenticated like every project read (`readAuth` + team scope). Newest
first, each run with its per-category mean `scores` (`null` = unmeasured) —
the data behind a score-over-time chart. `branches` lists the audited branches,
the most recently audited first and at most 100, whatever the `branch` filter.

| Parameter | Type | Description |
|-----------|------|-------------|
| `branch` | string | Only runs on this branch (default: all); 1–255 chars, an empty or longer value is a `400` |
| `limit` | number | 1–100, default 30; unparseable falls back to 30 |

```json
{
  "runs": [
    { "id": "…", "branch": "main", "commitSha": null, "pipelineId": "991",
      "startedAt": "…", "finishedAt": "…", "createdAt": "…",
      "pageCount": 40, "failedPages": 0,
      "scores": { "a11y": 0.94, "seo": 0.97, "perf": 0.71 } }
  ],
  "branches": ["main"],
  "defaultBranch": "main"
}
```

`400` for a malformed project id, `404` for an unknown (or not-yours) project.

#### Get an Audit Run

```http
GET /api/v1/projects/:id/audits/:runId
```

The run (with `pageErrors`, tool name/version and mean `scores`), every check
result **worst score first** (`null` scores last), and `regressions` against
the previous run on the same branch — the same rules as the upload response.
Scoped by both ids: a `runId` from another project is a `404`. `results` is
capped at 2000 with `truncated: true` (a valid report holds at most 1500).

```json
{
  "run": { "id": "…", "branch": "main", "pageCount": 2, "failedPages": 0, "pageErrors": null,
           "toolName": "flackyness-auditor", "toolVersion": "0.0.1", "scores": { "a11y": 0.67, "seo": 0.75, "perf": 0.95 }, "…": "…" },
  "results": [
    { "url": "…", "device": "mobile", "category": "a11y", "score": "0.3462", "metrics": null, "issues": [ … ] }
  ],
  "truncated": false,
  "previousRunId": "…",
  "previousScores": { "a11y": 0.71, "seo": 0.75, "perf": 0.95 },
  "regressions": [ … ]
}
```

`previousScores` holds the mean scores of the previous run, `null` when there is
none. `results[].score` is the stored decimal as a **string** (`"0.3462"`), like
every decimal column in this API; `run.scores` means are numbers.

---

### Tests

#### Get Test History

```http
GET /api/v1/tests/:name/history?project=project-id
```

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `project` | string | Yes | Project ID |

**Response:**
```json
{
  "testName": "user login should work",
  "flakyInfo": {
    "id": "uuid",
    "testName": "user login should work",
    "testFile": "tests/auth.spec.ts",
    "flakeRate": "0.30",
    "status": "active",
    "firstDetected": "2024-12-01T00:00:00.000Z",
    "lastSeen": "2024-12-11T00:00:00.000Z"
  },
  "stats": {
    "totalRuns": 50,
    "passed": 35,
    "failed": 10,
    "flaky": 5,
    "skipped": 0,
    "avgDuration": 1500
  },
  "history": [
    {
      "id": "uuid",
      "status": "flaky",
      "durationMs": 1234,
      "retryCount": 1,
      "errorMessage": null,
      "tags": ["@smoke"],
      "annotations": [{ "type": "issue", "description": "JIRA-999" }],
      "createdAt": "2024-12-11T12:00:00.000Z",
      "branch": "main",
      "commitSha": "abc123"
    }
  ]
}
```

`tags` (`string[] | null`) and `annotations` (`{ type: string; description?: string }[] | null`) come from the
Playwright report's test case (and, for annotations, its per-project entries) and are `null` when the report
carried none.

#### Get Per-Test Flake-Rate Trend

```http
GET /api/v1/tests/:name/trend?project=project-id&days=30
```

Daily flake-rate trend for a single test, so you can answer "is this test
getting worse, or settling down?" There is no snapshot table behind this —
it's computed on demand from `test_results` every request (same approach as
[Get Flake Rate Trend](#get-flake-rate-trend) for a whole project).

**Query Parameters:**
| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `project` | string | Yes | — | Project ID (a test name is only unique within a project) |
| `days` | number | No | `30` | Trend window in days, clamped to `[1, 90]` |

**Response:**
```json
{
  "testName": "Checkout › should complete purchase",
  "projectId": "uuid",
  "days": 30,
  "direction": "worsening",
  "trend": [
    { "date": "2026-06-14", "totalRuns": 4, "failed": 0, "flaky": 0, "flakeRate": 0 },
    { "date": "2026-06-15", "totalRuns": 0, "failed": 0, "flaky": 0, "flakeRate": null },
    { "date": "2026-06-16", "totalRuns": 5, "failed": 2, "flaky": 1, "flakeRate": 0.6 }
  ]
}
```

`trend` always has exactly `days` entries, oldest first, one per calendar
day in the window — a day with no runs is zero-filled rather than omitted.
`flakeRate` is `(failed + flaky) / totalRuns` for that day, computed the
same way as everywhere else in the product (`skipped` counts toward
neither); it is a plain number when `totalRuns > 0`.

**`flakeRate: null` means the test did not run that day — it is not a `0`.**
"The test didn't run" and "the test ran and never flaked" are different
facts, and a consumer (chart, alert) must not treat `null` as "healthy". A
day with `totalRuns: 0` is always paired with `flakeRate: null`.

`direction` (`'improving' | 'worsening' | 'stable' | 'insufficient-data'`)
compares the mean flake rate of the first half of the window against the
second half, counting only days that actually had runs. A swing of `0.05`
or less (absolute) is `'stable'`; if either half has no runs at all, it's
`'insufficient-data'`. This is a deliberately crude heuristic meant to sort
a list, not a statistical claim.

**The trend horizon is bounded by the project's data retention** (see
[retentionDays](#update-project-flakiness-config) under Admin Endpoints). This endpoint
reads directly from `test_results`, so once a project has `retentionDays`
configured and old runs are pruned, days older than that window have no
rows left — they report `totalRuns: 0` and `flakeRate: null`, identical to
a day that genuinely had no runs. The trend silently shortens; it does not
error.

#### Get Test Health

```http
GET /api/v1/tests/:name/health?project=project-id
```

The [verdict](#health-verdict) of one test over the project's `windowDays`,
with the numbers and the latest failure that explain it: the data of the
dashboard's test page. `project` is required. A test the project never saw
gets empty numbers, not a `404`, like [Get Test History](#get-test-history).

**Response:**
```json
{
  "testName": "Checkout > should complete purchase",
  "windowDays": 14,
  "minRuns": 3,
  "flakeThreshold": 0.05,
  "defaultBranch": "main",
  "lastRunAt": "2024-12-11T12:00:00.000Z",
  "verdict": "flaky",
  "unstableCommits": 2,
  "totalCommits": 20,
  "consecutiveFailures": 0,
  "failingSince": null,
  "slowdown": { "beforeMs": 1900, "nowMs": 4900, "since": "2024-12-09T06:00:00.000Z" },
  "missing": null,
  "recent": ["passed", "flaky", "passed", "failed", "passed"],
  "lastError": "Error: expect(locator).toHaveText(expected) failed",
  "totalRuns": 20,
  "passed": 17,
  "failed": 1,
  "flaky": 2,
  "flakeRate": 0.15,
  "avgDurationMs": 4900,
  "lastPassedAt": "2024-12-11T12:00:00.000Z",
  "flakyTestId": "9b2c0f0e-6a3b-4c43-8a59-2f1f6a0d7a11",
  "muted": { "at": "2024-12-10T09:00:00.000Z", "automatic": false, "until": null },
  "latestFailure": {
    "runId": "uuid",
    "branch": "main",
    "commitSha": "39056a4",
    "createdAt": "2024-12-11T06:00:00.000Z",
    "status": "failed",
    "message": "Error: expect(locator).toHaveText(expected) failed",
    "stack": "Error: expect(locator).toHaveText(expected) failed\n    at checkout.spec.ts:42:5"
  },
  "daily": [
    { "date": "2024-12-10", "runs": 0, "failed": null, "retried": null },
    { "date": "2024-12-11", "runs": 4, "failed": 1, "retried": 1 }
  ]
}
```

- `slowdown` and `missing` are explained in
  [Slower and missing tests](#slower-and-missing-tests).
- `recent` holds up to 40 results. `flaky` in `recent` and `latestFailure.status`
  means that the test passed on retry.
- `muted` is `null` for a test that is not muted. `until` is set for an
  automatic mute, which ends by itself.
- `latestFailure` is `null` without a failure in the window.
- `lastPassedAt` is the latest pass on the first attempt, inside the window or
  not.
- `daily` has one entry per UTC day of the window, 30 at most, today last.
  `failed` and `retried` are `null`, not `0`, on a day without runs.

#### Get Flaky Test by ID

```http
GET /api/v1/tests/flaky/:id
```

Returns a single flaky-test row by its UUID. Responds `404` if no flaky test with that ID exists.

**Response:**
```json
{
  "flakyTest": {
    "id": "uuid",
    "projectId": "uuid",
    "testName": "user login should work",
    "testFile": "tests/auth.spec.ts",
    "firstDetected": "2024-12-01T00:00:00.000Z",
    "lastSeen": "2024-12-11T00:00:00.000Z",
    "flakeCount": 15,
    "totalRuns": 50,
    "flakeRate": "0.30",
    "status": "active"
  }
}
```

#### Mute / Unmute a Flaky Test

```http
PATCH /api/v1/tests/flaky/:id
```

Requires the admin Bearer token (see [Admin Endpoints](#admin-endpoints)), a
global-admin session, or a `team_admin` session for the team that owns the
test's project — **never** a project token, even though ingest itself uses
one: this is a management action, not a per-project write. See
[Authorization model](#authorization-model).

**Body:**
```json
{
  "status": "ignored"
}
```

Only `"ignored"` (mute) and `"active"` (unmute) are accepted. `"resolved"` is system-managed and rejected with `400`. Reconcile passes (triggered on every report ingest) never overwrite an `"ignored"` status back to `"active"` or `"resolved"` — an operator must explicitly unmute.

A manual mute sets `mute_source` to `"manual"` and clears any auto-quarantine
expiry — manual mutes are **indefinite** and never auto-released by the
auto-quarantine engine (which only ever releases `mute_source: "auto"` rows).
A manual unmute clears `mute_source` back to `null` and stamps
`quarantine_released_at`. Both actions append one row to the internal
`quarantine_events` audit trail (`event: "manual_mute"` /
`"manual_unmute"`, `source: "manual"`) — there is no API endpoint to read
this table in v1; it exists for future auditing/UI.

**Response:**
```json
{
  "flakyTest": {
    "id": "uuid",
    "projectId": "uuid",
    "testName": "user login should work",
    "testFile": "tests/auth.spec.ts",
    "firstDetected": "2024-12-01T00:00:00.000Z",
    "lastSeen": "2024-12-11T00:00:00.000Z",
    "flakeCount": 15,
    "totalRuns": 50,
    "flakeRate": "0.30",
    "status": "ignored"
  }
}
```

Responds `400` for a malformed ID or an invalid `status` value; `401` if the
caller carries no admin/session credential at all (anonymous, `READ_TOKEN`,
or a project token); `403` if the caller can see the flaky test's project but
lacks the role to write it (e.g. a `member`, or a `team_admin` of a different
team); `404` if no flaky test with that ID exists, or if the caller cannot
read its project.

---

## Admin Endpoints

Admin endpoints accept the `ADMIN_TOKEN` environment variable as a bearer
credential:

```http
Authorization: Bearer your-admin-token
```

**They also accept a signed-in session (plan 058)** — a global admin, or a
`team_admin` for at least one team, using the `fk_session` cookie from
[Authentication (user accounts)](#authentication-user-accounts) in place of
the header above. A `team_admin` session is then scoped per-project by each
route (see [Authorization model](#authorization-model)); team CRUD and user
CRUD stay global-admin-only regardless of credential, since those are never
delegated per team.

> ⚠️ **Security:** Set a strong `ADMIN_TOKEN` in production. Generate with: `openssl rand -hex 32`

> **Dashboard console:** the SvelteKit dashboard ships a `/admin` web console
> (plan 053) that drives these same endpoints — list, create, edit settings,
> rotate token, prune, delete, plus teams/users management. As of plan 059
> it is gated by real user accounts (`hooks.server.ts` redirects an
> anonymous visitor to `/login`; the Teams/Users screens additionally require
> `isGlobalAdmin`), and forwards the signed-in user's own session to the API
> (`$lib/server/adminApi.ts`) rather than spending a shared `ADMIN_TOKEN` on
> their behalf — the dashboard no longer holds that token at all. No
> endpoint contract changes; the console is a thin client of the API below.

### List All Projects

```http
GET /api/v1/admin/projects
```

**Response:**
```json
{
  "projects": [
    {
      "id": "uuid",
      "name": "my-project",
      "gitlabProjectId": "123",
      "teamId": null,
      "hasToken": true,
      "createdAt": "2024-12-01T00:00:00.000Z",
      "flakeThreshold": null,
      "windowDays": null,
      "minRuns": null,
      "defaultBranch": null,
      "webhookUrl": null,
      "webhookKind": null,
      "retentionDays": null,
      "autoQuarantineEnabled": false,
      "quarantineThreshold": null,
      "quarantineMinRuns": null,
      "quarantineTtlDays": null,
      "stats": {
        "totalRuns": 150,
        "totalTests": 5000,
        "activeFlakyTests": 5,
        "lastRunAt": "2024-12-01T10:30:00.000Z"
      }
    }
  ]
}
```

`stats.lastRunAt` is `null` until the project receives its first report.

`teamId` is the project's owning [team](#team--membership), or `null` if
unassigned (the default). `projects.team_id` is `ON DELETE SET NULL`, so a
deleted team leaves its former projects unassigned rather than deleting them.

`flakeThreshold`, `windowDays`, and `minRuns` are per-project flakiness detection
overrides — see [Update Project Flakiness Config](#update-project-flakiness-config).
`null` means the project uses the built-in default for that field.

`webhookUrl` is an optional outbound notification URL — see
[Flaky-Test Transition Webhooks](#flaky-test-transition-webhooks). `null` means
no webhook is configured.

`webhookKind` picks the payload format sent to `webhookUrl` — `"slack"`,
`"generic"`, or `null` (the default) to auto-detect from the URL host. See
**Channel selection** under
[Flaky-Test Transition Webhooks](#flaky-test-transition-webhooks).

`retentionDays` is an optional per-project data retention window — see
[Update Project Flakiness Config](#update-project-flakiness-config) and
[Prune Project Data](#prune-project-data). `null` (the default for every
project, including ones created before this field existed) means **keep
forever**; no data is ever deleted automatically.

`autoQuarantineEnabled`, `quarantineThreshold`, `quarantineMinRuns`, and
`quarantineTtlDays` configure auto-quarantine — see
[Update Project Flakiness Config](#update-project-flakiness-config).
`autoQuarantineEnabled` defaults to `false` (opt-in, current behavior
unchanged); the other three are `null` until overridden, meaning they use
their respective built-in defaults.

### Create Project

```http
POST /api/v1/admin/projects
```

**Body:**
```json
{
  "name": "new-project",
  "gitlabProjectId": "123",  // optional
  "teamId": "uuid"  // optional — assigns the project to an existing team
}
```

**Response (201):**
```json
{
  "project": {
    "id": "uuid",
    "name": "new-project",
    "gitlabProjectId": "123",
    "teamId": "uuid",
    "createdAt": "2024-12-11T00:00:00.000Z"
  },
  "token": "flackyness_abc123...",
  "warning": "Save this token securely. It will not be shown again."
}
```

Returns `400` with `{ "error": "Team not found" }` if `teamId` doesn't
reference an existing team (checked before the insert, so an unknown
`teamId` never surfaces as a raw FK-violation `500`).

**Omitting `teamId` leaves the project unassigned** (`team_id IS NULL`) —
there is no default team to fall back to. This is not merely cosmetic:
per-team access control (plan 058) makes an unassigned project visible to
global admins only, so a project created without `teamId` is invisible to
the person who created it and to their team. If you are provisioning
projects programmatically (e.g. from CI), pass `teamId` explicitly.

### Rotate Token

```http
POST /api/v1/admin/projects/:id/rotate-token
```

**Response:**
```json
{
  "project": {
    "id": "uuid",
    "name": "my-project"
  },
  "token": "flackyness_newtoken...",
  "warning": "Save this token securely. The old token is now invalid."
}
```

### Update Project Flakiness Config

```http
PATCH /api/v1/admin/projects/:id
```

Update a project's per-project flakiness detection overrides, its
transition-notification webhook, its data retention, its team assignment,
and/or its auto-quarantine config. Fields omitted from the body are left
unchanged; sending a field as `null` explicitly clears it back to the
built-in default (or, for `webhookUrl`, disables the webhook; for
`retentionDays`, reverts to "keep forever"; for `teamId`, unassigns the
project). At least one field is required.

**Body (all fields optional, but at least one required):**
```json
{
  "flakeThreshold": 0.1,
  "windowDays": 30,
  "minRuns": 5,
  "defaultBranch": "develop",
  "webhookUrl": "https://example.com/hooks/flackyness",
  "webhookKind": "slack",
  "retentionDays": 60,
  "autoQuarantineEnabled": true,
  "quarantineThreshold": 0.25,
  "quarantineMinRuns": 5,
  "quarantineTtlDays": 10,
  "teamId": "uuid"
}
```

| Field | Type | Range | Description |
|-------|------|-------|-------------|
| `flakeThreshold` | number \| null | `[0, 1]` | Flake-rate threshold above which a test is considered flaky. `null` resets to the default (`0.05`). |
| `windowDays` | integer \| null | `[1, 90]` | Analysis window in days used by background flakiness reconciliation. `null` resets to the default (`14`). |
| `minRuns` | integer \| null | `[1, 100]` | Minimum number of runs required before a test is analyzed. `null` resets to the default (`3`). |
| `defaultBranch` | string \| null | 1–255 chars | Branch whose history decides the `broken` [health verdict](#health-verdict). `null` resets to the default (`main`). |
| `webhookUrl` | string \| null | max 2048 chars, `http:`/`https:` only | Outbound URL notified on flaky-test transitions — see [Flaky-Test Transition Webhooks](#flaky-test-transition-webhooks) — **and** on auto-quarantine entry/exit — see [Auto-Quarantine Webhooks](#auto-quarantine-webhooks). Both share this one URL. `null` disables both. |
| `webhookKind` | `"slack"` \| `"generic"` \| null | — | Explicit payload-format override for `webhookUrl`. `null` (default) auto-detects from the URL host (`hooks.slack.com` → Slack format, else generic). Set to `"slack"` for a self-hosted **Mattermost** URL, which accepts Slack's payload but isn't on `hooks.slack.com`. See **Channel selection** under [Flaky-Test Transition Webhooks](#flaky-test-transition-webhooks). |
| `retentionDays` | integer \| null | `[1, 3650]` | Days of `test_runs` history to keep — see [Prune Project Data](#prune-project-data). `null` (the default) means **keep forever**; no global default exists. |
| `autoQuarantineEnabled` | boolean | — | Turns auto-quarantine on/off for this project. Defaults to `false` (opt-in; current behavior unchanged). |
| `quarantineThreshold` | number \| null | `[0, 1]` | Flake rate from which a test is auto-quarantined, if its [health verdict](#health-verdict) is `flaky`. A test that fails on every run is never muted this way. `null` resets to the default (`0.20`). Must be **>= the resolved `flakeThreshold`** (this request's, if it sets one, else the stored/default value) — a quarantine bar below the detection bar is rejected with `400`. |
| `quarantineMinRuns` | integer \| null | `[1, 100]` | Minimum number of runs required before a test is (re-)quarantined. `null` resets to the resolved `minRuns`. |
| `quarantineTtlDays` | integer \| null | `[1, 365]` | Mandatory TTL of an auto-quarantine, in days. `null` resets to the default (`7`). |
| `teamId` | string (uuid) \| null | — | Reassigns the project to another [team](#team--membership), or `null` to unassign it. Must reference an existing team (checked before the update — see error responses below). **Global admin only** — a `team_admin` session gets `403` even for a project they can otherwise fully manage, because reassigning (or orphaning) a project can grant another team read access, or make it invisible to everyone but a global admin. |

**Response (200):**
```json
{
  "project": {
    "id": "uuid",
    "name": "my-project",
    "gitlabProjectId": "123",
    "teamId": "uuid",
    "createdAt": "2024-12-01T00:00:00.000Z",
    "flakeThreshold": 0.1,
    "windowDays": 30,
    "minRuns": 5,
    "defaultBranch": "develop",
    "webhookUrl": "https://example.com/hooks/flackyness",
    "webhookKind": "slack",
    "retentionDays": 60,
    "autoQuarantineEnabled": true,
    "quarantineThreshold": 0.25,
    "quarantineMinRuns": 5,
    "quarantineTtlDays": 10
  }
}
```

Returns `400` if the body fails validation (out-of-range values, a non-`http(s)`
`webhookUrl`, a `quarantineThreshold` below the resolved `flakeThreshold`, a
`teamId` that doesn't reference an existing team, or an empty body); `403` if
the body includes `teamId` (even `null`) and the caller is not a global admin
— see the `teamId` row above; and `404` if the project doesn't exist.

> **The retention/window guard:** `retentionDays` may never be lower than the
> project's *resolved* flakiness `windowDays` (the stored override if set,
> otherwise the default `14`) — pruning data still inside the analysis window
> would make flake rates drift as history vanishes underneath them. A request
> that violates this is rejected with `400` naming both numbers:
> ```json
> { "error": "retentionDays (7) must be >= the flakiness windowDays (14)" }
> ```
> If the same request sets **both** fields, the check validates against the
> **new** `windowDays` being written, not the previously stored one.

> **Tuning flakiness detection:** Flakiness is normally governed by three
> defaults — `windowDays: 14`, `flakeThreshold: 0.05`, `minRuns: 3`. This
> endpoint overrides them per project. Changes take effect on the **next
> report ingest** (the flaky-tests table is only recomputed then), and MAY
> reclassify tests already tracked for the project: tightening a threshold
> can resolve tests that no longer qualify as flaky, while loosening it can
> activate tests that newly cross the bar. This is expected, not a bug.
> `GET /api/v1/projects/:id/analysis` picks up overrides immediately (it's
> computed live), but explicit `days`/`threshold` query params on that
> endpoint still take precedence over the stored project config.

### Flaky-Test Transition Webhooks

Set `webhookUrl` via [Update Project Flakiness Config](#update-project-flakiness-config)
to get a notification whenever a report ingest causes a test to newly become
flaky or a previously-flaky test to resolve.

**Example — set a webhook:**
```http
PATCH /api/v1/admin/projects/:id
Authorization: Bearer your-admin-token
Content-Type: application/json

{ "webhookUrl": "https://example.com/hooks/flackyness" }
```

**Channel selection:** the payload format sent to `webhookUrl` is picked by
`webhookKind` (set alongside `webhookUrl` in the same PATCH body):

| `webhookKind` | Behavior |
|---|---|
| `null` (default) | Auto-detect from the URL: a `hooks.slack.com` host gets the Slack format below; anything else gets the generic format. |
| `"slack"` | Always send the Slack format, regardless of host. |
| `"generic"` | Always send the generic format, regardless of host. |

A self-hosted **Mattermost** instance accepts Slack's incoming-webhook
payload but isn't on `hooks.slack.com`, so auto-detect won't catch it — set
`webhookKind` explicitly to opt in:
```json
{ "webhookUrl": "https://mattermost.example.com/hooks/xyz", "webhookKind": "slack" }
```

**Trigger:** the background reconciliation that already runs after every
`POST /api/v1/reports` ingest (see [Upload Playwright Report](#upload-playwright-report)).
If that reconciliation finds at least one newly-flaky or newly-resolved test
**and** the project has a `webhookUrl` configured, the API sends **one** POST
request per ingest, in the format `webhookKind` (or auto-detection) selects:

**Generic payload:**
```http
POST <webhookUrl>
Content-Type: application/json
```
```json
{
  "event": "flaky_tests_changed",
  "project": { "id": "uuid", "name": "my-project" },
  "newlyFlaky": ["login test flakes on retry"],
  "newlyResolved": ["checkout test"],
  "run": { "branch": "main", "commitSha": "abc123..." },
  "dashboardUrl": null
}
```

**Slack payload** (same event, `DASHBOARD_BASE_URL=https://flackyness.example.com`):
```http
POST <webhookUrl>
Content-Type: application/json
```
```json
{
  "text": "<https://flackyness.example.com/flaky|*my-project*> on `main` — ⚠️ 1 newly flaky: login test flakes on retry  ·  ✅ 1 resolved: checkout test",
  "blocks": [
    {
      "type": "section",
      "text": {
        "type": "mrkdwn",
        "text": "<https://flackyness.example.com/flaky|*my-project*> on `main` — ⚠️ 1 newly flaky: login test flakes on retry  ·  ✅ 1 resolved: checkout test"
      }
    }
  ]
}
```
`text` is a plain Slack mrkdwn summary — Slack's required notification
fallback, and also the part Mattermost renders reliably (its Block Kit
support is partial, so `blocks` degrades to `text` there). `blocks` is the
richer Slack rendering of the same content. The `<url|label>` markup only
appears when `DASHBOARD_BASE_URL` is set (see below); without it, the
project/test name renders as plain mrkdwn text. Project and test names are
mrkdwn-escaped (`& < >`) before interpolation, so a test name can't inject
markup or a live link.

`newlyFlaky` and `newlyResolved` are test names (`newlyFlaky` may be empty if
only resolutions happened, and vice versa — the webhook only fires when at
least one of the two is non-empty). A test that was previously `ignored`
(muted) does **not** count as a transition even if it still meets the flake
threshold — an operator-muted test stays silent. `dashboardUrl` (generic
payload only) links to the project's flaky-test list when the deployment
sets `DASHBOARD_BASE_URL`, and is `null` otherwise — it was always `null` in
earlier releases; existing consumers that ignore the field are unaffected.

**Dashboard deep-links (`DASHBOARD_BASE_URL`):** a deployment-global
environment variable, not a per-project setting. Set it to the dashboard's
public `http(s)` base URL (e.g. `https://flackyness.example.com`, no
trailing slash needed) to have webhook payloads link back into the
dashboard: `<base>/flaky` for this event, `<base>/tests/<url-encoded-test-name>`
for a specific test (auto-quarantine events, below). Unset, empty, or a
non-`http(s)` value disables deep-links everywhere — `dashboardUrl: null` in
the generic payload, plain-text (no `<url|label>`) in the Slack payload.
This is the default and fully backward-compatible.

**Delivery semantics (v1):**
- One best-effort POST per ingest; a 5-second timeout.
- **No retries.** A non-2xx response or network failure is logged
  server-side and otherwise dropped.
- **No payload signing / shared secret.** Anything that can read the
  response body of your webhook endpoint can also forge a payload if it
  knows the URL — do not treat the payload as authenticated.
- Delivery failures never block or delay the `201` response for the report
  ingest that triggered them; the webhook send happens after ingest, in the
  same fire-and-forget background step as flakiness reconciliation.
- `webhookUrl` is set only through the admin-token-protected PATCH route —
  the same trust level as the operator's shell. There is **no IP deny-list**
  in v1 (no protection against pointing the webhook at an internal/private
  address); this is a deliberate tradeoff for a single-operator deployment,
  not an oversight.

### Auto-Quarantine Webhooks

Set `webhookUrl` via [Update Project Flakiness Config](#update-project-flakiness-config)
— the same URL used for [Flaky-Test Transition Webhooks](#flaky-test-transition-webhooks)
— to also get a notification whenever the auto-quarantine engine promotes a
test into quarantine or releases one back out. These only fire for a project
with `autoQuarantineEnabled: true`; see
[Get Quarantine List](#get-quarantine-list-ci-consumable) for how a
quarantined test shows up in `muted`/`grepInvert`.

Channel selection is shared with the flaky-transition webhook above:
`webhookKind` (or host auto-detection) picks generic vs. Slack format for
this webhook too — see **Channel selection** above.

**Trigger:** the same background reconciliation that runs after every
`POST /api/v1/reports` ingest, immediately after flaky-test detection
settles (auto-quarantine reads the freshly-reconciled `flaky_tests` rows).
If that reconciliation promotes a test into quarantine or releases one past
its TTL, **and** the project has a `webhookUrl` configured, the API sends
**one** POST request per transition (a single ingest can therefore fire more
than one of these, unlike the flaky-transition webhook which sends at most
one per ingest):

**Generic payload:**
```http
POST <webhookUrl>
Content-Type: application/json
```
```json
{
  "event": "quarantine_entered",
  "project": { "id": "uuid", "name": "my-project" },
  "testName": "login test flakes on retry",
  "flakeRate": 0.42,
  "expiresAt": "2024-12-18T00:00:00.000Z"
}
```

**Slack payload** (same event, `DASHBOARD_BASE_URL=https://flackyness.example.com`
— the test name links to its trend page, `<base>/tests/<url-encoded-test-name>`):
```json
{
  "text": "🔒 <https://flackyness.example.com/flaky|*my-project*>: quarantined <https://flackyness.example.com/tests/login%20test%20flakes%20on%20retry|login test flakes on retry> (flake rate 42%), muted until 2024-12-18",
  "blocks": [
    {
      "type": "section",
      "text": {
        "type": "mrkdwn",
        "text": "🔒 <https://flackyness.example.com/flaky|*my-project*>: quarantined <https://flackyness.example.com/tests/login%20test%20flakes%20on%20retry|login test flakes on retry> (flake rate 42%), muted until 2024-12-18"
      }
    }
  ]
}
```
A `quarantine_released` event renders as `🔓 <project>: released <test> from
quarantine` (no flake rate or TTL), with the same link markup rules. Without
`DASHBOARD_BASE_URL`, the project/test names render as plain mrkdwn text.

`event` is `quarantine_entered` when a test crosses `quarantineThreshold` and
is auto-muted, or `quarantine_released` when an auto-mute's TTL expires and
the test returns to `active`. `flakeRate` is the test's flake rate at the
time of the transition (`null` if unavailable). `expiresAt` is the ISO
timestamp the quarantine will auto-release at — only populated for
`quarantine_entered`; it is always `null` for `quarantine_released`. The
generic payload's field names/shape are unchanged by this work — it never
had a `dashboardUrl` field and still doesn't; the Slack payload's link
markup is the only way this event carries a dashboard link.

**Delivery semantics (v1):** identical to the flaky-transition webhook above
— one best-effort POST per transition, a 5-second timeout, no retries, no
payload signing, and delivery failures never block or delay the `201`
ingest response (or `?wait=true`'s reconcile, which only waits for the
quarantine *database* state to settle, never for webhook delivery).

### Delete Project

```http
DELETE /api/v1/admin/projects/:id
```

**Response:**
```json
{
  "success": true,
  "message": "Project \"my-project\" and all associated data deleted."
}
```

### Prune Project Data

```http
POST /api/v1/admin/projects/:id/prune
POST /api/v1/admin/projects/:id/prune?confirm=true
```

Deletes `test_runs` older than the project's configured `retentionDays` (set
via [Update Project Flakiness Config](#update-project-flakiness-config)).
`test_results` for those runs cascade automatically via a foreign key —
they are never deleted directly. **`flaky_tests` is never touched by this
route**: it is the product's memory of past and currently-muted flakiness
(including `status: "ignored"` rows) and has no relationship to `test_runs`,
so it survives pruning intact regardless of how much run history is deleted.

Call this endpoint from cron, a CI job, or any trigger you control, or set
`AUTO_PRUNE=true` on the API to prune automatically: after each report upload,
the API deletes the runs of that project that are past its `retentionDays`.
Automatic pruning is off by default, needs a `retentionDays` on the project,
and skips a project whose `retentionDays` is lower than its `windowDays` (with
a warning in the log). A project that receives no report is not pruned.

**Dry-run is the default.** Without `?confirm=true`, the route reports the
counts it *would* delete and **deletes nothing**. Deletion only happens with
the explicit `?confirm=true` query parameter — an admin token plus a `curl`
typo must not be able to destroy history.

**Dry-run response (200), no `?confirm=true`:**
```json
{
  "dryRun": true,
  "cutoff": "2024-11-11T00:00:00.000Z",
  "runsToDelete": 42,
  "resultsToDelete": 1830
}
```

**Confirmed response (200), `?confirm=true`:**
```json
{
  "dryRun": false,
  "cutoff": "2024-11-11T00:00:00.000Z",
  "runsDeleted": 42,
  "resultsDeleted": 1830
}
```

`cutoff` is `now - retentionDays` (ISO 8601); runs with `created_at` older
than `cutoff` are the ones counted/deleted. Deletion happens in batches of
5000 run ids per statement so a first prune of a long-lived database doesn't
hold one enormous lock.

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | `retentionDays` is not configured for this project (`null`) — pruning without an explicit retention is always a mistake. |
| `400` | The stored `retentionDays` is lower than the project's *resolved* `windowDays` — the same guard enforced on PATCH, re-checked here because `windowDays` may have been raised **after** `retentionDays` was set, leaving a stale, invalid pair. Names both numbers, e.g. `{ "error": "retentionDays (7) must be >= the flakiness windowDays (14)" }`. Nothing is deleted. |
| `404` | Project doesn't exist. |

**Example — nightly prune via cron (dry-run first, then confirmed):**
```bash
# Dry-run: see what would be deleted, deletes nothing.
curl -sX POST -H "Authorization: Bearer $ADMIN_TOKEN" \
  "$FLACKYNESS_URL/api/v1/admin/projects/$PROJECT_ID/prune"

# Nightly prune (drop --confirm=true to go back to a dry-run).
curl -sX POST -H "Authorization: Bearer $ADMIN_TOKEN" \
  "$FLACKYNESS_URL/api/v1/admin/projects/$PROJECT_ID/prune?confirm=true"
```

### Quarantine Rules

Ordered per-project policy rules (roadmap 4b) that decide whether a test
gets **quarantined** (auto-muted) or **exempted** (never auto-muted),
replacing the single project-wide `quarantineThreshold` (see
[Update Project Flakiness Config](#update-project-flakiness-config)) with
finer-grained, selector-scoped policy. When a project has at least one
**enabled** rule, auto-quarantine reconciliation evaluates the rule list;
otherwise it falls back unchanged to the legacy single-threshold behavior.

**Rule shape:**

| Field | Type | Range | Description |
|-------|------|-------|-------------|
| `id` | uuid | — | Server-generated, read-only. |
| `name` | string \| null | max 255 chars | Optional label. |
| `enabled` | boolean | — | Disabled rules are skipped during evaluation but stay in the list (position included). Defaults to `true` on create. |
| `position` | integer | `>= 0` | Evaluation order — **lower runs first, and the first matching rule wins.** Managed by create (append) and [Reorder Rules](#reorder-rules); not a plain create/patch field beyond the initial create-time value. |
| `selectorBranch` | string \| null | max 255 chars | Glob (`*` within a path segment, `**` across segments, `?` one char) matched against the run's branch. `null` matches any branch. |
| `selectorFile` | string \| null | max 500 chars | Glob matched against the test's file path. `null` matches any file. |
| `selectorTag` | string \| null | max 255 chars | Exact tag membership (the test must carry this tag). `null` matches any tags. |
| `action` | `"quarantine"` \| `"exempt"` | — | `"quarantine"`: mute the test when its condition fires. `"exempt"`: never auto-mute the test, unconditionally — no `conditionType`/threshold fields allowed. |
| `conditionType` | `"flake_rate"` \| `"consecutive"` \| null | — | Required (non-null) for `action: "quarantine"`; must be `null` for `action: "exempt"`. |
| `flakeThreshold` | number \| null | `[0, 1]` | Required when `conditionType: "flake_rate"`. Flake-rate bar within the rule's evaluation window, skipped results left out. The test must also have the `flaky` [health verdict](#health-verdict): a test that fails on every run is broken, not unstable. |
| `minRuns` | integer \| null | `[1, 100]` | Minimum runs in-window before a `flake_rate` condition can fire. |
| `windowDays` | integer \| null | `[1, 90]` | Evaluation window for `flake_rate`. |
| `consecutiveFailures` | integer \| null | `[1, 100]` | Required when `conditionType: "consecutive"`. Consecutive-failure streak (newest-first) needed to fire. The only condition that mutes a test which fails on every run. |
| `ttlDays` | integer \| null | `[1, 365]` | TTL applied to a quarantine entered via this rule. |

A rule's selectors are `AND`ed together (all non-null selectors must match);
a `null` selector field imposes no constraint. Every rule under a project
must have a valid `action`; `conditionType`/threshold fields are validated
together — e.g. `conditionType: "flake_rate"` without `flakeThreshold` is
rejected with `400`, as is any condition field set alongside
`action: "exempt"`.

**First-match-wins + fallback:** rules are evaluated in ascending `position`
order; the first rule whose selectors match the test owns the decision and
evaluation stops there (later rules are not consulted for that test). If no
rule's selectors match a test, evaluation falls back to the project's legacy
single-threshold `quarantineThreshold` config.

#### List Rules

```http
GET /api/v1/admin/projects/:id/rules
```

Returns the project's rules ordered by `position` (evaluation order).

**Response (200):**
```json
{
  "rules": [
    {
      "id": "uuid",
      "projectId": "uuid",
      "position": 0,
      "name": "exempt release branches",
      "enabled": true,
      "selectorBranch": "release/*",
      "selectorFile": null,
      "selectorTag": null,
      "action": "exempt",
      "conditionType": null,
      "flakeThreshold": null,
      "minRuns": null,
      "windowDays": null,
      "consecutiveFailures": null,
      "ttlDays": null,
      "createdAt": "2024-12-01T00:00:00.000Z",
      "updatedAt": "2024-12-01T00:00:00.000Z"
    }
  ]
}
```

Returns `400` for a malformed project id, and `404` `{ "error": "Project not
found" }` for a well-formed but non-existent project id — matching every
sibling admin mutation route in this file.

#### Create Rule

```http
POST /api/v1/admin/projects/:id/rules
```

**Body:** any subset of the rule shape above, plus a required `action` (and
its matching condition fields for `action: "quarantine"`). Without an
explicit `position`, the rule is appended after the project's current
highest position (evaluated last / lowest priority).

```json
{ "action": "quarantine", "conditionType": "flake_rate", "flakeThreshold": 0.3, "selectorBranch": "main" }
```

**Response (201):** `{ "rule": { ... } }` — same shape as the list above.
Returns `400` on a validation failure (e.g. `action: "exempt"` with a
`conditionType` set, or `conditionType: "consecutive"` without
`consecutiveFailures`), and `404` `{ "error": "Project not found" }` for a
well-formed but non-existent project id.

#### Update Rule

```http
PATCH /api/v1/admin/projects/:id/rules/:ruleId
```

**Body:** any subset of the rule shape's writable fields (all optional).
The **merged** row (existing values overlaid with the patch) is re-validated
against the full rule schema, so a partial patch can never leave the rule in
an inconsistent state — e.g. patching `{ "action": "exempt" }` on a rule
that still carries a `flakeThreshold` from before is rejected with `400`
rather than silently landing a broken rule.

**Response (200):** `{ "rule": { ... } }`. Returns `400` on a validation
failure and `404` if `ruleId` doesn't exist under this `id`.

#### Delete Rule

```http
DELETE /api/v1/admin/projects/:id/rules/:ruleId
```

**Response (200):** `{ "success": true }`. Returns `404` if `ruleId` doesn't
exist under this `id` (including a `ruleId` that belongs to a different
project).

#### Reorder Rules

```http
POST /api/v1/admin/projects/:id/rules/reorder
```

**Body:** `order` must be exactly the project's current rule ids, in the
desired evaluation order (each id's index becomes its new `position`):
```json
{ "order": ["uuid-of-rule-now-first", "uuid-of-rule-now-second"] }
```

**Response (200):** `{ "success": true }`. Returns `400` if `order` is not
exactly the project's current rule id set (missing an id, containing an
extra/unknown id, or a duplicate) — nothing is written in that case.

### System Health

```http
GET /api/v1/admin/health
```

**Global admin only** — install-wide operator telemetry with no team-scope
story, so a `team_admin` session gets `403` here even though it passes the
general admin gate.

**Response:**
```json
{
  "status": "ok",
  "timestamp": "2024-12-11T12:00:00.000Z",
  "database": {
    "projects": 5,
    "testRuns": 150,
    "testResults": 15000,
    "flakyTests": 25
  },
  "version": "0.0.1"
}
```

### User Provisioning

```http
GET /api/v1/admin/users
POST /api/v1/admin/users
PATCH /api/v1/admin/users/:userId
POST /api/v1/admin/users/:userId/reset-password
DELETE /api/v1/admin/users/:userId
```

Mounted at `/api/v1/admin/users` — a sibling of, and matched **before**,
`/api/v1/admin/*` — same gate as every other admin endpoint, and the same
rate limiting: see [Rate Limiting](#rate-limiting) — 5 requests/minute per IP
applies only to requests with **neither** a valid `ADMIN_TOKEN` **nor** a
signed-in session. There is no self-service sign-up: an account is
provisioned only through this endpoint (plan 057).

Since plan 058, `isGlobalAdmin` **does** drive authorization. `/admin/*`
accepts a global-admin session as well as `ADMIN_TOKEN`, and this router
additionally requires global-admin standing — a `team_admin` session that
can reach other admin endpoints gets **`403`** here. `ADMIN_TOKEN` keeps its
superuser status as the break-glass credential. See
[Authorization model](#authorization-model).

#### List Users

```http
GET /api/v1/admin/users
```

**Response:**
```json
{
  "users": [
    {
      "id": "uuid",
      "email": "jane@example.com",
      "displayName": "Jane Doe",
      "isGlobalAdmin": false,
      "mustChangePassword": false,
      "createdAt": "2024-12-01T00:00:00.000Z",
      "lastLoginAt": "2024-12-11T09:00:00.000Z",
      "teams": [
        { "id": "uuid", "name": "Payments", "role": "team_admin" }
      ]
    }
  ]
}
```

#### Create User

```http
POST /api/v1/admin/users
```

Provisions an account with a **show-once** temporary password: the
plaintext appears in this response and nowhere else — it is never logged,
never re-fetchable, and only its scrypt hash is stored. The account is
flagged `mustChangePassword: true`; `POST /api/v1/auth/change-password`
clears the flag. **The flag is enforced, not advisory:** a session carrying it
is refused on every `/api/v1` endpoint except the small recovery allowlist —
see [Password change required](#password-change-required) for the exact `403
password_change_required` contract and the allowlisted method/path pairs.

**Body:**
```json
{
  "email": "jane@example.com",
  "displayName": "Jane Doe",   // optional
  "isGlobalAdmin": false        // optional, defaults to false
}
```
`email` is lower-cased (not trimmed) before the uniqueness check, so
`Jane@Example.com` and `jane@example.com` collide. It is **not** trimmed:
padded input (`"  jane@example.com  "`) fails `z.string().email()` and
`400`s before lower-casing runs.

**Response (201):**
```json
{
  "user": {
    "id": "uuid",
    "email": "jane@example.com",
    "displayName": "Jane Doe",
    "isGlobalAdmin": false,
    "mustChangePassword": true,
    "createdAt": "2024-12-11T00:00:00.000Z",
    "lastLoginAt": null
  },
  "temporaryPassword": "ve5EGagIOaIms0d1BDb96Agr",
  "warning": "Save this password securely. It will not be shown again. The user must change it on first sign-in."
}
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed body (missing/invalid `email`, or fields exceeding their length limits). |
| `409` | `{ "error": "A user with this email already exists" }` — checked case-insensitively. |

#### Update User

```http
PATCH /api/v1/admin/users/:userId
```

Update a user's `displayName` and/or `isGlobalAdmin` flag. Fields omitted
from the body are left unchanged.

**Body:**
```json
{
  "displayName": "Jane R. Doe",  // optional, null clears it
  "isGlobalAdmin": true           // optional
}
```

**Response (200):**
```json
{
  "user": {
    "id": "uuid",
    "email": "jane@example.com",
    "displayName": "Jane R. Doe",
    "isGlobalAdmin": true,
    "mustChangePassword": false,
    "createdAt": "2024-12-01T00:00:00.000Z",
    "lastLoginAt": "2024-12-11T09:00:00.000Z"
  }
}
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed `userId` or body. |
| `404` | No user with that id. |
| `409` | `{ "error": "Cannot demote the last global admin" }` — refused when this would set `isGlobalAdmin: false` on the only remaining global admin, since an install with zero global admins cannot recover through the API. |

#### Reset Password

```http
POST /api/v1/admin/users/:userId/reset-password
```

Issues a fresh **show-once** temporary password, forces a reset
(`mustChangePassword: true`), and revokes **every** live session the user
holds — an admin-initiated reset is often a response to a compromise, and a
reset that leaves an existing session alive would be cosmetic. The reset also
increments the password version, so a session from a login that was still
verifying the old password is dead too (see
[Change Password](#change-password)).

**Response (200):**
```json
{
  "temporaryPassword": "xQ2mZpv0Ftr6La8CobKzHuY1",
  "warning": "Save this password securely. It will not be shown again. All of this user's sessions have been revoked."
}
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed `userId`. |
| `404` | No user with that id, or the user was deleted during the reset. |
| `409` | The caller is signed in as the target user. The temporary password exists only in the response, and the reset revokes the caller's own session: a lost response would lock the account out. Use [Change Password](#change-password) for your own account. `ADMIN_TOKEN` callers have no session and are not refused: that is the recovery path when the last global admin is locked out. |

#### Delete User

```http
DELETE /api/v1/admin/users/:userId
```

Deletes the user; their sessions and team memberships cascade.

**Response (200):**
```json
{ "success": true }
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed `userId`. |
| `404` | No user with that id. |
| `409` | `{ "error": "Cannot delete the last global admin" }` — same last-global-admin guard as [Update User](#update-user). |

### Team & Membership

```http
GET    /api/v1/admin/teams
POST   /api/v1/admin/teams
PATCH  /api/v1/admin/teams/:teamId
DELETE /api/v1/admin/teams/:teamId
GET    /api/v1/admin/teams/:teamId/members
POST   /api/v1/admin/teams/:teamId/members
PATCH  /api/v1/admin/teams/:teamId/members/:userId
DELETE /api/v1/admin/teams/:teamId/members/:userId
```

Mounted at `/api/v1/admin/teams` — a sibling of, and matched **before**,
`/api/v1/admin/*` — the same admin gate (`ADMIN_TOKEN` or a session, see
[Admin Endpoints](#admin-endpoints)) and rate limit as every other admin
endpoint (plan 057). Team CRUD and membership CRUD here are **global-admin
only** — never delegated to a `team_admin` session, even though a
`team_admin` can enter the admin API generally (plan 058). Per-team read
scoping and role-gated project writes are live — see
[Authorization model](#authorization-model).

`role` on a membership is one of `team_admin` (manages the team's projects)
or `member` (read-only within the team). Global admin (`users.isGlobalAdmin`)
is separate and not scoped to a team.

**Assigning projects to teams** is done via `teamId` on
[Create Project](#create-project) and
[Update Project Flakiness Config](#update-project-flakiness-config) (plan 057
Task 6) — it is independent of creating/renaming teams and managing
membership, documented below.

#### List Teams

```http
GET /api/v1/admin/teams
```

**Response:**
```json
{
  "teams": [
    {
      "id": "uuid",
      "name": "Payments",
      "createdAt": "2024-12-01T00:00:00.000Z",
      "memberCount": 3,
      "projectCount": 2
    }
  ]
}
```

#### Create Team

```http
POST /api/v1/admin/teams
```

**Body:**
```json
{ "name": "Payments" }
```

**Response (201):**
```json
{
  "team": {
    "id": "uuid",
    "name": "Payments",
    "createdAt": "2024-12-11T00:00:00.000Z"
  }
}
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Empty or overlong (`> 255` chars) `name`. |
| `409` | `{ "error": "A team with this name already exists" }` |

#### Rename Team

```http
PATCH /api/v1/admin/teams/:teamId
```

**Body:**
```json
{ "name": "Payments EU" }
```

**Response (200):**
```json
{ "team": { "id": "uuid", "name": "Payments EU", "createdAt": "2024-12-01T00:00:00.000Z" } }
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed `teamId`, or an empty/overlong `name`. |
| `404` | No team with that id. |
| `409` | `{ "error": "A team with this name already exists" }` — another team already has that name. |

#### Delete Team

```http
DELETE /api/v1/admin/teams/:teamId
```

Deletes the team. Its memberships cascade (`team_members`), but its
**projects are NOT deleted** — `projects.team_id` is `ON DELETE SET NULL`
(a team is an organizational parent, not an ownership parent), so they
become unassigned (`teamId: null`) instead. `orphanedProjects` reports how
many, counted before the delete. Per-team access control (plan 058) makes an
unassigned project visible to global admins only, until someone reassigns it
to a team.

**Response (200):**
```json
{ "success": true, "orphanedProjects": 2 }
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed `teamId`. |
| `404` | No team with that id. |

#### List Members

```http
GET /api/v1/admin/teams/:teamId/members
```

**Response:**
```json
{
  "members": [
    { "userId": "uuid", "email": "jane@example.com", "displayName": "Jane Doe", "role": "team_admin" }
  ]
}
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed `teamId`. |
| `404` | No team with that id. |

#### Add Member

```http
POST /api/v1/admin/teams/:teamId/members
```

**Body:**
```json
{ "userId": "uuid", "role": "member" }
```
`role` must be `team_admin` or `member`.

**Response (201):**
```json
{ "member": { "id": "uuid", "teamId": "uuid", "userId": "uuid", "role": "member", "createdAt": "2024-12-11T00:00:00.000Z" } }
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed `teamId`, or an invalid `userId`/`role`. |
| `404` | No team with that id, or no user with that id. |
| `409` | `{ "error": "User is already a member of this team" }` |

#### Change Member Role

```http
PATCH /api/v1/admin/teams/:teamId/members/:userId
```

**Body:**
```json
{ "role": "team_admin" }
```

**Response (200):**
```json
{ "member": { "id": "uuid", "teamId": "uuid", "userId": "uuid", "role": "team_admin", "createdAt": "2024-12-11T00:00:00.000Z" } }
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed `teamId`/`userId`, or an invalid `role`. |
| `404` | No team with that id, or the user is not a member of it. |

#### Remove Member

```http
DELETE /api/v1/admin/teams/:teamId/members/:userId
```

Removes the membership only — the user account itself is untouched.

**Response (200):**
```json
{ "success": true }
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| `400` | Malformed `teamId`/`userId`. |
| `404` | No team with that id, or the user is not a member of it. |

---

## Monitoring

```http
GET /metrics
```

A Prometheus scrape endpoint on the root app (not under `/api/v1`, per
Prometheus convention). Off by default: with no `METRICS_TOKEN` set in the
environment, the route returns `404` and is otherwise invisible. Once set,
requests must present it as a Bearer token:

```bash
curl -H "Authorization: Bearer $METRICS_TOKEN" http://localhost:8080/metrics
```

An unset or wrong token returns `401`. On success the response is
`text/plain; version=0.0.4` Prometheus exposition format containing:

| Metric | Type | Labels | Meaning |
|--------|------|--------|---------|
| `flackyness_reports_ingested_total` | Counter | `project` | Reports successfully ingested (HTTP 201) |
| `flackyness_report_parse_failures_total` | Counter | — | Ingest requests that failed to parse (Playwright JSON, JUnit XML or CTRF) |
| `flackyness_flaky_tests_active` | Gauge | `project` | Currently active flaky tests, computed at scrape time |
| `flackyness_test_runs_total` | Gauge | `project` | Total ingested test runs, computed at scrape time |

Plus the standard Node.js process metrics (`process_cpu_*`, `process_resident_memory_bytes`,
`nodejs_eventloop_lag_seconds`, etc.) from `prom-client`'s default collector.

If the database is unreachable when Prometheus scrapes, the two gauges are
simply omitted from that scrape (logged server-side) rather than the
endpoint returning an error — the counters and process metrics are always
served.

**Example Prometheus scrape config:**
```yaml
scrape_configs:
  - job_name: flackyness
    bearer_token: <your METRICS_TOKEN>
    static_configs:
      - targets: ['flackyness-api:8080']
```

---

## Error Responses

Most errors carry an `error` **string**:

```json
{
  "error": "Error message description"
}
```

Some also carry a machine-readable `code` alongside it: see
[Password change required](#password-change-required) and the validation
errors below.

### Validation errors

A request that fails schema validation (body, query string) returns `400`
with `code: "validation_failed"`. `error` is a one-line summary, still a
string. `issues` lists every problem:

```json
{
  "error": "Invalid request body: email: Invalid email address (and 1 more)",
  "code": "validation_failed",
  "issues": [
    { "path": "email", "message": "Invalid email address", "code": "invalid_format" },
    { "path": "password", "message": "Too small: expected string to have >=1 characters", "code": "too_small" }
  ]
}
```

| Field | Meaning |
|-------|---------|
| `issues[].path` | Dotted path to the field (`teams.0.role`). `""` means the whole input. |
| `issues[].message` | Human-readable reason. Do not parse it: the wording can change. |
| `issues[].code` | Zod issue code (`invalid_type`, `too_small`, `invalid_format`, …). |

The rejected value is never echoed back.

> **Changed (backlog #25).** Before this, a validation `400` returned the
> validator library's default body: `{"success": false, "error": {"name":
> "ZodError", "message": "<JSON string>"}}`, where `error` was an object. A
> client that parsed that shape must read `issues` instead. A client that
> read `body.error` only when it is a string now gets the summary.

A body that is not valid JSON is rejected before schema validation, with
`400` and the plain `{ "error": "<string>" }` shape.

### Common Status Codes

| Code | Description |
|------|-------------|
| `200` | Success |
| `201` | Created |
| `400` | Bad Request - Invalid input |
| `401` | Unauthorized - Missing or invalid token |
| `403` | Forbidden - identified, but not permitted (see `code` where present) |
| `404` | Not Found - Resource doesn't exist |
| `409` | Conflict - Resource already exists |
| `429` | Too Many Requests - Rate limit exceeded |
| `500` | Internal Server Error |

### Password change required

A session belonging to a user whose password was admin-provisioned or
admin-reset, and not yet rotated, is refused on every `/api/v1` endpoint —
including `GET /api/v1` itself — except the recovery pairs listed below. On
all but one router (see *Two places the response is not this exact 403*) the
refusal is:

```
403 { "error": "Password change required", "code": "password_change_required" }
```

Key off `code`, never the message text. What remains available is a list of
exact **method + path** pairs — enough to complete the change and to leave the
session, and nothing else:

| Method | Path |
|---|---|
| `POST` | `/api/v1/auth/login` |
| `POST` | `/api/v1/auth/change-password` |
| `GET` | `/api/v1/auth/me` |
| `HEAD` | `/api/v1/auth/me` |
| `POST` | `/api/v1/auth/logout` |

The exemption is keyed to the **pair**, not the path: any other method on one
of these paths is refused like any other endpoint. `OPTIONS` never reaches
this check — CORS preflight is answered globally, before the gate.

Completing the change requires a **genuinely new** password: submitting the
current (temporary) one as `newPassword` is refused with `400 password_reused`
and leaves the caller inside the boundary. See *Change Password* above.

This applies to **session** callers only. `ADMIN_TOKEN`, `READ_TOKEN` and
project tokens never carry the flag and are unaffected. A request presenting
both a mid-reset session cookie *and* a bearer token is refused: session
resolution short-circuits before the `Authorization` header is even
inspected, so the request is classified as the mid-reset user regardless of
what token rides along with it.

#### Two places the response is not this exact 403

Neither is a way past the boundary — both still refuse — but a client keying
strictly off `code` should know they exist.

**`POST /api/v1/reports` answers `401`, not `403`.** That router applies
`projectAuth()` before its rate limiter and before this check, so a mid-reset
session with no project token gets:

```
401 { "error": "Authorization header required" }
```

Ingest is not reachable with a session in any case — it requires a valid
project token, which never carries the flag — so a mid-reset caller can never
ingest. The contract *shape* differs on that one router; the authorization
outcome does not.

**A trailing slash turns a `404` into this `403`.** `/api/v1/auth/me/` is not
a route (the canonical path has no trailing slash), so it normally answers
`404`. For a mid-reset caller the check runs before the router's 404 and
answers `403 password_change_required` instead. Every canonical path behaves
exactly as documented; only the non-existent trailing-slash spelling differs,
and it differs in the safe direction.

---

## Rate Limiting

| Endpoint | Limit |
|----------|-------|
| `POST /api/v1/reports`, `POST /api/v1/audits` (before authentication) | 300 **unauthenticated** requests/minute per IP, **shared** between the two |
| `POST /api/v1/reports`, `POST /api/v1/audits` (after authentication) | 60 requests/minute per token, **shared** between the two |
| Admin endpoints (missing/invalid `ADMIN_TOKEN`, and no admin session) | 5 requests/minute per IP |
| Admin endpoints (session of a plain member: not a global admin, `team_admin` in no team) | 5 requests/minute per IP |
| Admin endpoints (valid `ADMIN_TOKEN`, **or** a global-admin or `team_admin` session) | not limited by the admin brute-force limiter |
| Admin endpoints (session pending a forced password change) | 5 requests/minute per IP — **not** exempt, even with a valid `ADMIN_TOKEN` alongside |
| `POST /api/v1/auth/login`, `POST /api/v1/auth/change-password` | 10 requests/minute per IP |
| All other endpoints (including `GET /api/v1`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout`) | 100 requests/minute per IP |

The admin limiter slows brute-force guessing. A request bearing a valid
`ADMIN_TOKEN`, or one carrying the session of a global admin or of a
`team_admin` in at least one team, is exempt. A server-mediated admin console
(whose calls all originate from one IP) is therefore not throttled for
legitimate use.

The session of a plain member is throttled. It can only get a `403` from the
admin endpoints, and an exemption would let it repeat that refusal without
limit (backlog #22a).

The one session that is **not** exempt is one pending a forced password change:
every such request is going to be refused with `403 password_change_required`
anyway, so exempting it would leave an unthrottled path that still costs a
session lookup per request. That holds even when a valid `ADMIN_TOKEN`
accompanies the cookie — the session outranks the bearer for the refusal, so it
outranks it for the exemption too.

The ingest routes have two limiters. The per-IP one runs before the project
token is checked, so a flood of bad tokens is throttled before it costs a
database lookup per request. Every request counts against it except one that
authenticated: accepted uploads are refunded, so bad-token traffic cannot
spend their budget, and a token lookup that errors out (5xx) still counts. It is five times the per-token limit, so
several projects that upload from one CI runner address do not throttle
each other.

When rate limited, you'll receive:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 60
```

---

## Example: Upload Report with curl

```bash
# Run Playwright tests with JSON reporter
npx playwright test --reporter=json --output-file=results.json

# Upload results
curl -X POST "https://flackyness.example.com/api/v1/reports" \
  --url-query "branch=main" \
  --url-query "commit=$(git rev-parse HEAD)" \
  --url-query "pipeline=$CI_PIPELINE_ID" \
  -H "Authorization: Bearer $FLACKYNESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d @results.json
```

## Example: Upload a JUnit XML Report with curl

```bash
# e.g. jest --reporters=jest-junit --testResultsProcessor=jest-junit,
# or pytest --junitxml=report.xml

curl -X POST "https://flackyness.example.com/api/v1/reports" \
  --url-query "branch=main" \
  --url-query "commit=$(git rev-parse HEAD)" \
  --url-query "pipeline=$CI_PIPELINE_ID" \
  -H "Authorization: Bearer $FLACKYNESS_TOKEN" \
  -H "Content-Type: application/xml" \
  --data-binary @report.xml
```

Note `--data-binary` (not `-d`), which sends the file byte-for-byte —
curl's `-d` strips newlines, which is harmless for JSON but can corrupt XML.

## Example: Create Project (Admin)

```bash
curl -X POST "http://localhost:8080/api/v1/admin/projects" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "my-new-project"}'
```
