# Flackyness — agent guide

Self-hosted flaky-test tracker: ingests Playwright JSON reports from CI
(Hono + Drizzle + Postgres API), computes flake rates, shows them in a
SvelteKit dashboard. Deep context: `.agent/CONTEXT.md`. API contract:
`docs/API.md`. Plans/backlog: `plans/README.md`.

## Commands

| Task | Command |
|------|---------|
| Install | `corepack enable && pnpm install` |
| Dev (API :8080 + dashboard :5173) | `docker compose up -d postgres && pnpm db:migrate && pnpm dev` |
| Lint (oxlint, NOT eslint) | `pnpm lint` |
| Typecheck API | `pnpm --filter api exec tsc --noEmit` |
| Typecheck dashboard | `pnpm --filter dashboard check` |
| Tests | `pnpm test` (API route suites need `DATABASE_URL` + `ADMIN_TOKEN`, else they self-skip; dashboard suite always runs) |
| E2E (Playwright, real Postgres + built dashboard) | `pnpm --filter dashboard test:e2e` — see `apps/dashboard/e2e/` |
| Build | `pnpm build` |
| Auditor (a11y/SEO/perf runner, plan 060) | `pnpm --filter auditor test` (browser suite needs Chromium: `AUDIT_CHROMIUM_PATH=…` or `pnpm --filter auditor exec playwright install chromium`) · `pnpm --filter auditor fixture:api` regenerates the API's real-output fixture |

## Sharp edges

- **pnpm 11 hardening**: `minimumReleaseAge: 1440` — a version published
  <24h ago won't install; pin one release back. Dependency build scripts are
  blocked unless allowlisted in `pnpm-workspace.yaml` `allowBuilds`.
- **`pnpm db:migrate` needs a root `.env` to exist** (it runs
  `tsx --env-file=../../.env`, which hard-fails on a missing file) —
  `touch .env` on a fresh clone; the actual values can come from the
  environment. `docker compose` also refuses to even parse its config
  unless `DB_PASSWORD` and `ADMIN_TOKEN` have values (from `.env` or the
  shell).
- **The dashboard is on SvelteKit 3: no `svelte.config.js`, no `$lib`, no
  `$env/dynamic/*`.** The kit configuration (adapter, CSP) lives in the
  `sveltekit({...})` call in `apps/dashboard/vite.config.ts`. Imports use
  `#lib/<file>.js` (Node subpath imports declared in the dashboard's
  `package.json` `imports`, with the file extension). Runtime variables are
  declared once in `src/env.ts` (`defineEnvVars`) and read through
  `$app/env/public` and `$app/env/private`; a missing one is `''`. The node
  test suite aliases both modules to `src/tests/env-stub.ts` and
  `src/tests/env-private-stub.ts`, whose `let` exports are live bindings:
  change them with `setPrivateEnv({...})` and clear them with
  `resetPrivateEnv()` in `afterEach`. A new variable needs an entry in
  `src/env.ts` AND in the matching stub.
- **Links and forms on a page whose address holds its state** (filters,
  `?rule=`, `?team=`, `?new`): `data-sveltekit-noscroll` and
  `data-sveltekit-keepfocus` do nothing in SvelteKit 3, write
  `data-sveltekit-reset="false"`. After a form action, `update()` goes to the
  address of the action and drops the query: use `#lib/in-place.ts` (or
  `update({ navigate: false })`), or keep the query with `formActionHref`.
- **TypeScript is split across the workspace**: `apps/api` is on **TS 7**;
  `apps/dashboard` is pinned to **TS 6** because `svelte-check` 4.x crashes
  under TS 7 (it reads `ts.default.sys`, which the native rewrite removed).
  Root cause (verified 2026-07-15): TS 7.0 ships no stable *programmatic*
  API, which Svelte's template type-checking needs — so `svelte-check`
  can't run against `tsgo` at all (not just this crash), and Svelte/Vue/
  Astro/MDX are all blocked the same way. Unblocks at **TS 7.1
  (~Oct 2026, upstream estimate)** — stay on TS 6 until then.
  `.github/dependabot.yml` has one npm entry (root `"/"`) and ignores TS
  majors for the whole workspace: TS majors are adopted by hand. Bump the
  dashboard only once BOTH TS 7.1 has shipped AND a `svelte-check` release
  supports it (latest is still 4.7.2). Track `sveltejs/language-tools#2733`.
