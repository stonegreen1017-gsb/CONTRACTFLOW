import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { asyncHandler, ApiError } from '../middleware/error.js';
import {
  publicUser,
  EFFECTIVE_STATUS_SQL,
  CONTRACT_STATUS_SQL,
  TODAY_SQL,
  localToday,
} from '../lib/serialize.js';
import { refreshTaskStatus, refreshContractStatus } from '../lib/progress.js';
import { notifyAdminsLater } from '../lib/notifications.js';
import { notifyAdminsLater as notifyAdminsInAppLater, shortText } from '../lib/app-notify.js';
import { parseId } from '../lib/params.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { logAudit } from '../lib/audit.js';

export const meRouter = Router();

meRouter.use(requireAuth);

// Current signed-in user. The timezone comes along so the phone can mark work
// overdue on the office clock, not on the phone's own clock.
meRouter.get('/', (req, res) => {
  res.json({ user: publicUser(req.user), tz: config.businessTz });
});

// Change your own password. The current one is required, and every older
// session is ended because the account's session version goes up.
const passwordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password'),
  newPassword: z.string().min(8, 'The new password must be at least 8 characters').max(200),
});

meRouter.patch(
  '/password',
  csrfProtect,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = passwordSchema.parse(req.body);
    const user = req.user;

    if (!(await verifyPassword(currentPassword, user.password_hash))) {
      throw new ApiError(400, 'Your current password is not correct');
    }
    if (await verifyPassword(newPassword, user.password_hash)) {
      throw new ApiError(400, 'The new password must be different from the current one');
    }

    const passwordHash = await hashPassword(newPassword);
    await query(
      `UPDATE users
          SET password_hash = $2,
              token_version = token_version + 1,
              updated_at = now()
        WHERE id = $1`,
      [user.id, passwordHash]
    );

    await logAudit(req, {
      action: 'password_changed',
      targetType: 'user',
      targetId: user.id,
      summary: 'Changed their own password',
    });

    // The cookie in this browser no longer matches the account, so clear it.
    res.clearCookie(config.cookieName, { path: '/' });
    res.clearCookie(config.csrfCookieName, { path: '/' });
    res.json({ ok: true, signedOut: true });
  })
);

// A worker's own work: contracts they are assigned to (directly, or via a
// task), with only their own task numbers. Sorted by due date so the most
// urgent work is first. Contracts assigned at the contract level appear even
// before any tasks exist, so the worker can accept them.
meRouter.get(
  '/work',
  asyncHandler(async (req, res) => {
    const userId = req.user.id;
    // Open work is the default. "Done" is the archive, so a worker does not
    // scroll past months of finished jobs to find today's.
    const wanted = ['open', 'done', 'all'].includes(String(req.query.status))
      ? String(req.query.status)
      : 'open';

    const { rows } = await query(
      `SELECT
          c.id, c.client_name, c.title, c.description, c.start_date, c.due_date,
          ${CONTRACT_STATUS_SQL('c')} AS effective_status,
          ca.accepted_at,
          ca.scheduled_date,
          (ca.id IS NOT NULL) AS is_contract_assigned,
          (c.status_override IS NOT NULL) AS manually_closed,
          (SELECT COUNT(*) FROM tasks t
             JOIN task_assignments a ON a.task_id = t.id
            WHERE t.contract_id = c.id AND a.user_id = $1 AND t.deleted_at IS NULL)::int AS my_task_count,
          (SELECT COUNT(*) FROM tasks t
             JOIN task_assignments a ON a.task_id = t.id
            WHERE t.contract_id = c.id AND a.user_id = $1 AND t.deleted_at IS NULL AND a.is_completed)::int AS my_done_count,
          (SELECT COUNT(*) FROM tasks t
             JOIN task_assignments a ON a.task_id = t.id
            WHERE t.contract_id = c.id AND a.user_id = $1 AND t.deleted_at IS NULL
              AND t.due_date < ${TODAY_SQL} AND NOT a.is_completed)::int AS my_overdue_count,
          (SELECT MIN(t.due_date) FROM tasks t
             JOIN task_assignments a ON a.task_id = t.id
            WHERE t.contract_id = c.id AND a.user_id = $1
              AND t.deleted_at IS NULL AND NOT a.is_completed) AS next_due
        FROM contracts c
        LEFT JOIN contract_assignments ca ON ca.contract_id = c.id AND ca.user_id = $1
       WHERE c.deleted_at IS NULL
         AND c.id IN (
         SELECT contract_id FROM contract_assignments WHERE user_id = $1
         UNION
         SELECT t.contract_id FROM tasks t
           JOIN task_assignments a ON a.task_id = t.id
          WHERE a.user_id = $1 AND t.deleted_at IS NULL)
       ORDER BY c.due_date NULLS LAST, c.created_at DESC`,
      [userId]
    );

    const contracts = rows.map((r) => ({
      id: r.id,
      clientName: r.client_name,
      title: r.title,
      description: r.description,
      startDate: r.start_date,
      dueDate: r.due_date,
      nextDue: r.next_due,
      status: r.effective_status,
      isContractAssigned: r.is_contract_assigned,
      accepted: !!r.accepted_at,
      acceptedAt: r.accepted_at,
      scheduledDate: r.scheduled_date || null,
      manuallyClosed: !!r.manually_closed,
      myTasks: r.my_task_count,
      myDone: r.my_done_count,
      myOverdue: r.my_overdue_count,
      progress: {
        total: r.my_task_count,
        completed: r.my_done_count,
        percent: r.my_task_count === 0 ? 0 : Math.round((r.my_done_count / r.my_task_count) * 100),
      },
    }));

    const done = contracts.filter((c) => c.status === 'completed').length;
    const open = contracts.length - done;
    const visible = wanted === 'all' ? contracts : contracts.filter((c) => (wanted === 'done' ? c.status === 'completed' : c.status !== 'completed'));

    res.json({ contracts: visible, counts: { open, done, all: contracts.length } });
  })
);

