import { Router } from 'express';
import { query } from '../db/index.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/error.js';
import { CONTRACT_STATUS_SQL, TODAY_SQL } from '../lib/serialize.js';

export const dashboardRouter = Router();

// Everything here is admin-only.
dashboardRouter.use(requireAuth, requireRole('admin'));

// Aggregated overview: contract/task/worker counts + what needs attention.
dashboardRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const [contractCounts, taskCounts, workerCounts, upcoming, recentFeedback] = await Promise.all([
      // Contracts are grouped by their *effective* status (dates and task
      // progress included), not by the stored snapshot.
      query(
        `SELECT status, COUNT(*)::int AS n
           FROM (SELECT ${CONTRACT_STATUS_SQL('c')} AS status FROM contracts c
                  WHERE c.deleted_at IS NULL) agg
          GROUP BY status`
      ),
      // Overdue is computed from the due date, because the stored task status
      // only changes when somebody edits the task.
      query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
                COUNT(*) FILTER (WHERE status <> 'completed'
                                   AND due_date IS NOT NULL
                                   AND due_date < ${TODAY_SQL})::int AS overdue
           FROM tasks WHERE deleted_at IS NULL`
      ),
      query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE is_active)::int AS active
           FROM users WHERE role = 'worker'`
      ),
      query(
        `SELECT s.*
           FROM (
             SELECT c.id, c.title, c.client_name, c.due_date, c.created_at,
                    ${CONTRACT_STATUS_SQL('c')} AS status
               FROM contracts c
              WHERE c.deleted_at IS NULL
           ) s
          WHERE s.status <> 'completed'
          ORDER BY s.due_date NULLS LAST, s.created_at DESC
          LIMIT 5`
      ),
      query(
        `SELECT f.id, f.message, f.created_at, u.name AS author_name,
                c.id AS contract_id, c.title AS contract_title
           FROM task_feedback f
           JOIN users u ON u.id = f.user_id
           JOIN contracts c ON c.id = f.contract_id AND c.deleted_at IS NULL
          ORDER BY f.created_at DESC
          LIMIT 5`
      ),
    ]);

    const contracts = { total: 0, pending: 0, in_progress: 0, completed: 0, overdue: 0 };
    for (const r of contractCounts.rows) {
      contracts[r.status] = r.n;
      contracts.total += r.n;
    }

    const t = taskCounts.rows[0];
    const w = workerCounts.rows[0];

    res.json({
      contracts,
      tasks: { total: t.total, completed: t.completed, open: t.total - t.completed, overdue: t.overdue },
      workers: { total: w.total, active: w.active },
      needsAttention: upcoming.rows.map((r) => ({
        id: r.id,
        title: r.title,
        clientName: r.client_name,
        dueDate: r.due_date,
        status: r.status,
      })),
      recentFeedback: recentFeedback.rows.map((f) => ({
        id: f.id,
        message: f.message,
        createdAt: f.created_at,
        authorName: f.author_name,
        contractId: f.contract_id,
        contractTitle: f.contract_title,
      })),
    });
  })
);
