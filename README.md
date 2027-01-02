# Flackyness 🎭

A self-hosted flaky test tracking system for CI/CD pipelines. Collect, analyze, and visualize flaky test data from Playwright, Cypress, Jest, Go, .NET and any tool that writes JUnit XML or [CTRF](docs/API.md#ctrf-support).

## Features

- 📊 **Dashboard** - Visualize flaky test trends and metrics
- 🔍 **Flaky Detection** - Automatically detect tests with inconsistent results
- 📈 **Trend Analysis** - See the problems of each test and each day
- 🔌 **GitLab CI Integration** - Simple curl-based report upload
- 🐙 **GitHub Action** - Upload reports and comment known-flaky failures on PRs
- ♿ **Quality Audits** - a11y / SEO / perf checks over a URL list with per-branch regression detection ([apps/auditor](apps/auditor/README.md))
- 🐳 **Docker Ready** - Easy self-hosted deployment

## Tech Stack

| Component | Technology |
|-----------|------------|
| **Backend** | Hono + TypeScript |
| **Database** | PostgreSQL + Drizzle ORM |
| **Dashboard** | SvelteKit |
| **Deployment** | Docker Compose |

## Quick Start

### Prerequisites

- Node.js 24+
- pnpm 11+ (managed via Corepack — `corepack enable`)
- Docker & Docker Compose

### Development Setup

1. **Clone and install dependencies**
   ```bash
   git clone https://github.com/jeremN/flakyness.git
   cd flakyness
   pnpm install
   ```

2. **Copy environment file**, then set `DB_PASSWORD` and `ADMIN_TOKEN` in it
   (`openssl rand -hex 32`). Compose refuses to start without them.
   ```bash
   cp .env.example .env
   ```

3. **Start PostgreSQL** (in a clone, `docker-compose.override.yml` starts
   only Postgres)
   ```bash
   docker compose up -d
   ```

4. **Run database migrations**
   ```bash
   pnpm db:migrate
   ```

5. **Seed sample data (optional)**
   ```bash
   pnpm db:seed
   ```

6. **Start development servers**
   ```bash
   pnpm dev
   ```

   - API: http://localhost:8080
   - Dashboard: http://localhost:5173

### Production Deployment (Docker)

Each release publishes Docker images, so a server needs only
[`deploy/docker-compose.yml`](deploy/docker-compose.yml) and a `.env` file.
Follow [Production Deployment](docs/GETTING_STARTED.md#production-deployment)
for the exact commands. To build the images from a clone instead:

```bash
# .env needs DB_PASSWORD and ADMIN_TOKEN (openssl rand -hex 32 for each)

# Build and start all services
docker compose --profile production up -d

# Run database migrations
docker compose exec api node apps/api/dist/migrate.js
```

Nobody can sign in until you create the first global admin account with
`ADMIN_TOKEN`: see [Create Your First User Account](docs/GETTING_STARTED.md#create-your-first-user-account).
Full production guidance (TLS, `ORIGIN`, `COOKIE_SECURE`, `READ_TOKEN`,
reverse proxy) is in [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md#production-deployment).

Services:
- **API**: http://localhost:8080
- **Dashboard**: http://localhost:3000
- **PostgreSQL**: localhost:5432

## Project Structure

```
flackyness/
├── apps/
│   ├── api/                    # Hono backend
│   │   ├── src/
│   │   │   ├── routes/         # API endpoints
│   │   │   ├── middleware/     # Auth, logging
│   │   │   ├── services/       # Business logic
│   │   │   ├── parsers/        # Playwright JSON, JUnit XML and CTRF parsers
│   │   │   └── db/             # Drizzle schema
│   │   └── Dockerfile
│   │
│   ├── auditor/                # a11y / SEO / perf runner (Playwright + axe-core)
│   │
│   └── dashboard/              # SvelteKit frontend
│       ├── src/
│       │   ├── routes/         # Pages
│       │   └── lib/
│       │       ├── components/ # UI components
│       │       └── api.ts      # API client
│       └── Dockerfile
│
├── docs/
│   └── API.md                  # API documentation
├── docker-compose.yml          # Production config
└── docker-compose.override.yml # Development overrides
```

## Environment Variables

Create a `.env` file based on `.env.example`:

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | PostgreSQL connection string | `postgres://postgres:postgres@localhost:5432/flackyness` |
| `API_PORT` | API server port | `8080` |
| `API_HOST` | API server host | `0.0.0.0` |
| `PUBLIC_API_URL` | API URL the dashboard server calls (server-side only) | `http://localhost:8080` (compose: `http://api:8080`) |
| `DB_PASSWORD` | Database password (Docker) | required by compose |
| `ADMIN_TOKEN` | Break-glass admin credential; creates the first user account | required by compose |
| `READ_TOKEN` | Gates the read endpoints (`/projects/*`, `/tests/*`); a signed-in session also passes. Set the same value on API and dashboard | (unset — reads open) |
| `ORIGIN` | Dashboard's externally visible URL, for the CSRF check | compose: `http://localhost:3000` |
| `COOKIE_SECURE` | Mark the dashboard session cookie `Secure`; set `true` behind https | `false` |
| `TRUSTED_PROXY_IPS` | Addresses the API trusts for `X-Forwarded-For` | compose: `172.28.0.10` |
| `DASHBOARD_TRUSTED_PROXY_IPS` | Reverse proxies the dashboard trusts for `X-Forwarded-For` (compose); see the nginx section of GETTING_STARTED | (unset) |
| `DASHBOARD_PUBLISH` | Published dashboard port, e.g. `127.0.0.1:3000` behind nginx (compose) | `3000` |

> 💡 Generate a secure admin token: `openssl rand -hex 32`

## GitLab CI Integration

Add to your `.gitlab-ci.yml`:

```yaml
e2e-tests:
  image: mcr.microsoft.com/playwright:latest
  variables:
    FLACKYNESS_API: "https://your-flackyness-instance.com"
  script:
    - npm ci
    - npx playwright test --reporter=json --output-file=results.json
  after_script:
    - |
      # Wake the API first: a sleeping host can answer 502. Retry this
      # request, never the upload, which could be counted twice.
      curl -sS --max-time 30 --retry 30 --retry-delay 3 \
        --retry-max-time 90 --retry-all-errors "$FLACKYNESS_API/health" > /dev/null || true
      curl -X POST "$FLACKYNESS_API/api/v1/reports?branch=$CI_COMMIT_REF_NAME&commit=$CI_COMMIT_SHA&pipeline=$CI_PIPELINE_ID" \
        -H "Authorization: Bearer $FLACKYNESS_TOKEN" \
        -H "Content-Type: application/json" \
        -d @results.json
  artifacts:
    paths:
      - results.json
    when: always
```

Set these CI/CD variables:
- `FLACKYNESS_TOKEN`: Your project's API token (get from admin API)

## GitHub Actions Integration

A composite action (`action.yml` at the repo root) uploads a report and
comments on the pull request with which failures are known-flaky. See
[docs/GITHUB_ACTION.md](docs/GITHUB_ACTION.md) for inputs, required
permissions, and a full example workflow.

## API Endpoints

See [docs/API.md](docs/API.md) for full API documentation.

### Quick Reference

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/health` | - | Health check |
| `POST` | `/api/v1/reports` | Project | Upload a Playwright, JUnit or CTRF report |
| `GET` | `/api/v1/projects` | - | List projects |
| `GET` | `/api/v1/projects/:id/stats` | - | Project statistics |
| `GET` | `/api/v1/projects/:id/flaky-tests` | - | Flaky tests list |
| `GET` | `/api/v1/projects/:id/tests` | - | Every test with its verdict |
| `GET` | `/api/v1/projects/:id/runs` | - | Test runs list |
| `GET` | `/api/v1/projects/:id/analysis` | - | Real-time flakiness analysis |
| `GET` | `/api/v1/projects/:id/trend` | - | Flake rate trend data |
| `GET` | `/api/v1/tests/:name/history` | - | Test history |
| `GET` | `/api/v1/tests/:name/health` | - | Verdict and latest failure of a test |
| `GET` | `/api/v1/tests/flaky/:id` | - | Flaky test by ID |

### Admin API

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/v1/admin/projects` | List all projects with stats |
| `POST` | `/api/v1/admin/projects` | Create project + generate token |
| `POST` | `/api/v1/admin/projects/:id/rotate-token` | Rotate project token |
| `DELETE` | `/api/v1/admin/projects/:id` | Delete project |
| `GET` | `/api/v1/admin/health` | System health metrics |

Admin endpoints accept a signed-in user session with the right role, or `Authorization: Bearer $ADMIN_TOKEN` as a break-glass credential. See [docs/API.md](docs/API.md).

## Development

### Available Scripts

```bash
# Root level
pnpm dev          # Start all dev servers
pnpm build        # Build all packages
pnpm test         # Run tests
pnpm lint         # Lint code

# API (in apps/api)
pnpm dev          # Start API in watch mode
pnpm test         # Run API tests
pnpm db:migrate   # Run migrations
pnpm db:studio    # Open Drizzle Studio
pnpm db:seed      # Seed sample data

# Dashboard (in apps/dashboard)
pnpm dev          # Start dashboard
pnpm build        # Build for production
pnpm check        # Type check
```

### Database Migrations

```bash
# Generate new migration
pnpm db:generate

# Apply migrations
pnpm db:migrate

# Push schema changes (dev only)
pnpm db:push
```

## Troubleshooting

### API can't connect to database

1. Ensure PostgreSQL is running: `docker compose ps`
2. Check connection string in `.env`
3. Verify port 5432 is available

### Dashboard shows "Internal Error"

1. Ensure API is running at the URL specified in `PUBLIC_API_URL`
2. Check browser console for CORS errors
3. Verify API health: `curl http://localhost:8080/health`

### Docker build fails

1. Ensure you're in the project root
2. Run `pnpm install` first to generate lock file
3. Check Docker has enough disk space

## License

MIT
