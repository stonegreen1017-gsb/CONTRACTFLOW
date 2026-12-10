import { Router } from 'express';
import { query } from '../db/index.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/error.js';

export const auditRouter = Router();

// The change log is for the office only.
auditRouter.use(requireAuth, requireRole('admin'));

// Groups the log by the part of the app that changed.
const CATEGORY_ACTIONS = {
  signin: ['login', 'login_failed', 'logout'],
  account: ['password_changed'],
  user: ['user_created', 'user_updated', 'user_deactivated', 'user_activated'],
  contract: [
    'contract_created',
    'contract_updated',
    'contract_closed',
    'contract_reopened',
    'contract_deleted',
    'contract_restored',
    'contract_assignments_changed',
  ],
  task: [
    'task_created',
    'task_updated',
    'task_deleted',
    'task_restored',
    'task_assignments_changed',
  ],
  // What the crew did with the work, and the notes on it.
  work: [
    'task_completed',
    'task_reopened',
    'contract_accepted',
    'contract_completed',
    'note_added',
  ],
  client: ['client_created', 'client_updated', 'client_deleted', 'clients_imported'],
  backup: ['backup_downloaded', 'backup_sent'],
};

function number(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

// GET /api/audit?category=contract&limit=200&offset=0
// Newest first. `category` is optional; without it every kind of change shows.
auditRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const category = String(req.query.category || '');
    const actions = CATEGORY_ACTIONS[category] || null;
    const limit = number(req.query.limit, 200, 1, 500);
    const offset = number(req.query.offset, 0, 0, 100000);

    const where = actions ? 'WHERE action = ANY($1::text[])' : '';
    const listParams = actions ? [actions, limit, offset] : [limit, offset];
    const limitParam = `$${listParams.length - 1}`;
    const offsetParam = `$${listParams.length}`;

    const { rows } = await query(
      `SELECT id, user_id, actor_name, actor_role, action, target_type, target_id,
              summary, details, ip, created_at
         FROM audit_log
         ${where}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limitParam} OFFSET ${offsetParam}`,
      listParams
    );

    const { rows: countRows } = await query(
      `SELECT COUNT(*)::int AS total FROM audit_log ${actions ? 'WHERE action = ANY($1::text[])' : ''}`,
      actions ? [actions] : []
    );

    res.json({
      entries: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        actorName: r.actor_name,
        actorRole: r.actor_role,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        summary: r.summary,
        details: r.details,
        ip: r.ip,
        createdAt: r.created_at,
      })),
      total: countRows[0]?.total ?? 0,
      limit,
      offset,
    });
  })
);