// ------------------------------------------------------------------
// "Today": the one screen a worker opens in the morning. It needs no message
// and no notification: today's planned jobs, what is late, and what is next.
// ------------------------------------------------------------------
function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

meRouter.get(
  '/today',
  asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const today = localToday();
    const tomorrow = addDays(today, 1);

    const [plannedRows, taskRows] = await Promise.all([
      query(
        `SELECT c.id, c.title, c.client_name, c.due_date, ca.accepted_at, ca.scheduled_date,
                ${CONTRACT_STATUS_SQL('c')} AS status,
                (SELECT COUNT(*) FROM tasks t
                   JOIN task_assignments a ON a.task_id = t.id
                  WHERE t.contract_id = c.id AND a.user_id = $1 AND t.deleted_at IS NULL)::int AS my_tasks,
                (SELECT COUNT(*) FROM tasks t
                   JOIN task_assignments a ON a.task_id = t.id
                  WHERE t.contract_id = c.id AND a.user_id = $1 AND t.deleted_at IS NULL
                    AND a.is_completed)::int AS my_done
           FROM contract_assignments ca
           JOIN contracts c ON c.id = ca.contract_id
          WHERE ca.user_id = $1
            AND ca.scheduled_date = $2
            AND c.deleted_at IS NULL
            AND c.status_override IS NULL
          ORDER BY c.title`,
        [userId, today]
      ),
      query(
        `SELECT t.id, t.title, t.due_date, t.contract_id,
                c.title AS contract_title, c.client_name
           FROM tasks t
           JOIN contracts c ON c.id = t.contract_id
           JOIN task_assignments a ON a.task_id = t.id AND a.user_id = $1
          WHERE a.is_completed = FALSE
            AND t.deleted_at IS NULL
            AND c.deleted_at IS NULL
            AND c.status_override IS NULL
            AND t.due_date IS NOT NULL
            AND t.due_date <= $2
          ORDER BY t.due_date, t.title`,
        [userId, tomorrow]
      ),
    ]);

    const toItem = (t) => ({
      taskId: t.id,
      title: t.title,
      dueDate: t.due_date,
      contractId: t.contract_id,
      contractTitle: t.contract_title,
      clientName: t.client_name,
    });

    const late = [];
    const dueToday = [];
    const dueTomorrow = [];
    for (const t of taskRows.rows) {
      const day = String(t.due_date).slice(0, 10);
      if (day < today) late.push(toItem(t));
      else if (day === today) dueToday.push(toItem(t));
      else if (day === tomorrow) dueTomorrow.push(toItem(t));
    }

    res.json({
      date: today,
      tomorrow,
      planned: plannedRows.rows.map((r) => ({
        contractId: r.id,
        title: r.title,
        clientName: r.client_name,
        dueDate: r.due_date,
        status: r.status,
        scheduledDate: r.scheduled_date,
        accepted: !!r.accepted_at,
        myTasks: r.my_tasks,
        myDone: r.my_done,
      })),
      late,
      dueToday,
      dueTomorrow,
    });
  })
);

