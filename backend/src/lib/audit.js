import { query } from '../db/index.js';

// Writes one line to the change log. This never throws: a problem with the log
// must not break the action the user asked for.
export async function writeAudit({
  userId = null,
  actorName = null,
  actorRole = null,
  action,
  targetType = null,
  targetId = null,
  summary,
  details = null,
  ip = null,
}) {
  try {
    await query(
      `INSERT INTO audit_log
         (user_id, actor_name, actor_role, action, target_type, target_id, summary, details, ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [userId, actorName, actorRole, action, targetType, targetId, summary, details, ip]
    );
  } catch (err) {
    console.error('Could not write the change log:', err.message);
  }
}

// Same as writeAudit, but takes the signed-in user from the request.
export function logAudit(req, entry) {
  return writeAudit({
    userId: req.user?.id ?? null,
    actorName: req.user?.name ?? null,
    actorRole: req.user?.role ?? null,
    ip: req.ip || null,
    ...entry,
  });
}