- **Dashboard rendered-DOM tests run in Vitest browser mode; the default
  `test` suite stays node-only.** Pure view-logic is extracted to
  `apps/dashboard/src/lib/` (`format.ts`, `status.ts`, `error-page.ts`,
  `href.ts`) and unit-tested in the node env (plain `*.test.ts`, run by
  `pnpm --filter dashboard test`); the `.svelte` components import those
  helpers rather than inlining them. Rendered-DOM tests now run too — but
  via **Vitest browser mode** (isolated
  `apps/dashboard/vitest.browser.config.ts`, `vitest-browser-svelte`,
  headless Chromium), NOT jsdom: `@sveltejs/vite-plugin-svelte@7.2.0` still
  does not apply its `.svelte` transform under **Vitest 4.1.10 + Vite 8.1.4**
  (the jsdom two-project path never compiles the component — `pnpm build`,
  dev, and the Playwright E2E suite all compile `.svelte` fine, the gap is
  Vitest-specific), so browser mode reuses the working dev-server transform
  instead. Run them with `pnpm --filter dashboard test:browser` (files are
  `src/**/*.svelte.test.ts`); they run in the **advisory `component-tests`
  CI job**, while the default `pnpm --filter dashboard test` stays node-only
  / browser-free (`vitest.config.ts` excludes `*.svelte.test.ts`). Route
  render-test files must NOT carry the `+` prefix
  (`page.svelte.test.ts`/`layout.svelte.test.ts`/`error.svelte.test.ts`) —
  SvelteKit's route scanner rejects `+`-prefixed non-reserved files; the
  component imports keep the `+`. See plans 045 (extraction) and 046 (render
  tests). **Browser-mode tests apply real Tailwind CSS**:
  `vitest.browser.config.ts` registers `tailwindcss()` before `sveltekit()`,
  the same order as `vite.config.ts`. Before 2026-11-03 it
  registered `sveltekit()` only, so `class="flex"` computed `display: block`
  and no computed-style assertion could be trusted. A layout test can now
  assert `getComputedStyle` and `getBoundingClientRect` (see the sidebar test
  in `src/routes/layout.svelte.test.ts`). Keep the two plugin lists in step:
  a plugin added to `vite.config.ts` only is invisible to these tests.
- **Tailwind v4 is CSS-first**: config lives in `apps/dashboard/src/app.css`
  (`@import 'tailwindcss'`); do not create a `tailwind.config.js`.
- **Dashboard colours are roles, never palette classes.** `app.css` defines
  them once for light and dark (`bg-surface`, `text-fg-muted`,
  `text-danger-text`…). A raw `bg-white` or `text-gray-600` breaks dark mode.
  Icons are in `src/lib/icons.ts`, drawn by `Icon.svelte`.
- **Playwright report shape**: real reporter output nests attempts under
  `suites[].specs[].tests[].results[]` — see `apps/api/src/parsers/`.
- **Test names are built twice**: by the parsers, and by
  `.github/action-scripts/partition.jq` for the PR comment, which looks failures
  up by name in the quarantine list. Change both. For CTRF,
  `fixtures/ctrf-failures.json` pins the names for the two test suites.
  `fixtures/ctrf/` holds untouched output of real reporters (except
  `edge-cases`): they stray from the CTRF schema, so check a change against them.
- **`POST /api/v1/reports` returns `201` before flakiness is recomputed.**
  `services/post-ingest.ts` runs `updateFlakyTests()` un-awaited, by design, so
  ingest never blocks on recomputation — and `updateFlakyTests` sweeps
  *every* existing `flaky_tests` row for the project (not just names in the
  latest report), so it can resolve an `active` row that has no backing
  `test_results` yet. Any consumer — test, dashboard, or E2E suite — that
  reads `flaky_tests` immediately after an ingest is racing it. This has
  already caused a flaky test in this repo's own suite (plan 027; see its
  `waitFor`-based fix in `apps/api/src/routes/admin.test.ts`). Poll for the
  reconcile to land; never `sleep`.
