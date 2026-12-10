import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { asyncHandler, ApiError } from '../middleware/error.js';
import { CONTRACT_STATUS_SQL, checkInsideContract, localToday } from '../lib/serialize.js';
import { notifyLater } from '../lib/notifications.js';
import { notifyUserLater } from '../lib/app-notify.js';
import { config } from '../config.js';

export const calendarRouter = Router();

calendarRouter.use(requireAuth);

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD');


const rangeSchema = z.object({
  from: isoDay,
  to: isoDay,
  userId: z.coerce.number().int().positive().optional(),
});

// Everything the calendar needs for one month (or any date range):
//  - contracts planned for a worker on a day (contract_assignments.scheduled_date)
//  - tasks that fall due in the range
//  - work that is already late, whatever the range
// An admin sees the whole team (optionally one worker); a worker sees own work.
calendarRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const { from, to, userId } = rangeSchema.parse(req.query);
    if (from > to) throw new ApiError(400, 'The date range is backwards');

    const isAdmin = req.user.role === 'admin';
    const target = isAdmin ? userId ?? null : req.user.id;

    const contractParams = [from, to];
    let contractFilter = '';
    if (target) {
      contractParams.push(target);
      contractFilter = `AND ca.user_id = $${contractParams.length}`;
    }

    const { rows: contractRows } = await query(
      `SELECT ca.id AS assignment_id, ca.user_id, ca.scheduled_date, ca.accepted_at,
              c.id AS contract_id, c.title, c.client_name, c.start_date, c.due_date,
              ${CONTRACT_STATUS_SQL('c')} AS status,
              u.name AS worker_name,
              COALESCE((SELECT string_agg(w.name, ', ' ORDER BY w.name)
                          FROM contract_assignments ca2
                          JOIN users w ON w.id = ca2.user_id
                         WHERE ca2.contract_id = c.id), '') AS worker_names,
              COALESCE((SELECT COUNT(*) FROM tasks t
                         WHERE t.contract_id = c.id AND t.deleted_at IS NULL), 0)::int AS task_total,
              COALESCE((SELECT COUNT(*) FROM tasks t
                         WHERE t.contract_id = c.id AND t.deleted_at IS NULL
                           AND t.status = 'completed'), 0)::int AS task_done
         FROM contract_assignments ca
         JOIN contracts c ON c.id = ca.contract_id
         JOIN users u ON u.id = ca.user_id
        WHERE COALESCE(ca.scheduled_date, c.start_date, c.due_date) BETWEEN $1 AND $2
          AND c.deleted_at IS NULL
          ${contractFilter}
        ORDER BY COALESCE(ca.scheduled_date, c.start_date, c.due_date), c.title`,
      contractParams
    );

    const taskParams = [from, to];
    let taskFilter = '';
    if (target) {
      taskParams.push(target);
      taskFilter = `AND EXISTS (SELECT 1 FROM task_assignments ta
                                  WHERE ta.task_id = t.id AND ta.user_id = $${taskParams.length})`;
    }

    const { rows: taskRows } = await query(
      `SELECT t.id, t.title, t.due_date, t.status, t.contract_id,
              c.title AS contract_title, c.client_name
         FROM tasks t
         JOIN contracts c ON c.id = t.contract_id
        WHERE t.due_date BETWEEN $1 AND $2
          AND t.deleted_at IS NULL AND c.deleted_at IS NULL
          ${taskFilter}
        ORDER BY t.due_date, t.title`,
      taskParams
    );

    // Late work, regardless of the month being looked at.
    const overdueParams = [];
    let overdueFilter = '';
    if (target) {
      overdueParams.push(target);
      // A worker may hold only tasks on a contract, with no contract-level
      // assignment, so both ways of being on the job count here.
      overdueFilter = `AND (EXISTS (SELECT 1 FROM contract_assignments ca
                                      WHERE ca.contract_id = c.id AND ca.user_id = $1)
                           OR EXISTS (SELECT 1 FROM tasks t
                                        JOIN task_assignments ta ON ta.task_id = t.id
                                       WHERE t.contract_id = c.id AND ta.user_id = $1
                                         AND t.deleted_at IS NULL))`;
    }

    const { rows: overdueRows } = await query(
      `SELECT c.id AS contract_id, c.title, c.client_name, c.due_date,
              ${CONTRACT_STATUS_SQL('c')} AS status,
              COALESCE((SELECT COUNT(*) FROM tasks t
                         WHERE t.contract_id = c.id AND t.deleted_at IS NULL
                           AND t.status <> 'completed'), 0)::int AS open_tasks
         FROM contracts c
        WHERE c.deleted_at IS NULL
          AND ${CONTRACT_STATUS_SQL('c')} = 'overdue'
          ${overdueFilter}
        ORDER BY c.due_date NULLS LAST
        LIMIT 50`,
      overdueParams
    );

    const today = localToday();
    const events = [];

    for (const r of contractRows) {
      const date = r.scheduled_date || r.start_date || r.due_date;
      if (!date) continue;
      const total = Number(r.task_total);
      const done = Number(r.task_done);
      events.push({
        id: `contract-${r.contract_id}-${r.user_id}`,
        kind: 'contract',
        date: String(date).slice(0, 10),
        contractId: r.contract_id,
        title: r.title,
        clientName: r.client_name,
        status: r.status,
        scheduled: !!r.scheduled_date,
        startDate: r.start_date,
        dueDate: r.due_date,
        accepted: !!r.accepted_at,
        workers: r.worker_names ? r.worker_names.split(', ') : [r.worker_name],
        late: r.status !== 'completed' && String(date).slice(0, 10) < today,
        progress: {
          total,
          completed: done,
          percent: total === 0 ? 0 : Math.round((done / total) * 100),
        },
      });
    }

    for (const t of taskRows) {
      events.push({
        id: `task-${t.id}`,
        kind: 'task',
        date: String(t.due_date).slice(0, 10),
        taskId: t.id,
        contractId: t.contract_id,
        title: t.title,
        contractTitle: t.contract_title,
        clientName: t.client_name,
        status: t.status,
        late: t.status !== 'completed' && String(t.due_date).slice(0, 10) < today,
      });
    }

    events.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));

    res.json({
      from,
      to,
      today,
      events,
      overdue: overdueRows.map((r) => ({
        contractId: r.contract_id,
        title: r.title,
        clientName: r.client_name,
        dueDate: r.due_date,
        status: r.status,
        openTasks: r.open_tasks,
      })),
    });
  })
);

