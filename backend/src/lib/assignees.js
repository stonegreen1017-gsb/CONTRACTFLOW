// Assignments may only point at an active worker. Without this check an admin
// form that still shows a deactivated account could put work on someone who
// can no longer sign in.
import { query } from '../db/index.js';
import { ApiError } from '../middleware/error.js';

export async function assertActiveWorkers(userIds) {
  const ids = [...new Set((userIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return;

  const { rows } = await query(
    `SELECT id FROM users
      WHERE id = ANY($1::int[]) AND role = 'worker' AND is_active = TRUE`,
    [ids]
  );
  if (rows.length !== ids.length) {
    throw new ApiError(400, 'One or more selected workers are not active.');
  }
}
