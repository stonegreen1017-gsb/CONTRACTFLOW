import pg from 'pg';
import { config } from '../config.js';

const { Pool, types } = pg;

// DATE columns (OID 1082) come back as plain 'YYYY-MM-DD' strings. The default
// parser turns them into JS Date objects at the server's local midnight, which
// JSON-serialises as a UTC instant and can shift the day for a browser in a
// different timezone.
types.setTypeParser(1082, (value) => value);

// A single shared connection pool for the whole process.
export const pool = new Pool({
  connectionString: config.databaseUrl,
  // Managed providers (Supabase, Render, ...) require TLS. Local dev does not.
  ssl: config.isProd ? { rejectUnauthorized: config.dbSslRejectUnauthorized } : false,
  max: 10,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err);
});

export const query = (text, params) => pool.query(text, params);

// Run a set of statements inside a transaction and commit/rollback atomically.
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
