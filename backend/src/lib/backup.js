// Full data backup: every table in the public schema, written as one gzipped
// JSON file. Runs daily in-process and can also be downloaded by an admin.
import { gzipSync, gunzipSync } from 'node:zlib';
import { mkdir, writeFile, readdir, unlink, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { query, pool } from '../db/index.js';
import { config } from '../config.js';

// How long to keep the nightly files on disk: two months.
const KEEP_DAYS = Number(process.env.BACKUP_KEEP_DAYS) || 62;

function quote(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

async function tableNames() {
  const { rows } = await query(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name`
  );
  return rows.map((r) => r.table_name);
}

// Reads the whole database into a plain object.
export async function buildBackup() {
  const names = await tableNames();
  const tables = {};
  const counts = {};
  for (const name of names) {
    const { rows } = await query(`SELECT * FROM ${quote(name)}`);
    tables[name] = rows;
    counts[name] = rows.length;
  }
  return { version: 1, createdAt: new Date().toISOString(), tables, counts };
}

// The stamp uses the office clock, so a file made at 13:57 in Dubai is not
// named 09:57 just because the server runs on UTC.
const stampFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: config.businessTz,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function backupStamp(date = new Date()) {
  const parts = stampFormatter
    .formatToParts(date)
    .reduce((acc, p) => (p.type === 'literal' ? acc : { ...acc, [p.type]: p.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}-${parts.hour}${parts.minute}${parts.second}`;
}

// The bytes we hand to a browser for download.
export async function backupFile() {
  const data = await buildBackup();
  return {
    name: `ContractFlow-backup-${backupStamp()}.json.gz`,
    body: gzipSync(Buffer.from(JSON.stringify(data))),
    counts: data.counts,
  };
}

// Writes a dated file into the backup folder and drops the oldest ones.
export async function writeBackup(dir = process.env.BACKUP_DIR || 'backups') {
  const file = await backupFile();
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, file.name), file.body);
  await pruneBackups(dir);
  return { ...file, path: join(dir, file.name) };
}

// Copies one backup file off the server. Any endpoint that accepts a plain
// HTTP PUT works (Supabase Storage object URL, an S3 gateway, your own server).
// Returns whether a copy was attempted, and how it went.
export async function uploadBackupFile(file) {
  if (!config.backupUploadUrl) {
    return { attempted: false, ok: false, offsite: 'not configured' };
  }
  const base = config.backupUploadUrl.replace(/\/+$/, '');
  const url = `${base}/${encodeURIComponent(file.name)}`;
  try {
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/gzip',
        ...(config.backupUploadToken
          ? { Authorization: `Bearer ${config.backupUploadToken}` }
          : {}),
      },
      body: file.body,
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`Upload failed (${res.status})${detail ? `: ${detail}` : ''}`);
    }
    return { attempted: true, ok: true, offsite: 'sent' };
  } catch (err) {
    return { attempted: true, ok: false, offsite: 'failed', error: String(err?.message || err) };
  }
}

