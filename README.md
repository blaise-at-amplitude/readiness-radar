# Readiness Radar

Readiness Radar brings training completion from Yoodli, Spekit, and Zoom live-session attendance into one view. Each person sees their own assignments. Managers see themselves and their direct reports, plus a company-wide benchmark. Admins see everyone and import the data.

## What it shows

- **Completion**: completed items as a share of assigned items.
- **Overdue**: items past their due date that are not complete.
- **Median time to complete**: days from assignment to completion.
- **Zoom live sessions**: attendance counts as completion. Invitees with no attendance time stay open.

## Roles

Roles are derived from the people directory and the admin list. Nothing is stored per user.

| Role | Who | Can see |
| --- | --- | --- |
| Employee | Anyone in the directory with no direct reports | Their own assignments |
| Manager | Anyone with at least one direct report | Themselves and their direct reports (direct only), plus the company benchmark |
| Admin | Emails in `RADAR_ADMIN_EMAILS`, and team admins when the app is published to a team | Everyone, the benchmark, imports, and the Workday sync |

Someone who signs in but is not in the directory (and is not an admin) is turned away with a message. An admin who is not in the directory can still sign in, which is how the first import gets loaded. While the directory is empty, anyone who can open a privately published copy is treated as an admin for that reason.

The company benchmark shows named individuals across the company to managers and admins. That is an intentional choice. The aggregation lives in `src/server/services.ts` if you later want aggregates only.

## Stack

- Next.js (App Router) and TypeScript. The API is route handlers under `src/app/api`.
- React, Tailwind CSS, and shadcn/ui for the interface (`src/App.tsx`, `src/components`).
- Postgres through `pg`. Locally and in tests, an in-memory PGlite database runs the same migrations, so nothing needs to be installed.
- Sign-in comes from Cursor's app hosting. `cursor/identity.ts` verifies who is viewing; the directory decides what they may see.

## Layout

```
src/app/         Pages and API route handlers
src/server/      Database, CSV importers, metrics, RBAC, Workday connector
src/components/  Interface components (shadcn/ui in components/ui)
migrations/      Postgres schema, applied at build time by scripts/migrate.mjs
sample_data/     Fictional example HRIS, assignment, and Zoom CSVs
tests/           Vitest suite
cursor/          App identity helper (generated; do not edit identity.ts)
```

## Run it locally

Requires Node 20+.

```bash
npm install
npm run dev     # http://127.0.0.1:4817
npm test
```

Local development loads the sample data into an in-memory database each time the server starts, and shows a **Viewing as** picker so you can switch between sample people. It defaults to `ada.lovelace@example.com`, an admin. Data you import while developing is lost on restart. The picker only works against the simulated local viewer; a published app ignores it.

