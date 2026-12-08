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
-- Mobile sign-in for workers
--
-- A worker can sign in with their phone number and a one-time code. Until
-- they choose their own password the account has no password hash at all;
-- password_set_at records when they did.
-- ------------------------------------------------------------------
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_set_at TIMESTAMPTZ;

-- Existing accounts (including the seeded ones) already have a password.
UPDATE users
   SET password_set_at = COALESCE(created_at, now())
 WHERE password_set_at IS NULL
   AND password_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS otp_codes (
  id          SERIAL PRIMARY KEY,
  phone       TEXT NOT NULL,          -- E.164 form, matches users.phone
  purpose     TEXT NOT NULL DEFAULT 'login',
  code_hash   TEXT NOT NULL,
  name        TEXT,                    -- optional name captured while signing up
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_otp_phone  ON otp_codes(phone, created_at DESC);

-- ------------------------------------------------------------------
-- The day the boss planned a worker's work on a contract. This is what the
-- calendar shows, separately from the contract's start / due dates.
-- ------------------------------------------------------------------
ALTER TABLE contract_assignments ADD COLUMN IF NOT EXISTS scheduled_date DATE;
CREATE INDEX IF NOT EXISTS idx_cassign_date ON contract_assignments(scheduled_date);