// ------------------------------------------------------------------
// Worker checklist + feedback
// ------------------------------------------------------------------

// A worker may only touch contracts they are assigned to, either directly
// (contract-level assignment) or through one of their tasks.
async function assertAssigned(userId, contractId) {
  const { rows: cRows } = await query(
    `SELECT c.*, ${CONTRACT_STATUS_SQL('c')} AS effective_status,
            cl.phone AS client_phone, cl.email AS client_email, cl.address AS client_address
       FROM contracts c
       LEFT JOIN clients cl ON cl.id = c.client_id
      WHERE c.id = $1 AND c.deleted_at IS NULL`,
    [contractId]
  );
  const contract = cRows[0];
  if (!contract) throw new ApiError(404, 'Contract not found');

  const { rows: aRows } = await query(
    `SELECT 1 FROM tasks t
       JOIN task_assignments a ON a.task_id = t.id
      WHERE t.contract_id = $1 AND a.user_id = $2 AND t.deleted_at IS NULL
      LIMIT 1`,
    [contractId, userId]
  );

  const { rows: caRows } = await query(
    `SELECT accepted_at, scheduled_date FROM contract_assignments
      WHERE contract_id = $1 AND user_id = $2`,
    [contractId, userId]
  );

  if (!aRows.length && !caRows.length) {
    throw new ApiError(403, 'This contract is not assigned to you');
  }

  contract.is_contract_assigned = caRows.length > 0;
  contract.accepted_at = caRows[0]?.accepted_at ?? null;
  contract.scheduled_date = caRows[0]?.scheduled_date ?? null;
  return contract;
}

// A contract the office closed by hand takes no more work from the crew: the
// worker page says so, and the API must agree. Notes stay open, because a note
// is a message, not work.
function assertNotClosed(contract) {
  if (contract && contract.status_override) {
    throw new ApiError(400, 'This contract was closed by the office.');
  }
}

// Builds the worker-facing view of one contract: only their own tasks
// (with their own tick state) plus every note left on the contract.
async function loadWorkerDetail(userId, contractId) {
  const contract = await assertAssigned(userId, contractId);

  const { rows: taskRows } = await query(
    `SELECT t.id, t.title, t.description, t.due_date, t.sort_order,
            ${EFFECTIVE_STATUS_SQL('t')} AS effective_status,
            a.is_completed AS my_completed, a.completed_at AS my_completed_at
       FROM tasks t
       JOIN task_assignments a ON a.task_id = t.id AND a.user_id = $2
      WHERE t.contract_id = $1 AND t.deleted_at IS NULL
      ORDER BY t.sort_order, t.id`,
    [contractId, userId]
  );

  // A worker reads crew notes and their own notes. Another worker's private
  // note stays between that worker and the office.
  const { rows: feedbackRows } = await query(
    `SELECT f.id, f.task_id, f.message, f.visibility, f.created_at,
            u.id AS user_id, u.name AS author_name, u.role AS author_role
       FROM task_feedback f
       JOIN users u ON u.id = f.user_id
      WHERE f.contract_id = $1
        AND (f.visibility = 'all' OR f.user_id = $2)
      ORDER BY f.created_at DESC`,
    [contractId, userId]
  );

  const total = taskRows.length;
  const done = taskRows.filter((t) => t.my_completed).length;

  return {
    contract: {
      id: contract.id,
      clientName: contract.client_name,
      title: contract.title,
      description: contract.description,
      startDate: contract.start_date,
      dueDate: contract.due_date,
      status: contract.effective_status,
      contractAssigned: contract.is_contract_assigned,
      scheduledDate: contract.scheduled_date || null,
      manuallyClosed: !!contract.status_override,
      accepted: !!contract.accepted_at,
      acceptedAt: contract.accepted_at,
      // Site details, so the crew can find the place and call the client.
      client: {
        name: contract.client_name,
        phone: contract.client_phone || null,
        email: contract.client_email || null,
        address: contract.client_address || null,
      },
    },
    tasks: taskRows.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      dueDate: t.due_date,
      status: t.effective_status,
      completed: t.my_completed,
      completedAt: t.my_completed_at,
    })),
    feedback: feedbackRows.map((f) => ({
      id: f.id,
      taskId: f.task_id,
      message: f.message,
      visibility: f.visibility,
      authorId: f.user_id,
      authorName: f.author_name,
      authorRole: f.author_role,
      isOwn: f.user_id === userId,
      createdAt: f.created_at,
    })),
    progress: {
      total,
      completed: done,
      percent: total === 0 ? 0 : Math.round((done / total) * 100),
    },
  };
}