- **Auto-quarantine lives entirely inside the `ignored` state and is opt-in
  (plan 051).** `reconcileQuarantine()` (`services/quarantine.ts`) runs
  post-ingest **after** `updateFlakyTests`, in the same turn of
  `services/post-ingest.ts` — so the reconcile-race caveat above covers it too;
  under `?wait=true` both are awaited, bounded by one `withTimeout`. It runs **Promote** only when a project sets
  `auto_quarantine_enabled` (default **false** ⇒ zero behavior change), but
  **Release** (expired auto-mutes → `active`) runs *unconditionally* so
  nothing stays stuck skipped. Provenance is `flaky_tests.mute_source`:
  `'auto'` = machine-quarantined, carries `quarantine_expires_at`,
  auto-released at TTL under a clean-slate rule (re-quarantine needs
  `quarantine_min_runs` runs recorded *after* `quarantine_released_at`);
  `'manual'` / `NULL` = human mute, **indefinite and immune to
  auto-release**. `buildGrepInvert()` still derives from `ignored` (muted)
  rows only — auto-quarantine adds a machine *writer* of `ignored`, it does
  NOT add `active`/`flaky` to `grepInvert`, so that
  invariant holds. Threshold comparison is done in JS (fetch active rows,
  compare `Number(flakeRate)`) to dodge Postgres `numeric >= text`.
- **The dashboard authenticates users, not a shared password (plan 059).**
  `DASHBOARD_PASSWORD` is **gone**; `hooks.server.ts` validates the `fk_session`
  cookie against `GET /auth/me` and redirects anonymous traffic to `/login`.
  The dashboard **no longer holds `ADMIN_TOKEN`** — `$lib/server/adminApi.ts`
  forwards the signed-in user's session, and the API authorizes per user
  (plan 058). `ADMIN_TOKEN` remains a valid API credential for operators and
  scripts. On upgrade an operator MUST create their first global admin via
  `POST /api/v1/admin/users` with `ADMIN_TOKEN` before they can sign in — see
  `docs/GETTING_STARTED.md`.
