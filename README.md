# Readiness Radar

Readiness Radar brings training completion from Yoodli, Spekit, and Zoom live-session attendance into one view. Each person sees their own assignments. Managers see themselves and their direct reports, plus a company-wide benchmark. Admins see everyone and import the data.

## What it shows

- **Completion**: completed items as a share of assigned items.
- **Overdue**: items past their due date that are not complete.
- **Median time to complete**: days from assignment to completion.
- **Zoom live sessions**: attendance counts as completion. Invitees with no attendance time stay open.

## Roles

Roles are derived from the HRIS directory and the admin list. Nothing is stored per user.

| Role | Who | Can see |
| --- | --- | --- |
| Employee | Anyone in the directory with no direct reports | Their own assignments |
| Manager | Anyone with at least one direct report | Themselves and their direct reports (direct only), plus the company benchmark |
| Admin | Emails listed in `RADAR_ADMIN_EMAILS` | Everyone, the benchmark, and CSV imports |

The company benchmark shows named individuals across the company to managers and admins. That is an intentional choice, so changing it is a one-line change in `backend/app/main.py` if you later want aggregates only.

## Layout

```
backend/     FastAPI API, SQLAlchemy models, CSV importers, RBAC, tests
frontend/    React + TypeScript + Vite + Tailwind + shadcn/ui
sample_data/ Example HRIS, assignment, and Zoom attendance CSVs
scripts/     Local dev launcher
```

## Run it locally

Requirements: Python 3.11+ and Node 20+.

```bash
# Backend
cd backend
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest          # run the test suite
cd ..

# Frontend
cd frontend && npm install && cd ..

# Start the API (port 8817) and the web app (port 4817) together
./scripts/dev.sh
```

Open http://127.0.0.1:4817. Local development shows a **Viewing as** picker so you can switch between sample people. It defaults to `ada.lovelace@example.com`, an admin in the sample data.

To load only the sample data without starting servers:

```bash
cd backend && .venv/bin/python -m app.seed
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `RADAR_DATABASE_URL` | `sqlite:///backend/data/radar.db` | Any SQLAlchemy URL. Point it at Postgres for production. |
| `RADAR_IDENTITY_HEADER` | `X-Auth-Email` | Header that carries the signed-in user's email. |
| `RADAR_ADMIN_EMAILS` | empty | Comma-separated admin emails. |
| `RADAR_DEV_LOGIN` | `0` | Set to `1` to enable the local "Viewing as" picker. Never enable it in production. |
| `RADAR_API_URL` | `http://127.0.0.1:8817` | Where the Vite dev server proxies `/api`. |

## Sign-in (SSO)

The API trusts the identity header and does not verify credentials itself. In production, run it behind your SSO proxy (for example oauth2-proxy with Amplitude's Google or Okta SSO, restricted to company accounts). The proxy must:

1. Authenticate the user.
2. Set `X-Auth-Email` to the authenticated email.
3. Strip any `X-Auth-Email` header the client sends.

If the proxy does not strip client-supplied headers, anyone can impersonate anyone else. Keep the API reachable only through the proxy.

## Importing data

Admins use the **Imports** tab, or call the endpoints directly with `POST /api/imports/{kind}` as multipart `file` uploads. Import in this order:

1. **`hris`**: `email, name, title, team, manager_email`. Sets reporting lines. Import first.
2. **`assignments`**: Yoodli and Spekit. `source` (`yoodli` or `spekit`), `external_id`, `title`, `kind`, `email`, `assigned_at`, `due_at`, `completed_at`. Dates are ISO 8601. Leave `completed_at` blank when the item is not finished.
3. **`zoom`**: `meeting_id`, `meeting_title`, `email`, `assigned_at`, `attended_at`. Attendance counts as completion. Leave `attended_at` blank for no-shows.

Imports are upserts. Re-importing updates existing records, and a completion is never removed by a later import. Rows with problems are skipped and reported with their line numbers, and the rest are saved. Each file is limited to 5 MB.

Yoodli and Spekit can also be fed by their APIs. Only the CSV path is wired today, so an API connector would write to the same `assignments` table.

## API

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/me` | Any signed-in person |
| GET | `/api/dashboard` | Scoped to the viewer's role |
| GET | `/api/people/{email}` | Self, direct reports, or admin |
| GET | `/api/benchmark` | Managers and admins |
| POST | `/api/imports/{kind}` | Admins |
| GET | `/api/dev/people` | Only when `RADAR_DEV_LOGIN=1` |

## Production notes

- Use Postgres through `RADAR_DATABASE_URL`. SQLite is the default for local work.
- The API does not serve the frontend yet. `npm run build` writes `frontend/dist`, which must be served from the same host as the API behind the same SSO proxy, with `/api` forwarded to the API.
- Tests: `cd backend && .venv/bin/python -m pytest`.
