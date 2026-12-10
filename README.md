# ContractFlow

A mobile-friendly contract & task manager for a small contracting company. The
boss (admin) creates contracts and assigns the work; each worker gets a personal
tap-first checklist, leaves notes, and marks work done. The in-app bell and the
worker's **Today** screen keep everyone in the loop. WhatsApp is in the code but
switched off by default (`WHATSAPP_ENABLED=false`).

## Roles

**Admin (boss)**
- Dashboard with live counts (contracts, open tasks, overdue, workers) and recent worker notes
- Create / edit / delete contracts and their tasks
- Assign tasks to one or more workers
- Change dates or details, and close a contract by hand (e.g. the client calls it off) or reopen it
- **Clients** page: name, phone, site address and job history; pick a client on a contract
- **Change log** page: who signed in, who changed what, what the crew ticked, and when (with a filter by kind)
- **Undo for deletes**: a deleted contract or work item goes to an undo bin and can be restored
- Office notes, either for the office only or visible to the crew
- Change your own password from the sidebar; the new password ends every other session
- A worker can be planned for at most **2 works a day**; at that point the assign screen warns and offers a review box to edit a work or postpone it to a free day
- Contract status is derived from the tasks and dates; closing is the only manual override

**Worker**
- Signs in with the username and password the office created for them
- **Today** screen: today's planned jobs, what is late, and what is due next
- "My Work" list of open contracts, with a Done tab for the archive
- Large tap checkboxes for their own tasks (overdue shown in red)
- Ticks made with no signal are saved on the phone and sent when it is back online
- Add a note on a task or on the whole contract (only the office can read it)
- "Mark contract done" to complete all of their remaining tasks at once

## Notifications

The in-app bell is the live channel. It works with WhatsApp off, and it covers
work assigned, work accepted, ticks, notes, contract edits, close/reopen, a
moved crew day and the office's crew-visible notes.

WhatsApp is optional. With it on, these messages are also sent:

| Trigger | Recipient |
|---|---|
| Task assigned | assigned worker(s) |
| Task completed by a worker | admin |
| New worker feedback | admin |
| Worker marks their part done | admin |
| Contract edited by the office (dates, title, details) | workers on the contract |
| Contract closed by the office | workers on the contract |
| Contract reopened by the office | workers on the contract |
| Overdue tasks (daily, 09:00) | assigned workers |
| Tasks due tomorrow (daily, 09:00) | assigned workers |

Every attempt is recorded in the `notifications_log` table (`queued → sent/failed`)
only when WhatsApp is enabled. While it is off, nothing is written there and the
intended message is printed to the server console.

## Tech stack

- **Backend:** Node.js + Express, PostgreSQL (`pg`), JWT in an httpOnly cookie, double-submit-cookie CSRF, Zod validation, helmet, rate limiting
- **Frontend:** React + Vite, Tailwind CSS v4, React Router
- **Auth:** bcrypt password hashing; role-based access control (admin / worker)

## Project structure

```
ContractFlow/
├─ backend/            Express API + background jobs
│  └─ src/
│     ├─ routes/       auth, me (worker), users, contracts, tasks, dashboard
│     ├─ lib/          notifications, progress (status derivation), serialize
│     ├─ jobs/         daily reminders + 09:00 scheduler
│     ├─ middleware/   auth, csrf, error handling
│     └─ db/           schema.sql, migrate.js, seed.js
└─ frontend/           React app (Vite)
   └─ src/
      ├─ pages/        Login, admin/*, worker/*
      ├─ components/   Layout, ui, ProtectedRoute
      └─ api/          fetch client
```

## Prerequisites

- Node.js 18 or newer
- PostgreSQL 13 or newer (local install, Docker, or a cloud provider such as Supabase / Neon / RDS)

## Quick start

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env        # then edit values (see below)
npm run migrate             # create tables
npm run seed                # create the admin + 4 sample workers
npm run dev                 # start API on http://localhost:4000
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev                 # starts Vite on http://localhost:5173 (proxies /api to :4000)
```

For a single-server setup (recommended), build the frontend and let the API serve it:

```bash
cd frontend && npm run build     # outputs frontend/dist
cd ../backend && npm start       # serves the API *and* the built app on :4000
```

When `frontend/dist` exists, the Express server serves the SPA at `/` and the API
at `/api`, so the whole app is reachable at `http://localhost:4000`.