- **Start the built dashboard with `node runtime/server.js`, never `node
  build`: only the first one reads `ORIGIN`.** SvelteKit's CSRF check
  compares the browser's `Origin` header against the server's idea of its
  own origin. Without a configured origin, adapter-node assumes `https`, so
  every same-origin POST served over plain `http` (the E2E build,
  `docker-compose.yml`'s default) fails with 403 *"Cross-site POST form
  submissions are forbidden"* — found by plan 053's E2E spec, the first to
  exercise a POST. adapter-node 6 removed its `ORIGIN` variable in favour of
  `paths.origin`, which is fixed at BUILD time and would bake one URL into
  the published image. `apps/dashboard/runtime/server.js` restores `ORIGIN`
  at runtime: it starts adapter-node's own `build/index.js` and, before
  adapter-node handles a request, overwrites two internal headers
  (`x-flackyness-origin-proto`/`-host`) that it points `PROTOCOL_HEADER` and
  `HOST_HEADER` at (`runtime/origin.js`). It refuses to start when `ORIGIN`
  is invalid or combined with `PROTOCOL_HEADER`, `HOST_HEADER` or
  `PORT_HEADER`. The Dockerfile `CMD`, the `start` script and
  `playwright.config.ts`'s `webServer` all use it. Measured on the built
  app: with `node build`, a same-origin POST over `http` gets 403 even with
  `ORIGIN` set. Set `ORIGIN` to the externally visible URL, not the
  container's own port, when behind a reverse proxy.
- **Quarantine promotion is rule-driven once a project has ≥1 enabled
  `quarantine_rules` row (plan 054).** `reconcileQuarantine()` prefers
  `promoteWithRules` over the plan-051 `promoteLegacy` path whenever
  `quarantine_rules` has enabled rows for the project (ordered by
  `position`, first-match-wins on selectors; an `exempt` action stops
  promotion outright); a test that matches no rule falls back to the
  project's legacy `quarantineThreshold` decision, so the two paths never
  diverge. A `consecutive` rule can quarantine a test that is **not yet**
  globally flaky (no `active` `flaky_tests` row) — the promote path
  therefore **upserts** the `flaky_tests` `ignored` row rather than
  updating one in place, widening the candidate set beyond active rows.
  Manual/`NULL` `mute_source` mutes stay immune either way — never
  converted to `auto`, never auto-released. A rule-driven promotion still
  writes `mute_source='auto'` plus a `quarantine_events` row, now carrying
  `rule_id` for provenance. `buildGrepInvert()` and base flakiness
  measurement are untouched — rules only gate the *promote* phase. CRUD +
  reorder for rules is live on the API (`/api/v1/admin/projects/:id/rules`,
  `routes/admin.ts`); a dashboard console UI to manage them is a deferred
  fast-follow (see `plans/README.md`).
- **Every read route needs BOTH `readAuth()` and `resolveAccess()`, sharing one
  resolver (plan 058).** `readAuth` decides *whether* the caller may read
  (`READ_TOKEN` posture, plan 041; a validated session also passes it, backlog
  #41, so `resolveAccess` is the only gate that scopes a signed-in user);
  `resolveAccess` decides *which projects*
  (team membership) and 404s — never 403s — on a cross-team read. Both are
  enforced by `routes-auth-coverage.test.ts`, which carries a hard-coded route
  count you must bump deliberately. **Anonymous callers stay unscoped**: teams
  scope identified callers only, so an install that left `READ_TOKEN` unset
  behaves exactly as it did before teams existed. Two routes
  (`GET/PATCH /tests/flaky/:id`) resolve their project from a row rather than
  the request, so they mount `resolveAccess()` without a resolver and check via
  `assertProjectReadable()` in the handler — the static guard cannot see those,
  `access-scope.test.ts` covers them.
- **A Drizzle column interpolated into a raw `sql` correlated subquery binds
  to the wrong table.** On a single-table select with no joins, Drizzle
  treats an interpolated column's table qualifier as redundant and drops it
  — `${projects.id}` inside a `sql` template renders as bare `"id"`. Fine at
  the top level (only one table in scope), but inside a nested `select ...
  from other_table where ...` subquery that bare `"id"` binds to
  `other_table.id`, not the outer row — e.g. `test_runs.project_id =
  ${projects.id}` silently became `test_runs.project_id = test_runs.id`
  (`GET /api/v1/admin/projects`'s stats, essentially never true, pinned at 0
  since these fields shipped — caught because `typeof x === 'number'` can't
  fail on `0`; fixed by asserting seeded values). Write the outer column as
  raw SQL text instead (`where test_runs.project_id = projects.id`, no
  `${}`) — Postgres case-folds the unquoted identifier to lowercase, which
  matches Drizzle's quoted lowercase table name. Always verify with
  `.toSQL().sql` on both sides; don't assume.
- **`mustChangePassword` is enforced in TWO places, and the gate's mount
  position is load-bearing.** `passwordChangeGate()`
  (`middleware/password-change.ts`) is mounted `use('*')` inside **each** of
  the eight `/api/v1` routers, immediately **after** that router's rate
  limiter — never as a global `app.use()`. A denial returns without calling
  `next()`, so a global mount would run ahead of every per-router limiter and
  starve it: a mid-reset session could then hammer any non-allowlisted path
  unthrottled, each request still paying the session DB lookup that already
  runs globally in `sessionAuth` (`middleware/session.ts:45,49`). The one
  `/api/v1` endpoint that belongs to no router — `GET /api/v1`, the version
  stub in `index.ts` — takes the gate as **route-level** middleware
  (`app.get('/api/v1', passwordChangeGate(), handler)`), never
  `app.use('/api/v1', ...)`, which would match the whole subtree from the root
  app and starve all eight limiters. Guarded by
  `password-change-coverage.test.ts`: named mounts in the right order, the
  auth-route decision list, and — the assertion that actually catches a NEW
  ungated router — a completeness check that derives the `/api/v1` surface
  from `app.routes` and demands every route be covered by some mount
  registered BEFORE it (Hono dispatches by order, backlog #28). The
  named-inventory assertions cannot do that job: a router with no gate
  contributes nothing to the set they compare, so both sides stay equal and
  they pass. `routes-auth-coverage.test.ts` cannot either — it filters on
  `method === 'GET'`, so a write-only router is invisible to it. A 429
  regression test covers the mount-order hazard. The gate must `return c.json(...)`, **not**
  throw `HTTPException` — the global error handler (`index.ts:44-51`) renders
  exceptions as `c.json({ error: err.message }, err.status)`, which drops the
  `code` field entirely. Layer 1 (short-circuits in `services/auth/access.ts`'s
  four predicates — `canReadProject`, `canWriteProject`, `canAdministerTeams`,
  `canEnterAdminApi`) is the backstop for a router that forgets to mount the
  gate, but it is **not** a second copy of the gate's contract: each predicate
  just returns `false`, so the caller falls through to whatever that route
  already does on a normal denial. That is **three** outcomes, not two —
  `404` existence-hiding for the two project-scoped predicates on a
  single-project route; a *different*, code-less `403` (e.g. `'Global admin
  required'`) for the two team/admin-scoped ones; and **`200` with an empty
  list** on the two LIST routes (`GET /api/v1/projects`,
  `GET /api/v1/admin/projects`), which filter rather than refuse. Only the
  gate guarantees the uniform `403 password_change_required` contract, which
  is why it — not the predicates — owns it. The list routes reach layer 1
  through a **fifth** predicate, `scopesProjectList`, whose polarity is
  inverted from the other four: it returns "should this list be filtered", so
  `true` is the safe answer and `false` skips `canReadProject` entirely.
  It therefore checks `requiresPasswordChange` **first**, ahead of its
  `isGlobalAdmin` shortcut — without that, a mid-reset *global admin* took the
  unfiltered branch and layer 1 never ran at all for the highest-privilege
  caller on the instance.
- **The E2E suite needs `TRUSTED_PROXY_IPS` set on the API process, or every
  Playwright worker shares one rate-limit bucket again (plan 059 Task 8 fix
  round 1).** `hooks.server.ts` calls `GET /api/v1/auth/me` on every
  server-rendered page view, and the dashboard's `webServer.env` in
  `playwright.config.ts` sets `ADDRESS_HEADER=x-forwarded-for` plus
  `apps/dashboard/e2e/fixtures.ts` gives every worker its own
  `X-Forwarded-For` value — but the API only *trusts* that header from a
  socket address listed in `TRUSTED_PROXY_IPS`. Without it, `getClientIp`
  falls back to the (identical, loopback) socket address for every worker,
  and the whole suite's traffic goes back to sharing one `apiRateLimit`
  bucket (100/fixed-60s-window), intermittently 429ing `GET /auth/me` and
  spuriously signing out whichever request lost the race — reproduced and
  root-caused during this fix round (see the Task 8 report). CI sets it in
  `.github/workflows/ci.yml`'s `e2e` job env; running the suite locally
  needs it set wherever the API process is started (`TRUSTED_PROXY_IPS=127.0.0.1`
  when both processes are on localhost, which is the normal case — see
  `docs/GETTING_STARTED.md`'s explanation of the same variable for real
  deployments). **A missing `ADDRESS_HEADER`-supplied header 500s**: verified
  directly against a built dashboard that a request with no
  `x-forwarded-for` fails once `ADDRESS_HEADER` is set, so this is not a
  silent degrade for the dashboard's OWN requests — only for the API's trust
  decision, which fails silently back to one shared bucket. Every browser
  context this suite creates (every Playwright worker, and
  `global-setup.ts`'s own seeding login) must send the header for this
  reason — both already do.
  **`ADDRESS_HEADER` is a test-harness setting here — do NOT carry it into a
  deployment.** It makes adapter-node trust `X-Forwarded-For` from ANY
  socket, so on a directly reachable dashboard every client picks its own
  `authRateLimit` bucket. Production uses `DASHBOARD_TRUSTED_PROXY_IPS`
  instead (backlog #31, `runtime/client-address.js`). It is deliberately NOT
  the API's `TRUSTED_PROXY_IPS`: the E2E job sets that one for the API, the
  Playwright dashboard inherits it alongside `ADDRESS_HEADER`, and a shared
  name made the dashboard refuse to start (caught by CI on PR #204): `runtime/server.js` points
  `ADDRESS_HEADER` at an internal header it OVERWRITES on every request,
  with `X-Forwarded-For` honoured only from a trusted socket, and refuses to
  start if `ADDRESS_HEADER` or `XFF_DEPTH` is also set. Both the dashboard and
  the API (`getClientIp`, backlog #39) take the rightmost
  `X-Forwarded-For` hop that is not a trusted proxy: proxies append, so the
  left side is client-written.

- **GitGuardian flags the password test fixtures, and `.gitguardian.yaml`
  will NOT silence it.** PR #135 tripped 8 "Generic Password" findings, all
  false positives: mock return values (`temporaryPassword: 'tmp_pw_1'`,
  `'tmp_secret_1'`, `'tmp_reset'`, …) and form fixtures
  (`currentPassword: 'current-secret-1'`, `newPassword: 'new-secret-123'`) in
  `admin/users/page.server.test.ts`, `admin/users/page.svelte.test.ts`,
  `change-password/page.server.test.ts` and `lib/password-form.test.ts`.
  Verified: every one of those literals appears **only** in `*.test.ts`, none
  authenticates against anything, and nothing needs rotating. The detector
  keys on the *shape* — a password-ish key beside a string literal — not on
  entropy, so renaming the values does not reliably help either.
  The trap is the remediation: this repo has **no** repo-side GitGuardian
  integration (no `ggshield`, no config, no CI job — the check comes from the
  GitGuardian **GitHub App**), and per
  [ggshield's own docs](https://docs.gitguardian.com/ggshield-docs/reference/secret/ignore)
  *"ggshield does not share its ignored secrets with the dashboard"* — the sync
  is **one-way, dashboard → ggshield**. So adding `.gitguardian.yaml` with
  `ignored-matches` is **dead config** against the App: the PR check keeps
  firing and you have shipped a guard that guards nothing. Dismiss these in the
  GitGuardian dashboard instead, as **Ignore** with reason **false positive**
  (an ignored incident does not reopen on new occurrences, which is what
  actually stops the recurring PR noise) — and because the sync runs that
  direction, doing it there also covers `ggshield` if it is ever added.

- **An upload has two kinds of credentials**: a project token, or the identity
  token of a GitHub Actions job (`services/auth/github-oidc.ts`, resolved in
  `projectAuth()` and `readAuth()`). The second creates the project on its first
  upload. `projects.github_source` is the link, keyed on the numeric repository
  id: never match on a repository or project name, which anyone can take.
- **Merging a version change publishes it** (`docker-publish.yml`): images, then
  the GitHub release. Don't bump `version` in an unrelated pull request.
- **Audits are not tests (plan 060).** `audit_runs`/`audit_results` are a
  separate ingest path (`POST /api/v1/audits`) and must never feed
  `updateFlakyTests`, quarantine, or `test_runs`. Regressions are computed by
  the pure `compareAuditResults` (`services/audits.ts`), and "previous run"
  is defined once in `services/audit-store.ts` (same project **and branch**).
  Ingest and read both go through those two modules. Don't re-derive either
  in a route.
- **The flake rate detects, the health verdict decides who gets muted.**
  `computeFlakiness` calls an always-failing test 100% flaky (pinned by a test),
  and `flaky_tests` and notifications follow it. Auto-quarantine also asks
  `judgeTest` (`services/verdict.ts`) for a `flaky` verdict, so that it never
  hides a broken test. Only a `consecutive` rule mutes a failing test, because it
  asks for exactly that. "Broken" is judged on `projects.default_branch` (NULL =
  `main`).
- **`grepInvert` must match the line Playwright builds, not the test name**
  (`services/grep-invert.ts`). Its test runs the real Playwright on
  `fixtures/playwright-grep`: a test on the shape of the regex proves nothing.
- **"Missing" compares runs of the same suite, never the latest run.** One
  project sends several suites at different paces (Consonus: browser tests on
  each push, 20,000 Vitest tests once a night), and a run does not say which
  suite it is. `services/changes.ts` recognises it by the tests two runs share.
  Like the verdict, it feeds neither quarantine nor notifications.
- **Never load every result of a window in memory**: about 350,000 rows for
  Consonus, and several uploads or page views overlap. Read them one test at a
  time with `streamHistories` (`services/window.ts`) and keep a summary of each
  (`HealthTally`, `TestListing`, `ChangeTracker`), or let Postgres count.
- **One reconcile at a time per project** (`services/post-ingest.ts`). Uploads
  that arrive meanwhile share the next turn, so the work after an upload can run
  once for several of them. Put new post-upload work there, not in the route.
- **Code that runs inside an audited page must be a plain-JS string**
  (`apps/auditor/src/in-page.ts`), never a TS function passed to
  `page.evaluate`/`addInitScript`: tsx/esbuild's `keepNames` injects a
  `__name(...)` helper that doesn't exist in the page, and the call dies with
  `ReferenceError: __name is not defined`. Measured on the auditor's first run.
  It lost every SEO check and LCP/CLS/TBT silently (the runner degrades to
  `null` + an `info` issue by design, so nothing crashes to tell you).

## Conventions

- Structured logger (`apps/api/src/middleware/logger.ts`), never `console.log`.
- zod-validate every input; Drizzle query builder only (no raw SQL with input).
- New endpoints: apply rate limiting, update `docs/API.md`, add a route test.
  New **read** endpoints must also mount `readAuth()` — see plan 041. Guarded
  by `apps/api/src/routes-auth-coverage.test.ts`, which fails CI if a `GET`
  under `/api/v1` has no `readAuth` mounted, and which carries a hard-coded
  route count you must bump deliberately.
- New `projects` child tables need `onDelete: 'cascade'` (project deletion
  relies on FK cascades).
- Any new mute/unmute path must set `flaky_tests.mute_source` and append a
  `quarantine_events` row — the audit trail (auto **and** manual transitions)
  must stay complete (plan 051). Decimal columns (`flake_rate`, `threshold`)
  store strings: write via `.toFixed(4)`, compare via `Number(...)`.
- Dashboard charts are plain HTML and CSS (`DailyChart.svelte`,
  `RecentResults.svelte`), without a chart library. Each bar has a text
  equivalent for screen readers.
- **Time-series buckets: no data is `null`, never `0`.** "It didn't run" and
  "it ran and nothing flaked" are different facts — see
  `GET /api/v1/tests/:testName/trend` in `routes/tests.ts`.
- **Mutation testing is automated (Stryker), not just a one-off proof.** A
  nightly `Mutation` GitHub Actions workflow runs Stryker per-package
  (`apps/api` broad; `apps/dashboard` scoped to `$lib`) and gates on
  `scripts/mutation-gate.mjs`, which enforces **per-file floors** over the
  hardened set: `logger.ts`, `rate-limit.ts`, `projects.ts`,
  `$lib/{format,status,error-page,href}.ts`. Floors are baseline-calibrated
  and only bumped deliberately. Run it locally with
  `pnpm --filter <pkg> test:mutation` (API needs a disposable Postgres via
  `docker run` **and `ADMIN_TOKEN` exported** — `routes/projects.test.ts`
  gates on `hasDatabase && hasAdminToken`, so without the token that suite
  self-skips, its ~245 mutants report `NoCoverage`, and `projects.ts` scores
  ~4% against its floor of 61: a fake regression that is really an unrun
  suite. The dashboard's `$lib` run needs neither.) `pool: 'threads'`
  lives ONLY in `vitest.stryker.config.ts` — never touch the default
  `forks` config used elsewhere. Browser-mode `.svelte` components are NOT
  mutation-tested (Stryker has no browser-mode support) — the A3b render
  tests remain their guard.
- **Property-based tests (`*.property.test.ts`, fast-check) use a new random
  seed on every run.** A failure is a real counterexample, never a flake: replay
  it with the printed `seed` and `path`, fix the code or the property, and keep
  the counterexample as an example test. `fc.assert` is async since fast-check 5,
  so always `return` it: otherwise a failing property only shows as an unhandled
  rejection. They are excluded from Stryker, whose scores must be reproducible.
- New notification event kinds go through neutral events
  (`services/notifications/events.ts`) + a per-channel formatter, never a new
  bespoke sender. The **`generic` formatter is a frozen backward-compat
  contract** (asserted byte-for-byte); channel is chosen by
  `resolveWebhookKind` (explicit `webhook_kind` overrides host sniff).
  Deep-links come from `DASHBOARD_BASE_URL`, read only at the route edge.
- Commits: single-line conventional-commit subject. NO `Co-Authored-By`
  trailers. `main` is branch-protected — work on branches, PRs need green CI.