// Who is already busy on a given day? Used by the boss while picking a date,
// so a worker never gets two jobs planned on the same day by accident.
const conflictSchema = z.object({
  date: isoDay,
  userIds: z.string().optional(),
  excludeContractId: z.coerce.number().int().positive().optional(),
});

calendarRouter.get(
  '/conflicts',
  asyncHandler(async (req, res) => {
    const { date, userIds, excludeContractId } = conflictSchema.parse(req.query);

    let ids = (userIds || '')
      .split(',')
      .map((v) => parseInt(v, 10))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (req.user.role !== 'admin') ids = [req.user.id];

    if (!ids.length) return res.json({ date, workers: [] });

    const { rows } = await query(
      `WITH picked AS (SELECT unnest($2::int[]) AS user_id)
       SELECT u.id AS user_id, u.name,
         COALESCE((
           SELECT json_agg(json_build_object(
                    'id', c.id,
                    'title', c.title,
                    'clientName', c.client_name,
                    'status', ${CONTRACT_STATUS_SQL('c')}
                  ) ORDER BY c.title)
             FROM contract_assignments ca
             JOIN contracts c ON c.id = ca.contract_id
            WHERE ca.user_id = u.id
              AND ca.scheduled_date = $1::date
              AND c.deleted_at IS NULL
              AND ($3::int IS NULL OR c.id <> $3)
         ), '[]'::json) AS contracts,
         COALESCE((
           SELECT json_agg(json_build_object(
                    'id', t.id,
                    'title', t.title,
                    'contractId', t.contract_id,
                    'contractTitle', c2.title,
                    'status', t.status
                  ) ORDER BY t.title)
             FROM task_assignments ta
             JOIN tasks t ON t.id = ta.task_id
             JOIN contracts c2 ON c2.id = t.contract_id
            WHERE ta.user_id = u.id
              AND t.due_date = $1::date
              AND t.deleted_at IS NULL AND c2.deleted_at IS NULL
              AND t.status <> 'completed'
         ), '[]'::json) AS tasks
       FROM picked p
       JOIN users u ON u.id = p.user_id`,
      [date, ids, excludeContractId ?? null]
    );

    res.json({
      date,
      // How many works a worker may have planned on one day. The client only
      // raises the warning once this many are already planned.
      limit: config.workerDailyLimit,
      workers: rows.map((r) => ({
        userId: r.user_id,
        name: r.name,
        contracts: r.contracts || [],
        tasks: r.tasks || [],
        total: (r.contracts?.length || 0) + (r.tasks?.length || 0),
      })),
    });
  })
);

// ------------------------------------------------------------------
// Move one worker's planned day for one contract (admin only).
// Used by the boss from the "review the day" box when a worker is already at
// their daily limit and a less important job should go to a free day instead.
// ------------------------------------------------------------------
const rescheduleSchema = z.object({
  contractId: z.coerce.number().int().positive(),
  userId: z.coerce.number().int().positive(),
  date: isoDay,
});

calendarRouter.patch(
  '/assignments',
  requireRole('admin'),
  csrfProtect,
  asyncHandler(async (req, res) => {
    const { contractId, userId, date } = rescheduleSchema.parse(req.body);

    // A moved crew day must stay inside the contract's own window.
    const { rows: cRows } = await query(
      'SELECT start_date, due_date FROM contracts WHERE id = $1 AND deleted_at IS NULL',
      [contractId]
    );
    if (!cRows[0]) throw new ApiError(404, 'Contract not found');
    checkInsideContract(date, cRows[0].start_date, cRows[0].due_date);

    const { rows } = await query(
      `UPDATE contract_assignments ca
          SET scheduled_date = $3
         FROM contracts c
        WHERE ca.contract_id = $1
          AND ca.user_id = $2
          AND c.id = ca.contract_id
        RETURNING ca.id, c.title, c.client_name`,
      [contractId, userId, date]
    );
    const moved = rows[0];
    if (!moved) throw new ApiError(404, 'That work is not assigned to this worker');

    // Tell the worker their day changed: WhatsApp when it is on, and always in
    // the app's bell.
    notifyLater({
      userId,
      template: 'contract_assigned',
      relatedType: 'contract',
      relatedId: contractId,
      data: {
        contractTitle: moved.title,
        clientName: moved.client_name,
        scheduledDate: date,
      },
    });
    notifyUserLater({
      userId,
      kind: 'contract_updated',
      title: 'Your work day changed',
      body: `${moved.client_name} — ${moved.title} is now planned for ${date}.`,
      link: `/my-work/${contractId}`,
      relatedType: 'contract',
      relatedId: contractId,
    });

    res.json({ ok: true, contractId, userId, date });
  })
);
