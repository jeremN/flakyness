# Changelog

## 0.5.0 (2027-01-02)

Reports from Cypress, Jest, Go, .NET and other tools, in the CTRF format. No
database migration. Update the API before the dashboard.

- `POST /api/v1/reports` also reads CTRF, the JSON format with reporters for Cypress,
  Jest, Vitest, Mocha, Go and .NET. Tests that passed on a retry count as flaky. The
  GitHub Action comments on pull requests from these reports too. See `docs/API.md`,
  "CTRF support".
- The overview page of a project that receives audits and no test report shows its
  latest audit instead of waiting for a first report.

## 0.4.0 (2027-01-02)

The quality audits are now in the dashboard. One database migration (a new
column, filled by new uploads only). Update the API before the dashboard.

- GitHub Actions can upload without a project token, and the first upload of a
  repository creates its project. Off until the API has `GITHUB_OIDC_OWNER_IDS` and
  `GITHUB_OIDC_AUDIENCE`. Existing tokens keep working. See `docs/API.md`, "GitHub
  Actions without a token".
- `POST /api/v1/reports` and `POST /api/v1/audits` also return `projectId`.
- New Audits page: the accessibility, SEO and performance scores of a branch over
  time, and the page of each audit with what got worse, every issue and the
  scores of each page. The overview page shows the latest audit of the default branch.
- `GET /api/v1/projects/:id/audits` also returns `branches` and `defaultBranch`.
  `GET /api/v1/projects/:id/audits/:runId` also returns `previousScores`.

## 0.3.0 (2027-01-02)

Warnings about tests that got slower, tests that stopped running, and suites
that are no longer sent. No database migration. Update the API before the dashboard.

- The dashboard flags the tests that got slower and those that stopped running,
  on the overview page, in two new filters of the Tests page, and on the page of
  each test. The rules are in `docs/API.md`, "Slower and missing tests".
- The overview page warns when a whole test suite is no longer sent while others
  still are.
- `GET /api/v1/projects/:id/health` also returns `slower`, `missing` and
  `stoppedSuites`.
  `GET /api/v1/projects/:id/tests` and `GET /api/v1/tests/:name/health` also
  return `slowdown` and `missing`.

## 0.2.0 (2027-01-02)

A new dashboard, built around the health of the tests, and the automatic
deletion of old runs. No database migration.

- `AUTO_PRUNE=true` deletes the runs past a project's `retentionDays` after each
  report upload. Off by default: without it, nothing changes.
- New overview page: the health of the project, the tests that need attention
  with their last error and latest results, and the problems of each day.
  A project without reports shows how to send the first one.
- New navigation: project menu with a filter, test search (Ctrl+K or ⌘K), and
  a menu that works on a phone.
- Dark theme, following the system setting.
- `GET /api/v1/projects/:id/health` returns the data of the overview page.
- New Tests page: every test with its state, the reason and its latest results.
  It replaces the Flaky Tests and Analysis pages, whose addresses lead to it.
- New page for each test: its state, its latest failure with the stack trace,
  its run history and its problems per day.
- `GET /api/v1/projects/:id/tests` and `GET /api/v1/tests/:name/health` return
  the data of these two pages.
- New Runs page: runs by day, with filters by outcome and branch, and access to
  every stored run instead of the latest 50.
- New page for each run: what failed, which failures are new, the errors with
  their stack trace, and the slowest tests.
- `GET /api/v1/projects/:id/runs` accepts `offset`, `status` and `branch`, and
  also returns counts and branches. `GET /api/v1/projects/:id/runs/:runId` also
  returns `earlier` for each problem, and `slowest`.
- New administration pages: projects with their last run and problem tests,
  settings in percent, mute rules in plain words that move with the mouse, a
  team's members and projects side by side, and users with a menu of actions.
  A new project can be given to a team at once, and replacing a token asks for
  a confirmation first.
- New sign-in, password and error pages.
- `GET /api/v1/admin/projects` also returns `stats.lastRunAt`.
- The flake rate trend charts left the dashboard. The API still returns the
  trends.

## 0.1.0 (2027-01-01)

First published version. Docker images for the API and the dashboard, and a
`deploy/docker-compose.yml` that installs them without cloning the repository.

What it does:

- Collects Playwright JSON and JUnit XML reports from CI, and computes a flake
  rate per test.
- Separates broken tests from flaky ones in a health verdict. This is a
  preview: quarantine and notifications still follow the flake rate.
- Quarantines flaky tests by hand, by threshold or by rule, and gives CI the
  list of tests to skip.
- Sends webhooks when a test becomes flaky, recovers or changes quarantine.
- Tracks accessibility, SEO and performance audits per branch.
- Signs people in with their own account, and limits what they see to their
  teams' projects.