## Environment variables (`backend/.env`)

| Variable | Purpose |
|---|---|
| `NODE_ENV` | `development` or `production` |
| `PORT` | API port (default `4000`) |
| `DATABASE_URL` | PostgreSQL connection string |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | `false` to accept a self-signed database certificate (default: verify) |
| `JWT_SECRET` | Session signing secret — **required in production** |
| `JWT_EXPIRES_IN` | Session lifetime (default `7d`) |
| `COOKIE_NAME` | Session cookie name (default `cf_token`) |
| `COOKIE_SECURE` | `true` when served over HTTPS |
| `CORS_ORIGIN` | Web app origin allowed to call the API with cookies |
| `WHATSAPP_PROVIDER` | `twilio` or `cloud` (blank = dev mode) |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_WHATSAPP_FROM` | Twilio WhatsApp credentials |
| `WHATSAPP_CLOUD_TOKEN` / `WHATSAPP_CLOUD_PHONE_NUMBER_ID` | WhatsApp Business Cloud API credentials |
| `DISABLE_CRON` | `true` to turn off the built-in 09:00 scheduler |
| `WORKER_DAILY_LIMIT` | Works a worker can be planned for in one day (default `2`) |
| `BUSINESS_TZ` | The office timezone for "today", overdue and the 09:00 / 02:00 passes (default `Asia/Dubai`) |
| `BACKUP_UPLOAD_URL` / `BACKUP_UPLOAD_TOKEN` | Send each backup file off the server with a plain HTTP PUT (blank = server copy only) |
| `ALERT_WEBHOOK_URL` | One webhook that gets a short message when an error or a failed backup happens |

## Default accounts (from `npm run seed`)

| Role | Username | Password |
|---|---|---|
| Admin | `admin` (or `admin@contractflow.test`) | `Admin@12345` |
| Worker 1 | `worker1` | `Worker@12345` |
| Worker 2 | `worker2` | `Worker@12345` |
| Worker 3 | `worker3` | `Worker@12345` |
| Worker 4 | `worker4` | `Worker@12345` |

Workers created from the admin **Workers** page get whatever username and password
you type there. Give those two to the worker — there are no codes or texts.

> Change these before going live.

## Daily reminders (cron)

The server starts a scheduler that runs the overdue + "due tomorrow" reminder
pass every day at **09:00 server local time**. You can also run it on demand:

```bash
cd backend
npm run cron:daily
```

On a server you can instead let an external scheduler call it (and set
`DISABLE_CRON=true` so it does not run twice):
- Linux: a crontab entry, e.g. `0 9 * * * cd /path/to/backend && npm run cron:daily`
- Render/Railway: a scheduled job / cron service

## Going live (cloud database + domain)

1. **Database:** create a managed Postgres (e.g. Supabase) and set `DATABASE_URL`
   to its connection string, then run `npm run migrate` and `npm run seed` once.
2. **Env:** set `NODE_ENV=production`, a strong `JWT_SECRET`, `COOKIE_SECURE=true`,
   and `CORS_ORIGIN` to your real domain (e.g. `https://app.yourcompany.com`).
3. **Build the frontend** (`npm run build`) and run the backend (`npm start`) —
   it serves both the API and the SPA.
4. **Domain / HTTPS:** put the app behind a reverse proxy (nginx, Caddy) or a
   platform that terminates TLS, and point your domain at it. `trust proxy` is
   already enabled so secure cookies work behind the proxy.
5. **WhatsApp:** set `WHATSAPP_PROVIDER` and the matching credentials, and make
   sure your message templates are approved in the WhatsApp Business account.

## Deploying to a free host

The repo is set up to deploy as **one Node service + one PostgreSQL database** —
the API also serves the built React app, so there is no separate static site.

A root `package.json` provides the two commands hosts need:

| Command | Does |
|---|---|
| `npm run build` | installs both packages and builds the frontend to `frontend/dist` |
| `npm start` | starts the API (and serves the SPA) on `$PORT` |

`Procfile` and `railway.json` already declare those for Render/Railway-style
platforms; the health check path is `/api/health`.

1. Push the repo to GitHub and create the service from it.
2. Add a PostgreSQL database (Neon's free tier is permanent; Render's free-tier
   database is deleted after ~30 days) and set `DATABASE_URL` to its connection
   string.