// One full backup run: write the file, copy it off-site when configured, and
// record the result so the admin page can show what happened.
export async function runBackup(kind = 'manual') {
  const file = await backupFile();
  const rowsTotal = Object.values(file.counts).reduce((sum, n) => sum + Number(n || 0), 0);

  let localOk = false;
  let localError = null;
  let localPath = null;
  try {
    const dir = process.env.BACKUP_DIR || 'backups';
    await mkdir(dir, { recursive: true });
    localPath = join(dir, file.name);
    await writeFile(localPath, file.body);
    await pruneBackups(dir);
    localOk = true;
  } catch (err) {
    localError = String(err?.message || err);
  }

  const sent = await uploadBackupFile(file);

  try {
    await query(
      `INSERT INTO backup_runs
         (kind, file_name, bytes, rows_total, local_ok, offsite_ok, offsite, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        kind,
        file.name,
        file.body.length,
        rowsTotal,
        localOk,
        sent.ok,
        sent.offsite,
        sent.error || localError,
      ]
    );
  } catch (err) {
    console.error('[backup] could not record the run:', err?.message || err);
  }

  return { ...file, path: localPath, rowsTotal, localOk, localError, offsite: sent };
}

// The last few runs, for the admin backup card.
export async function latestBackupRuns(limit = 5) {
  const { rows } = await query(
    `SELECT id, kind, file_name, bytes, rows_total, local_ok, offsite_ok, offsite, error, created_at
       FROM backup_runs
      ORDER BY created_at DESC
      LIMIT $1`,
    [limit]
  );
  return rows.map((r) => ({
    id: String(r.id),
    kind: r.kind,
    fileName: r.file_name,
    bytes: r.bytes,
    rows: r.rows_total,
    localOk: r.local_ok,
    offsiteOk: r.offsite_ok,
    offsite: r.offsite,
    error: r.error,
    createdAt: r.created_at,
  }));
}

// Reads the date back out of a file name we made with backupStamp().
function stampDate(name) {
  const m = /^ContractFlow-backup-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})?\.json\.gz$/.exec(name);
  if (!m) return null;
  return new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6] || 0)
  );
}

// Drops files older than KEEP_DAYS so two months of history stays.
export async function pruneBackups(dir) {
  const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  const files = (await readdir(dir)).filter((f) => f.startsWith('ContractFlow-backup-'));
  let removed = 0;
  for (const f of files) {
    const when = stampDate(f);
    if (when && when.getTime() < cutoff) {
      await unlink(join(dir, f)).catch(() => {});
      removed += 1;
    }
  }
  return removed;
}

// Reads one backup file and reports what is inside, without touching the
// database. Good for checking a file you downloaded before you trust it.
export async function inspectBackupFile(path) {
  let data;
  try {
    data = JSON.parse(gunzipSync(await readFile(path)).toString('utf8'));
  } catch (err) {
    throw new Error(`Cannot read ${path} as a backup file (${err.message})`);
  }
  if (!data || typeof data !== 'object' || !data.tables) {
    throw new Error(`${path} has no data tables inside`);
  }
  const counts = {};
  let total = 0;
  for (const [name, rows] of Object.entries(data.tables)) {
    const n = Array.isArray(rows) ? rows.length : 0;
    counts[name] = n;
    total += n;
  }
  return { version: data.version, createdAt: data.createdAt, counts, total };
}

// Tables must go back parents-first: a notification needs its user, a task
// needs its contract. These helpers read the foreign keys and sort the tables.
async function foreignKeys(client) {
  const { rows } = await client.query(
    `SELECT conrelid::regclass::text AS child,
            confrelid::regclass::text AS parent,
            a.attname AS column
       FROM pg_constraint c
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f'
        AND c.connamespace = 'public'::regnamespace
        AND array_length(c.conkey, 1) = 1`
  );
  return rows;
}

function orderTables(names, fks) {
  const pending = new Set(names);
  const ordered = [];
  while (pending.size) {
    const ready = [...pending].filter(
      (t) => !fks.some((f) => f.child === t && f.parent !== t && pending.has(f.parent))
    );
    if (!ready.length) {
      // A circle between tables (unlikely here): keep the rest in name order.
      ordered.push(...pending);
      break;
    }
    for (const t of ready) {
      ordered.push(t);
      pending.delete(t);
    }
  }
  return ordered;
}

// Puts a backup file back into the database. Destructive: the tables in the
// file are emptied first, so only run it on purpose. Everything happens in one
// transaction: a failed restore leaves the database exactly as it was.
export async function restoreBackup(path) {
  const raw = await readFile(path);
  const data = JSON.parse(gunzipSync(raw).toString('utf8'));
  const names = Object.keys(data.tables).sort();
  const unknown = names.filter((n) => !/^[a-z0-9_]+$/.test(n));
  if (unknown.length) throw new Error(`Unexpected table names in backup: ${unknown.join(', ')}`);
  if (!names.length) throw new Error('The backup file has no tables');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const fks = (await foreignKeys(client)).filter(
      (f) => names.includes(f.child) && names.includes(f.parent)
    );
    const ordered = orderTables(names, fks);

    // Columns that point at the same table ("created by" on users) cannot be
    // filled while the rows are going in, so they are set afterwards.
    const selfColumns = new Map();
    for (const fk of fks) {
      if (fk.child !== fk.parent) continue;
      if (!selfColumns.has(fk.child)) selfColumns.set(fk.child, []);
      selfColumns.get(fk.child).push(fk.column);
    }

    await client.query(`TRUNCATE ${names.map(quote).join(', ')} RESTART IDENTITY CASCADE`);

    const restored = {};
    const deferred = [];
    for (const name of ordered) {
      const rows = data.tables[name] || [];
      const self = selfColumns.get(name) || [];
      for (const row of rows) {
        const cols = Object.keys(row);
        if (!cols.length) continue;
        const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
        await client.query(
          `INSERT INTO ${quote(name)} (${cols.map(quote).join(', ')}) VALUES (${placeholders})`,
          cols.map((c) => (self.includes(c) ? null : row[c]))
        );
        if (self.some((c) => row[c] !== null && row[c] !== undefined)) {
          deferred.push({ name, id: row.id, row, self });
        }
      }
      restored[name] = rows.length;
    }

    for (const item of deferred) {
      if (item.id === undefined || item.id === null) continue;
      for (const col of item.self) {
        if (item.row[col] === null || item.row[col] === undefined) continue;
        await client.query(`UPDATE ${quote(item.name)} SET ${quote(col)} = $1 WHERE id = $2`, [
          item.row[col],
          item.id,
        ]);
      }
    }

    // Restoring explicit ids leaves each id sequence at 1, so the next insert
    // would collide. Move every sequence past the restored rows.
    for (const name of ordered) {
      const { rows: seqRows } = await client.query('SELECT pg_get_serial_sequence($1, $2) AS seq', [
        name,
        'id',
      ]);
      const seq = seqRows[0]?.seq;
      if (!seq) continue;
      await client.query(
        `SELECT setval($1, COALESCE((SELECT MAX(id) FROM ${quote(name)}), 1),
                       (SELECT MAX(id) FROM ${quote(name)}) IS NOT NULL)`,
        [seq]
      );
    }

    await client.query('COMMIT');
    return restored;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