`.env.development` holds the local-only settings (`RADAR_SEED_SAMPLE=1` and a sample admin). Put real values in `.env.local`, which is never committed.

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection. Set by the host when the app has a database. Unset means the in-memory database. |
| `RADAR_ADMIN_EMAILS` | Comma-separated admin emails. |
| `RADAR_SEED_SAMPLE` | `1` loads the sample CSVs into the in-memory database on start. Local development only. |
| `RADAR_WORKDAY_REPORT_URL` | HTTPS address of the Workday custom report. See [Workday sync](#workday-sync). |
| `RADAR_WORKDAY_USERNAME` | Workday integration system user. |
| `RADAR_WORKDAY_PASSWORD` | That user's password. Treat it as a secret. |
| `RADAR_WORKDAY_ROOT_EMAIL` | Work email of the leader whose organization to pull. |
| `RADAR_WORKDAY_DEPTH` | `all` (default) pulls the whole organization under the root. `direct` pulls only direct reports. |
| `RADAR_WORKDAY_FIELD_*` | Optional column names when the report does not use the defaults. |

On the published app, `RADAR_ADMIN_EMAILS` and the Workday values are app secrets that you add in Cursor.

## Importing data

Admins use the **Imports** tab, or call `POST /api/imports/{kind}` with a multipart `file` upload and the header `x-radar-request: 1`. Import in this order:

1. **`hris`**: `email, name, title, team, manager_email`. Sets reporting lines. Import first.
2. **`assignments`**: Yoodli and Spekit. `source` (`yoodli` or `spekit`), `external_id`, `title`, `kind`, `email`, `assigned_at`, `due_at`, `completed_at`. Dates are ISO 8601. Leave `completed_at` blank when the item is not finished.
3. **`zoom`**: `meeting_id`, `meeting_title`, `email`, `assigned_at`, `attended_at`. Attendance counts as completion. Leave `attended_at` blank for no-shows.

Imports are upserts. Re-importing updates existing records, and a completion is never removed by a later import. Rows with problems are skipped and reported with their line numbers, and the rest are saved. Each file is limited to 5 MB and is applied in one transaction.

### Workday org exports

The HRIS import also accepts a Workday "reports" export with the columns `Full Name`, `Title`, `Direct Manager`, `Reporting Chain`, and `Email`:

- Managers are matched by name, against the file and the directory. Include the leader's own row (name, email, title) so their direct reports link to them.
- A manager name that cannot be matched, or matches two people, does not skip the row. The person is saved, their existing reporting line is left unchanged, and the import lists a note for that line.
- With no `team` column, each person's team is the leader they sit under, taken from the reporting chain, shown as "Brian Ivanovick's org".

Real employee data should be imported through the app and never committed to this repository.

## Workday sync

Admins can pull people and reporting lines from Workday instead of uploading a file. The sync reads a Workday custom report (RaaS) over HTTPS, picks out the root leader plus everyone who reports to them, and loads them through the same import as the HRIS CSV. Only name, title, team, and manager are stored.

### What your Workday admin needs to create

1. A custom report of active workers, one row per worker, with these columns. Set each column's **Web Service Alias** to the name shown:

   | Alias | Content |
   | --- | --- |
   | `email` | Work email |
   | `name` | Preferred or legal name |
   | `title` | Job title |
   | `team` | Supervisory organization |
   | `manager_email` | Manager's work email |

   The report only needs to include workers in the organization you want, but it must include the root leader. Reference fields such as the supervisory organization are read by their display name.
2. **Enable As Web Service** on that report.
3. An integration system user with view access to the report and to those worker fields.
4. The report's web service address. It is shown on the report's **Web Service > View URLs** page and looks like `https://<host>/ccx/service/customreport2/<tenant>/<owner>/<report_name>`. The app adds `?format=json` itself.

If your report uses different column aliases, set `RADAR_WORKDAY_FIELD_EMAIL`, `RADAR_WORKDAY_FIELD_NAME`, `RADAR_WORKDAY_FIELD_TITLE`, `RADAR_WORKDAY_FIELD_TEAM`, and `RADAR_WORKDAY_FIELD_MANAGER_EMAIL` to match.

### Run it

Add the four `RADAR_WORKDAY_*` values as app secrets (or put them in `.env.local` for local runs), restart or republish, then open the **Imports** tab as an admin and choose **Sync from Workday**.

Syncing adds and updates people and never removes anyone, so people who leave the organization stay until they are removed by hand. Only admins can see the connection status or run a sync, and the API never returns the password.

## API

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/health` | Anyone |
| GET | `/api/me` | Any signed-in person in the directory |
| GET | `/api/dashboard` | Scoped to the viewer's role |
| GET | `/api/people/{email}` | Self, direct reports, or admin |
| GET | `/api/benchmark` | Managers and admins |
| POST | `/api/imports/{kind}` | Admins |
| GET | `/api/workday/status` | Admins |
| POST | `/api/workday/sync` | Admins |
| GET | `/api/dev/people` | Only against the simulated local viewer |

Writes require the `x-radar-request: 1` header, which the page sends, so another site cannot trigger them in a visitor's browser. Writes are refused on the preview copy of a published app.

## Notes

- Dates are stored in UTC. A date with no time means midnight UTC.
- Database changes go in a new `migrations/NNN_name.sql` file that only adds things. Never edit a migration that has been published.
