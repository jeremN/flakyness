# Changelog

## 0.1.0 (not released yet)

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