// Worker's detail for one contract.
meRouter.get(
  '/work/:contractId',
  asyncHandler(async (req, res) => {
    const contractId = parseId(req.params.contractId, 'Contract');
    res.json(await loadWorkerDetail(req.user.id, contractId));
  })
);

// Worker accepts the contract they have been assigned to. The admin sees
// this as a green tick on the contract.
meRouter.post(
  '/contracts/:contractId/accept',
  csrfProtect,
  asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const contractId = parseId(req.params.contractId, 'Contract');

    const contract = await assertAssigned(userId, contractId);
    if (!contract.is_contract_assigned) {
      throw new ApiError(400, 'You are not assigned to this contract');
    }
    assertNotClosed(contract);

    await query(
      `UPDATE contract_assignments
          SET accepted_at = COALESCE(accepted_at, now())
        WHERE contract_id = $1 AND user_id = $2`,
      [contractId, userId]
    );

    await logAudit(req, {
      action: 'contract_accepted',
      targetType: 'contract',
      targetId: contractId,
      summary: `Accepted contract "${contract.title}" (${contract.client_name})`,
    });

    // Tell the boss the worker accepted the work.
    notifyAdminsLater({
      template: 'contract_accepted',
      relatedType: 'contract',
      relatedId: contract.id,
      data: {
        workerName: req.user.name,
        contractTitle: contract.title,
        clientName: contract.client_name,
      },
    });
    notifyAdminsInAppLater({
      kind: 'contract_accepted',
      title: 'Work accepted',
      body: `${req.user.name} accepted "${contract.title}" (${contract.client_name})`,
      link: `/admin/contracts/${contractId}`,
      relatedType: 'contract',
      relatedId: contractId,
    });

    res.json(await loadWorkerDetail(userId, contractId));
  })
);

// Tick / untick one of the worker's own tasks.
const tickSchema = z.object({ completed: z.boolean() });

meRouter.patch(
  '/tasks/:taskId',
  csrfProtect,
  asyncHandler(async (req, res) => {
    const { completed } = tickSchema.parse(req.body);
    const userId = req.user.id;
    const taskId = parseId(req.params.taskId, 'Task');

    const { rows } = await query(
      `SELECT t.id, t.contract_id, t.title, c.status_override,
              c.title AS contract_title, c.client_name
         FROM tasks t
         JOIN contracts c ON c.id = t.contract_id
         JOIN task_assignments a ON a.task_id = t.id AND a.user_id = $2
        WHERE t.id = $1 AND t.deleted_at IS NULL AND c.deleted_at IS NULL`,
      [taskId, userId]
    );
    const row = rows[0];
    if (!row) throw new ApiError(404, 'Task not found in your checklist');
    assertNotClosed(row);

    await query(
      `UPDATE task_assignments
          SET is_completed = $3,
              completed_at = CASE WHEN $3 THEN COALESCE(completed_at, now()) ELSE NULL END
        WHERE task_id = $1 AND user_id = $2`,
      [row.id, userId, completed]
    );

    await refreshTaskStatus(row.id);
    await refreshContractStatus(row.contract_id, userId);

    // The change log keeps the crew's actions too, so a client dispute can be
    // answered with "who ticked what, and when".
    await logAudit(req, {
      action: completed ? 'task_completed' : 'task_reopened',
      targetType: 'task',
      targetId: row.id,
      summary: `${completed ? 'Ticked' : 'Unticked'} "${row.title}" on "${row.contract_title}"`,
    });

    // Tell the boss when a task gets ticked off.
    if (completed) {
      // How much work is left on the whole contract (not just this worker's),
      // because the message the boss receives says "on this contract".
      const { rows: remRows } = await query(
        `SELECT COUNT(*)::int AS remaining
           FROM task_assignments a
           JOIN tasks t ON t.id = a.task_id
          WHERE t.contract_id = $1 AND a.is_completed = FALSE`,
        [row.contract_id]
      );
      notifyAdminsLater({
        template: 'task_completed',
        relatedType: 'task',
        relatedId: row.id,
        data: {
          workerName: req.user.name,
          taskTitle: row.title,
          contractTitle: row.contract_title,
          clientName: row.client_name,
          remaining: remRows[0]?.remaining ?? 0,
        },
      });
      const remaining = remRows[0]?.remaining ?? 0;
      notifyAdminsInAppLater({
        kind: 'task_completed',
        title: `${req.user.name} finished a task`,
        body: `"${row.title}" on ${row.contract_title} (${row.client_name}) · ${remaining} left`,
        link: `/admin/contracts/${row.contract_id}`,
        relatedType: 'task',
        relatedId: row.id,
      });
    }

    res.json(await loadWorkerDetail(userId, row.contract_id));
  })
);

