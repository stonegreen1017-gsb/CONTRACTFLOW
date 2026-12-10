// Applies schema.sql to the configured database. Used by `npm run migrate`
// and by the test setup, so both create exactly the same tables.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { pool } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));

export async function applySchema() {
  const sql = await readFile(join(here, 'schema.sql'), 'utf8');
  await pool.query(sql);
}

export { pool };
