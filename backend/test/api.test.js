// End-to-end API tests against a real PostgreSQL database.
//
// Run with: npm test        (needs TEST_DATABASE_URL, or the local default)
// The database named in TEST_DATABASE_URL is emptied and rebuilt on every run,
// so never point it at the live database.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// This file empties every table. Refuse to run against a database whose name
// does not end in _test, so one wrong environment value cannot wipe live data.
const testUrl = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@localhost:5433/contractflow_test';
let testDbName = '';
try {
  testDbName = new URL(testUrl).pathname.replace(/^\//, '');
} catch {
  testDbName = '';
}
if (!testDbName.endsWith('_test')) {
  console.error(
    `Refusing to run the tests against "${testDbName || testUrl}": the database name must end in _test.`
  );
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run destructive tests with NODE_ENV=production.');
  process.exit(1);
}

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testUrl;
process.env.JWT_SECRET = 'test-secret-not-used-in-production';
process.env.COOKIE_SECURE = 'false';
process.env.DISABLE_CRON = 'true';
process.env.BUSINESS_TZ = 'UTC';
process.env.WHATSAPP_ENABLED = 'false';

const { createApp } = await import('../src/app.js');
const { pool, applySchema } = await import('../src/db/apply-schema.js');
const { hashPassword } = await import('../src/utils/password.js');
const { buildBackup, writeBackup, inspectBackupFile, restoreBackup } = await import(
  '../src/lib/backup.js'
);

let server;
let base;
const ids = {};

function day(offset) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

// A tiny browser: keeps cookies, sends the CSRF token on writes.
function client() {
  const jar = new Map();

  async function call(path, { method = 'GET', body } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (jar.size) {
      headers.Cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const csrf = jar.get('cf_csrf');
    if (csrf && method !== 'GET') headers['X-CSRF-Token'] = csrf;

    const res = await fetch(`${base}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const pair = line.split(';')[0];
      const at = pair.indexOf('=');
      if (at > 0) jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }

  async function login(identifier, password) {
    const res = await call('/auth/login', { method: 'POST', body: { identifier, password } });
    assert.equal(res.status, 200, `login failed for ${identifier}: ${JSON.stringify(res.data)}`);
    return res.data;
  }

  return { call, login };
}

const admin = client();
const worker1 = client();
const worker2 = client();

before(async () => {
  try {
    await applySchema();
  } catch (err) {
    throw new Error(
      `Could not reach the test database (${process.env.DATABASE_URL}). ` +
        `Start PostgreSQL and create the database first. Original error: ${err.message}`
    );
  }

  await pool.query(
    `TRUNCATE users, clients, contracts, tasks, task_assignments, contract_assignments,
              task_feedback, notifications_log, app_notifications, audit_log, backup_runs
     RESTART IDENTITY CASCADE`
  );

  const adminHash = await hashPassword('Admin@12345');
  const workerHash = await hashPassword('Worker@12345');

  const { rows: adminRows } = await pool.query(
    `INSERT INTO users (name, username, email, password_hash, role)
     VALUES ('Test Admin', 'admin', 'admin@test.local', $1, 'admin') RETURNING id`,
    [adminHash]
  );
  const { rows: w1 } = await pool.query(
    `INSERT INTO users (name, username, password_hash, role)
     VALUES ('Worker One', 'worker1', $1, 'worker') RETURNING id`,
    [workerHash]
  );
  const { rows: w2 } = await pool.query(
    `INSERT INTO users (name, username, password_hash, role)
     VALUES ('Worker Two', 'worker2', $1, 'worker') RETURNING id`,
    [workerHash]
  );
  ids.admin = adminRows[0].id;
  ids.w1 = w1[0].id;
  ids.w2 = w2[0].id;

  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  await admin.login('admin', 'Admin@12345');
  await worker1.login('worker1', 'Worker@12345');
  await worker2.login('worker2', 'Worker@12345');
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('health reports the business timezone', async () => {
  const res = await admin.call('/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.db, 'ok');
  assert.equal(res.data.tz, 'UTC');
});

test('a worker cannot read the full admin contract payload', async () => {
  const created = await admin.call('/clients', {
    method: 'POST',
    body: { name: 'Acme Ltd', phone: '+971500000000', address: '12 Test Street' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  ids.client = created.data.client.id;

  const contract = await admin.call('/contracts', {
    method: 'POST',
    body: {
      clientId: ids.client,
      title: 'Office renovation',
      startDate: day(-1),
      dueDate: day(7),
      scheduledDate: day(0),
      assigneeIds: [ids.w1],
    },
  });
  assert.equal(contract.status, 201, JSON.stringify(contract.data));
  ids.contract = contract.data.contract.id;
  assert.equal(contract.data.contract.clientName, 'Acme Ltd');
  assert.equal(contract.data.contract.clientId, ids.client);

  const forbidden = await worker1.call(`/contracts/${ids.contract}`);
  assert.equal(forbidden.status, 403);
});

test('worker list is open by default, with counts', async () => {
  const res = await worker1.call('/me/work');
  assert.equal(res.status, 200);
  assert.equal(res.data.contracts.length, 1);
  assert.deepEqual(res.data.counts, { open: 1, done: 0, all: 1 });
});

test('today shows the planned job and its site details', async () => {
  const res = await worker1.call('/me/today');
  assert.equal(res.status, 200);
  assert.equal(res.data.date, day(0));
  assert.equal(res.data.planned.length, 1);
  assert.equal(res.data.planned[0].contractId, ids.contract);

  const detail = await worker1.call(`/me/work/${ids.contract}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.contract.client.address, '12 Test Street');
});

test('accepting work is written to the change log', async () => {
  const res = await worker1.call(`/me/contracts/${ids.contract}/accept`, { method: 'POST' });
  assert.equal(res.status, 200);
  assert.equal(res.data.contract.accepted, true);

  const audit = await admin.call('/audit?category=work&limit=50');
  assert.equal(audit.status, 200);
  assert.ok(audit.data.entries.some((e) => e.action === 'contract_accepted'));
});

test('a tick works, and lands in the change log', async () => {
  const task = await admin.call(`/contracts/${ids.contract}/tasks`, {
    method: 'POST',
    body: { title: 'Measure the rooms', dueDate: day(0), assigneeIds: [ids.w1] },
  });
  assert.equal(task.status, 201, JSON.stringify(task.data));
  ids.task = task.data.tasks[0].id;

  const tick = await worker1.call(`/me/tasks/${ids.task}`, {
    method: 'PATCH',
    body: { completed: true },
  });
  assert.equal(tick.status, 200);
  assert.equal(tick.data.tasks[0].completed, true);

  const audit = await admin.call('/audit?category=work&limit=50');
  assert.ok(audit.data.entries.some((e) => e.action === 'task_completed'));
});

test('a worker note stays private; an office note is shared', async () => {
  const assign = await admin.call(`/contracts/${ids.contract}/assignments`, {
    method: 'PUT',
    body: { userIds: [ids.w1, ids.w2], scheduledDate: day(0) },
  });
  assert.equal(assign.status, 200);

  const note = await worker1.call(`/me/contracts/${ids.contract}/feedback`, {
    method: 'POST',
    body: { message: 'The key is with the guard.' },
  });
  assert.equal(note.status, 201);
  assert.ok(note.data.feedback.some((f) => f.message === 'The key is with the guard.'));

  const otherWorker = await worker2.call(`/me/work/${ids.contract}`);
  assert.equal(otherWorker.status, 200);
  assert.ok(
    !otherWorker.data.feedback.some((f) => f.message === 'The key is with the guard.'),
    'another worker must not read a private note'
  );

  const officeNote = await admin.call(`/contracts/${ids.contract}/notes`, {
    method: 'POST',
    body: { message: 'Gate code changed to 4411.', visibleToCrew: true },
  });
  assert.equal(officeNote.status, 201);

  const seesOffice = await worker2.call(`/me/work/${ids.contract}`);
  assert.ok(seesOffice.data.feedback.some((f) => f.message === 'Gate code changed to 4411.'));
});

test('a closed contract takes no more work', async () => {
  const closed = await admin.call(`/contracts/${ids.contract}/close`, { method: 'POST' });
  assert.equal(closed.status, 200);

  // worker1 owns the task, so it reaches the closed-contract check.
  const refused = await worker1.call(`/me/tasks/${ids.task}`, {
    method: 'PATCH',
    body: { completed: true },
  });
  assert.equal(refused.status, 400);

  // A closed job is not on the crew's Today list any more.
  const today = await worker1.call('/me/today');
  assert.equal(today.status, 200);
  assert.ok(!today.data.planned.some((p) => p.contractId === ids.contract));
});

test('deleting a contract is undoable', async () => {
  const removed = await admin.call(`/contracts/${ids.contract}`, { method: 'DELETE' });
  assert.equal(removed.status, 200);

  const list = await admin.call('/contracts');
  assert.ok(!list.data.contracts.some((c) => c.id === ids.contract));

  const trash = await admin.call('/contracts/deleted');
  assert.ok(trash.data.contracts.some((c) => c.id === ids.contract));

  const back = await admin.call(`/contracts/${ids.contract}/restore`, { method: 'POST' });
  assert.equal(back.status, 200);

  const again = await admin.call('/contracts');
  assert.ok(again.data.contracts.some((c) => c.id === ids.contract));
});

test('deleting a work item is undoable', async () => {
  const task = await admin.call(`/contracts/${ids.contract}/tasks`, {
    method: 'POST',
    body: { title: 'Order tiles', dueDate: day(2), assigneeIds: [ids.w1] },
  });
  const taskId = task.data.tasks.at(-1).id;

  const removed = await admin.call(`/tasks/${taskId}`, { method: 'DELETE' });
  assert.equal(removed.status, 200);
  assert.ok(!removed.data.tasks.some((t) => t.id === taskId));

  const back = await admin.call(`/tasks/${taskId}/restore`, { method: 'POST' });
  assert.equal(back.status, 200);
  assert.ok(back.data.tasks.some((t) => t.id === taskId));
});

test('an inactive worker cannot be assigned', async () => {
  const { rows } = await pool.query(
    `INSERT INTO users (name, username, password_hash, role, is_active)
     VALUES ('Gone Worker', 'goneworker', $1, 'worker', FALSE) RETURNING id`,
    [await hashPassword('Worker@12345')]
  );
  const res = await admin.call('/contracts', {
    method: 'POST',
    body: {
      clientName: 'Inactive Co',
      title: 'Should not be assigned',
      dueDate: day(3),
      assigneeIds: [rows[0].id],
    },
  });
  assert.equal(res.status, 400);
});

test('renaming a client updates the name on its contracts', async () => {
  const created = await admin.call('/clients', {
    method: 'POST',
    body: { name: 'Old Name Co' },
  });
  assert.equal(created.status, 201);
  const contract = await admin.call('/contracts', {
    method: 'POST',
    body: { clientId: created.data.client.id, title: 'Rename check', dueDate: day(3) },
  });
  assert.equal(contract.status, 201);

  const renamed = await admin.call(`/clients/${created.data.client.id}`, {
    method: 'PATCH',
    body: { name: 'New Name Co' },
  });
  assert.equal(renamed.status, 200);

  const list = await admin.call('/contracts');
  const row = list.data.contracts.find((c) => c.id === contract.data.contract.id);
  assert.equal(row.clientName, 'New Name Co');
});

test('a deleted contract refuses edits', async () => {
  const created = await admin.call('/contracts', {
    method: 'POST',
    body: { clientName: 'Bin Co', title: 'Bin job', dueDate: day(3) },
  });
  const id = created.data.contract.id;
  await admin.call(`/contracts/${id}`, { method: 'DELETE' });

  const closed = await admin.call(`/contracts/${id}/close`, { method: 'POST' });
  assert.equal(closed.status, 404);

  const task = await admin.call(`/contracts/${id}/tasks`, {
    method: 'POST',
    body: { title: 'Hidden task', dueDate: day(1) },
  });
  assert.equal(task.status, 404);

  const back = await admin.call(`/contracts/${id}/restore`, { method: 'POST' });
  assert.equal(back.status, 200);
});

test('the last active admin cannot be deactivated', async () => {
  const res = await admin.call(`/users/${ids.admin}/deactivate`, { method: 'POST' });
  assert.equal(res.status, 400);
});

test('backup status is admin only', async () => {
  const status = await admin.call('/backups/status');
  assert.equal(status.status, 200);
  assert.equal(status.data.offsiteConfigured, false);

  const refused = await worker1.call('/backups/status');
  assert.equal(refused.status, 403);
});

test('a backup file can be inspected and restored, and ids keep working', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cf-backup-'));
  try {
    const file = await writeBackup(dir);
    const info = await inspectBackupFile(file.path);
    assert.ok(info.total > 0);
    assert.ok(info.counts.users >= 3);

    // Change something after the backup, restore, and check it went back.
    await pool.query(`INSERT INTO clients (name) VALUES ('Marker Client')`);
    await restoreBackup(file.path);

    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM clients WHERE name = 'Marker Client'`);
    assert.equal(rows[0].n, 0, 'restore puts the saved data back');

    const inserted = await pool.query(`INSERT INTO clients (name) VALUES ('After Restore') RETURNING id`);
    assert.ok(inserted.rows[0].id > 1, 'id sequence moves past the restored rows');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the API still answers after a restore', async () => {
  const res = await admin.call('/contracts');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.contracts));
});
