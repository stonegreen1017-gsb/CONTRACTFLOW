-- ContractFlow database schema (PostgreSQL)
-- Safe to run repeatedly: everything is IF NOT EXISTS / guarded.

-- ------------------------------------------------------------------
-- Enum types
-- ------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('admin', 'worker');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE work_status AS ENUM ('pending', 'in_progress', 'completed', 'overdue');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE notification_status AS ENUM ('queued', 'sent', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ------------------------------------------------------------------
-- users
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT UNIQUE,
  phone         TEXT UNIQUE,          -- full E.164 form, e.g. +15550000001
  country_code  TEXT,                 -- e.g. +1 / +86 (for display / WhatsApp)
  password_hash TEXT NOT NULL,
  role          user_role NOT NULL DEFAULT 'worker',
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- a user must be reachable by at least one of email / phone
  CONSTRAINT users_contact_check CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

-- ------------------------------------------------------------------
-- contracts
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contracts (
  id           SERIAL PRIMARY KEY,
  client_name  TEXT NOT NULL,
  title        TEXT NOT NULL,
  description  TEXT,
  start_date   DATE,
  due_date     DATE,
  status       work_status NOT NULL DEFAULT 'pending',
  -- Set by the boss to close a contract by hand (e.g. the client cancelled it).
  -- NULL means "derive the status from the tasks and dates".
  status_override work_status,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ,
  completed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Existing databases: add the manual-close column if it isn't there yet.
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS status_override work_status;

-- ------------------------------------------------------------------
-- tasks  (checklist items belonging to a contract)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tasks (
  id           SERIAL PRIMARY KEY,
  contract_id  INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  description  TEXT,
  due_date     DATE,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  status       work_status NOT NULL DEFAULT 'pending',
  completed_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------
-- task_assignments  (which workers a task is assigned to + their tick state)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS task_assignments (
  id           SERIAL PRIMARY KEY,
  task_id      INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (task_id, user_id)
);

-- ------------------------------------------------------------------
-- contract_assignments  (workers assigned to a whole contract + accept state)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contract_assignments (
  id          SERIAL PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  accepted_at TIMESTAMPTZ,          -- NULL until the worker accepts the work
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contract_id, user_id)
);

-- ------------------------------------------------------------------
-- task_feedback  (worker notes; task_id NULL => note on the whole contract)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS task_feedback (
  id          SERIAL PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  task_id     INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------
-- notifications_log  (every WhatsApp message attempt, for auditing)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications_log (
  id                 SERIAL PRIMARY KEY,
  channel            TEXT NOT NULL DEFAULT 'whatsapp',
  recipient          TEXT NOT NULL,
  recipient_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  template_name      TEXT,
  payload            JSONB,
  status             notification_status NOT NULL DEFAULT 'queued',
  provider           TEXT,
  provider_message_id TEXT,
  error              TEXT,
  related_type       TEXT,     -- 'task' | 'contract'
  related_id         INTEGER,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at            TIMESTAMPTZ
);

-- ------------------------------------------------------------------
-- Indexes
-- ------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_tasks_contract        ON tasks(contract_id);
CREATE INDEX IF NOT EXISTS idx_tasks_due             ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_assign_task           ON task_assignments(task_id);
CREATE INDEX IF NOT EXISTS idx_assign_user           ON task_assignments(user_id);
CREATE INDEX IF NOT EXISTS idx_cassign_contract      ON contract_assignments(contract_id);
CREATE INDEX IF NOT EXISTS idx_cassign_user          ON contract_assignments(user_id);
CREATE INDEX IF NOT EXISTS idx_feedback_contract     ON task_feedback(contract_id);
CREATE INDEX IF NOT EXISTS idx_contracts_status      ON contracts(status);
CREATE INDEX IF NOT EXISTS idx_contracts_due         ON contracts(due_date);
CREATE INDEX IF NOT EXISTS idx_notif_status          ON notifications_log(status);

-- ------------------------------------------------------------------
-- Worker sign-in
--
-- The office gives every worker its own username and password. Usernames are
-- unique and case-insensitive. A username alone is enough to identify an
-- account, so email / phone are optional for workers.
-- ------------------------------------------------------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(lower(username));

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_contact_check;
ALTER TABLE users ADD CONSTRAINT users_contact_check
  CHECK (email IS NOT NULL OR phone IS NOT NULL OR username IS NOT NULL);

-- ------------------------------------------------------------------
-- The day the boss planned a worker's work on a contract. This is what the
-- calendar shows, separately from the contract's start / due dates.
-- ------------------------------------------------------------------
ALTER TABLE contract_assignments ADD COLUMN IF NOT EXISTS scheduled_date DATE;
CREATE INDEX IF NOT EXISTS idx_cassign_date ON contract_assignments(scheduled_date);

-- ------------------------------------------------------------------
-- Session version.
--
-- Every sign-out and every password change raises this number, so session
-- cookies made before that moment stop working. NULL is never allowed.
-- ------------------------------------------------------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;

-- ------------------------------------------------------------------
-- audit_log  (the change log shown to the admin)
--
-- The actor name and role are copied in, so the line still reads correctly
-- after the account is renamed or deleted.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGSERIAL PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name  TEXT,
  actor_role  TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,                 -- 'user' | 'contract' | 'task'
  target_id   INTEGER,
  summary     TEXT NOT NULL,        -- one line the admin can read
  details     JSONB,
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_action  ON audit_log(action);

-- ------------------------------------------------------------------
-- app_notifications  (the in-app bell: history per person)
--
-- Each row belongs to one person. `read_at` is NULL until they open it, which
-- is what makes a new line stand out in the list.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_notifications (
  id           BIGSERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,        -- contract_assigned | task_assigned | ...
  title        TEXT NOT NULL,
  body         TEXT,
  link         TEXT,                 -- in-app page to open
  related_type TEXT,
  related_id   INTEGER,
  read_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_appnotif_user   ON app_notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_appnotif_unread ON app_notifications(user_id) WHERE read_at IS NULL;

-- ------------------------------------------------------------------
-- clients  (the people the office works for)
--
-- A contract keeps the client name it was written with, so old paperwork
-- reads the same. `contracts.client_id` links the work to the client record
-- for the site address, the contact and the job history.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clients (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  phone      TEXT,
  email      TEXT,
  address    TEXT,
  notes      TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_name ON clients(lower(name));

ALTER TABLE contracts ADD COLUMN IF NOT EXISTS client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_contracts_client ON contracts(client_id);

-- ------------------------------------------------------------------
-- Undo for deletes.
--
-- Deleting a contract or a work item only sets `deleted_at`; the rows and
-- their notes stay, so the office can restore them. Every list and count
-- must add "deleted_at IS NULL".
-- ------------------------------------------------------------------
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE tasks     ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_contracts_deleted ON contracts(deleted_at);
CREATE INDEX IF NOT EXISTS idx_tasks_deleted     ON tasks(deleted_at);

-- ------------------------------------------------------------------
-- Note privacy.
--
-- 'office' = only the person who wrote it and the admin can read it.
-- 'all'    = every worker on the contract can read it (an office note).
-- ------------------------------------------------------------------
ALTER TABLE task_feedback ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'office';
DO $$ BEGIN
  ALTER TABLE task_feedback ADD CONSTRAINT task_feedback_visibility_check
    CHECK (visibility IN ('office', 'all'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ------------------------------------------------------------------
-- backup_runs  (what the nightly backup did, and whether the off-site copy
-- left the server). The admin page reads the last few rows.
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS backup_runs (
  id         BIGSERIAL PRIMARY KEY,
  kind       TEXT NOT NULL DEFAULT 'nightly',   -- nightly | manual
  file_name  TEXT NOT NULL,
  bytes      INTEGER,
  rows_total INTEGER,
  local_ok   BOOLEAN NOT NULL DEFAULT FALSE,
  offsite_ok BOOLEAN NOT NULL DEFAULT FALSE,
  offsite    TEXT,                              -- 'sent' | 'not configured' | 'failed'
  error      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_backup_runs_created ON backup_runs(created_at DESC);
