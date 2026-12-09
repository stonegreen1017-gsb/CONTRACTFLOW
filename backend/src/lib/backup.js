// Full data backup: every table in the public schema, written as one gzipped
// JSON file. Runs daily in-process and can also be downloaded by an admin.
import { gzipSync, gunzipSync } from 'node:zlib';
import { mkdir, writeFile, readdir, unlink, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { query } from '../db/index.js';

// How many daily files to keep on disk when the host keeps a disk.
const KEEP = 14;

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

export function backupStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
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

async function pruneBackups(dir) {
  const files = (await readdir(dir)).filter((f) => f.startsWith('ContractFlow-backup-')).sort();
  const extra = files.slice(0, Math.max(0, files.length - KEEP));
  for (const f of extra) await unlink(join(dir, f)).catch(() => {});
}

// Puts a backup file back into the database. Destructive: the tables in the
// file are emptied first, so only run it on purpose.
export async function restoreBackup(path) {
  const raw = await readFile(path);
  const data = JSON.parse(gunzipSync(raw).toString('utf8'));
  const names = Object.keys(data.tables);
  const unknown = names.filter((n) => !/^[a-z0-9_]+$/.test(n));
  if (unknown.length) throw new Error(`Unexpected table names in backup: ${unknown.join(', ')}`);

  await query(`TRUNCATE ${names.map(quote).join(', ')} RESTART IDENTITY CASCADE`);

  const restored = {};
  for (const name of names) {
    const rows = data.tables[name] || [];
    for (const row of rows) {
      const cols = Object.keys(row);
      if (!cols.length) continue;
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
      await query(
        `INSERT INTO ${quote(name)} (${cols.map(quote).join(', ')}) VALUES (${placeholders})`,
        cols.map((c) => row[c])
      );
    }
    restored[name] = rows.length;
  }
  return restored;
}