// Leave a note on a task (taskId given) or on the whole contract (taskId null).
const feedbackSchema = z.object({
  message: z.string().trim().min(1, 'Write a note first').max(2000, 'Note is too long'),
  taskId: z.number().int().positive().nullish(),
});

meRouter.post(
  '/contracts/:contractId/feedback',
  csrfProtect,
  asyncHandler(async (req, res) => {
    const { message, taskId } = feedbackSchema.parse(req.body);
    const userId = req.user.id;
    const contractId = parseId(req.params.contractId, 'Contract');

    const contract = await assertAssigned(userId, contractId);

    if (taskId) {
      // A worker can only comment on tasks that are in their own checklist.
      const { rows } = await query(
        `SELECT 1 FROM tasks t
           JOIN task_assignments a ON a.task_id = t.id AND a.user_id = $2
          WHERE t.id = $1 AND t.contract_id = $3 AND t.deleted_at IS NULL`,
        [taskId, userId, contractId]
      );
      if (!rows.length) throw new ApiError(404, 'Task not found in your checklist');
    }

    // A worker's note is for the office, not for the rest of the crew.
    await query(
      `INSERT INTO task_feedback (contract_id, task_id, user_id, message, visibility)
       VALUES ($1, $2, $3, $4, 'office')`,
      [contractId, taskId || null, userId, message]
    );

    await logAudit(req, {
      action: 'note_added',
      targetType: 'contract',
      targetId: contractId,
      summary: `Left a note on "${contract.title}"`,
    });

    // Let the boss know a note came in.
    notifyAdminsLater({
      template: 'feedback_received',
      relatedType: 'contract',
      relatedId: contract.id,
      data: {
        workerName: req.user.name,
        message,
        contractTitle: contract.title,
        clientName: contract.client_name,
      },
    });
    notifyAdminsInAppLater({
      kind: 'feedback_received',
      title: `${req.user.name} left a note`,
      body: `${shortText(message)} — ${contract.title}`,
      link: `/admin/contracts/${contractId}`,
      relatedType: 'contract',
      relatedId: contractId,
    });

    res.status(201).json(await loadWorkerDetail(userId, contractId));
  })
);

// "Mark contract done" - ticks all of this worker's remaining tasks at once.
// The contract itself flips to completed automatically once everyone is done.
meRouter.post(
  '/contracts/:contractId/complete',
  csrfProtect,
  asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const contractId = parseId(req.params.contractId, 'Contract');

    const contract = await assertAssigned(userId, contractId);
    assertNotClosed(contract);

    await query(
      `UPDATE task_assignments a
          SET is_completed = TRUE,
              completed_at = COALESCE(a.completed_at, now())
         FROM tasks t
        WHERE a.task_id = t.id
          AND t.contract_id = $1
          AND a.user_id = $2
          AND a.is_completed = FALSE`,
      [contractId, userId]
    );

    const { rows: taskRows } = await query(
      'SELECT id FROM tasks WHERE contract_id = $1 AND deleted_at IS NULL',
      [contractId]
    );
    for (const t of taskRows) await refreshTaskStatus(t.id);
    await refreshContractStatus(contractId, userId);

    await logAudit(req, {
      action: 'contract_completed',
      targetType: 'contract',
      targetId: contractId,
      summary: `Marked their part of "${contract.title}" done`,
    });

    // Let the boss know the worker finished their part.
    notifyAdminsLater({
      template: 'contract_completed',
      relatedType: 'contract',
      relatedId: contract.id,
      data: {
        workerName: req.user.name,
        contractTitle: contract.title,
        clientName: contract.client_name,
      },
    });
    notifyAdminsInAppLater({
      kind: 'contract_completed',
      title: `${req.user.name} finished their part`,
      body: `All their tasks are done on "${contract.title}" (${contract.client_name})`,
      link: `/admin/contracts/${contractId}`,
      relatedType: 'contract',
      relatedId: contractId,
    });

    res.json(await loadWorkerDetail(userId, contractId));
  })
);