3. Set these variables on the service:

   | Variable | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | the managed Postgres URL |
   | `JWT_SECRET` | a long random string (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) |
   | `COOKIE_SECURE` | `true` |
   | `CORS_ORIGIN` | your public URL, e.g. `https://contractflow.up.railway.app` |
   | `DISABLE_CRON` | `true` on hosts that sleep (see below) |
   | `CRON_SECRET` | a second random string |

4. Run the one-time setup once the database is reachable:
   `npm run migrate && npm run seed`, then change the seeded passwords.
   `npm start` also runs `npm run migrate` first, so new tables and columns are
   added on every deploy.
5. Optional WhatsApp: set `WHATSAPP_PROVIDER=twilio` plus the credentials.

### Daily reminders on a hidden-by-default host

Free tiers stop the app when idle, so the in-process 09:00 timer cannot fire.
Set `DISABLE_CRON=true` and have any free scheduler (e.g. cron-job.org) call
**`/api/cron/daily`** once a day at 09:00 with the header
`x-cron-secret: <CRON_SECRET>`. That runs the same overdue + due-tomorrow pass
and is safe to call more than once a day (it skips recipients already notified
today). Leave `CRON_SECRET` blank and the endpoint returns 404 — the timer keeps
working as before when your host stays awake.

## Scripts

| Location | Script | Does |
|---|---|---|
| backend | `npm run dev` | Start API with auto-reload |
| backend | `npm start` | Start API (production) |
| backend | `npm run migrate` | Create tables (also adds new columns to an existing database) |
| backend | `npm run seed` | Create admin + workers |
| backend | `npm run db:reset` | Re-run migrate + seed (existing data is kept) |
| backend | `npm run cron:daily` | Run the daily reminder pass once |
| frontend | `npm run dev` | Vite dev server |
| frontend | `npm run build` | Production build to `frontend/dist` |
| frontend | `npm run preview` | Preview the production build |
| backend | `npm test` | Runs the API tests against a separate test database |

## Tests

The API tests run against a real PostgreSQL database and cover sign-in, roles,
assignment, ticks, closed contracts, note privacy, undo, paging and a full
backup/restore round trip. Create the test database once, then run them:

```bash
createdb -p 5433 contractflow_test
npm test --prefix backend
```

Set `TEST_DATABASE_URL` to point at another database. The name must end in
`_test`; the test file refuses to run otherwise. `.github/workflows/ci.yml` runs
the same tests on every push and pull request.

## Restore a backup

1. Download the newest file, or copy it from the off-site bucket.
2. Check what is inside: `npm run check-backup -- <file>`.
3. Take the app offline so nobody writes during the restore.
4. Run `CONFIRM_RESTORE=yes npm run restore -- <file>`. On production add
   `ALLOW_PRODUCTION_RESTORE=yes` as well; the script refuses without both.
5. Start the app again and sign in. A restore is one transaction: a failure
   leaves the database as it was.

## Security notes

- Passwords are hashed with bcrypt; sessions use signed JWTs in httpOnly cookies.
- Signing out or changing a password raises `users.token_version`, so every older session cookie stops working.
- Admins can read the change log (sign-ins, failed sign-ins, account/contract/work-item changes, backup downloads).
- Cookie-authenticated writes require a matching CSRF token (double-submit cookie).
- Role checks (`requireAuth` / `requireRole`) protect every admin-only route.
- Secrets live only in `backend/.env`, which is git-ignored — never commit it.

## Appendix: the local development database on this machine (Windows)

During development this project runs its **own** PostgreSQL cluster, isolated from
any other database on the machine:

- Data directory: `ContractFlow/.pgdata`
- Port: `5433` (other software on the machine keeps its own port untouched)
- PostgreSQL binaries: `C:\Users\abhin\pgsql15\bin` (portable PostgreSQL 15.20, no installer/service)

Start it, then the app:

```powershell
# Start the database in the background
& 'C:\Users\abhin\pgsql15\bin\pg_ctl.exe' -D 'C:/Users/abhin/OneDrive/Desktop/ContractFlow/.pgdata' -o '-p 5433' -w start

# Stop it again
& 'C:\Users\abhin\pgsql15\bin\pg_ctl.exe' -D 'C:/Users/abhin/OneDrive/Desktop/ContractFlow/.pgdata' stop

# Then (in backend/)
npm start
```

If the database was shut down uncleanly and refuses to start, delete the stale
lock file `ContractFlow/.pgdata/postmaster.pid` and try again.

