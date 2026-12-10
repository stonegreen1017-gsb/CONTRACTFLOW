import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/index.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { asyncHandler, ApiError } from '../middleware/error.js';
import {
  EFFECTIVE_STATUS_SQL,
  CONTRACT_STATUS_SQL,
  serializeContract,
  serializeTask,
  toDateOnly,
  checkStartBeforeDue,
  checkInsideContract,
} from '../lib/serialize.js';
import { refreshContractStatus, refreshTaskStatus } from '../lib/progress.js';
import { notifyLater, isoDate } from '../lib/notifications.js';
import { notifyUserLater } from '../lib/app-notify.js';
import { parseId } from '../lib/params.js';
import { logAudit } from '../lib/audit.js';
import { assertActiveWorkers } from '../lib/assignees.js';

export const contractsRouter = Router();

contractsRouter.use(requireAuth);

const dateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .nullish();

const contractSchema = z.object({
  // Pick a saved client, or type a name (which is copied onto the contract).
  clientId: z.number().int().positive().nullish(),
  clientName: z.string().trim().min(1, 'Client name is required').optional(),
  title: z.string().trim().min(1, 'Title is required'),
  description: z.string().trim().nullish(),
  startDate: dateSchema,
  dueDate: dateSchema,
  // The day the boss planned for the assigned workers. This is what the
  // calendar shows; it is independent of the contract's start / due dates.
  scheduledDate: dateSchema,
  assigneeIds: z.array(z.number().int().positive()).optional(),
});

// Replaces a contract's worker list with `userIds` and returns the ids that
// were newly added (so only they get a "you have been assigned" message).
// `scheduledDate`: undefined leaves existing dates alone, null clears them.
async function setContractAssignees(contractId, userIds, scheduledDate) {
  await assertActiveWorkers(userIds);
  const { rows: existing } = await query(
    'SELECT user_id FROM contract_assignments WHERE contract_id = $1',
    [contractId]
  );
  const existingIds = existing.map((r) => r.user_id);
  const toAdd = userIds.filter((id) => !existingIds.includes(id));
  const toRemove = existingIds.filter((id) => !userIds.includes(id));

  await withTransaction(async (client) => {
    for (const userId of toRemove) {
      await client.query(
        'DELETE FROM contract_assignments WHERE contract_id = $1 AND user_id = $2',
        [contractId, userId]
      );
    }
    for (const userId of toAdd) {
      await client.query(
        `INSERT INTO contract_assignments (contract_id, user_id, scheduled_date)
         VALUES ($1, $2, $3)
         ON CONFLICT (contract_id, user_id) DO NOTHING`,
        [contractId, userId, scheduledDate ?? null]
      );
    }
    // One day picked for this assignment applies to every worker on it.
    if (scheduledDate !== undefined) {
      await client.query(
        `UPDATE contract_assignments
            SET scheduled_date = $3
          WHERE contract_id = $1 AND user_id = ANY($2::int[])`,
        [contractId, userIds, scheduledDate ?? null]
      );
    }
  });

  return toAdd;
}

// Send the "assigned to a contract" WhatsApp message to the given workers.
async function notifyAssignedWorkers(contract, userIds, scheduledDate) {
  for (const userId of userIds) {
    notifyLater({
      userId,
      template: 'contract_assigned',
      relatedType: 'contract',
      relatedId: contract.id,
      data: {
        contractTitle: contract.title,
        clientName: contract.clientName,
        scheduledDate: isoDate(scheduledDate),
        startDate: isoDate(contract.startDate),
        dueDate: isoDate(contract.dueDate),
      },
    });

    // Same news inside the app, where it pops up for the worker.
    notifyUserLater({
      userId,
      kind: 'contract_assigned',
      title: 'New work assigned to you',
      body: `${contract.clientName} — ${contract.title}${
        scheduledDate ? ` · planned for ${isoDate(scheduledDate)}` : ''
      }`,
      link: `/my-work/${contract.id}`,
      relatedType: 'contract',
      relatedId: contract.id,
    });
  }
}

// Everyone who works on a contract: workers assigned to the contract itself
// plus workers assigned to any of its tasks.
async function notifyContractWorkers(contractId, contract, template, extra = {}, inApp = null) {
  const { rows } = await query(
    `SELECT DISTINCT user_id FROM (
       SELECT user_id FROM contract_assignments WHERE contract_id = $1
       UNION
       SELECT a.user_id FROM task_assignments a
         JOIN tasks t ON t.id = a.task_id
        WHERE t.contract_id = $1 AND t.deleted_at IS NULL
     ) people`,
    [contractId]
  );
  for (const { user_id: userId } of rows) {
    notifyLater({
      userId,
      template,
      relatedType: 'contract',
      relatedId: contractId,
      data: {
        contractTitle: contract.title,
        clientName: contract.clientName,
        ...extra,
      },
    });

    // WhatsApp is off by default, so the same news also goes to the in-app
    // bell. Without this a changed or closed job reaches nobody.
    if (inApp) {
      notifyUserLater({
        userId,
        kind: inApp.kind || 'contract_updated',
        title: inApp.title,
        body: inApp.body,
        link: `/my-work/${contractId}`,
        relatedType: 'contract',
        relatedId: contractId,
      });
    }
  }
}

// When the office moves a contract's dates, the work already planned must
// still fit inside the new window. This stops existing tasks or crew days
// from quietly sitting after the client deadline.
async function assertPlannedWorkFits(contractId, startDate, dueDate) {
  const start = toDateOnly(startDate);
  const due = toDateOnly(dueDate);
  const { rows } = await query(
    `SELECT
       (SELECT COUNT(*) FROM tasks
         WHERE contract_id = $1 AND deleted_at IS NULL
           AND $3::date IS NOT NULL AND due_date > $3::date)::int AS tasks_after,
       (SELECT COUNT(*) FROM tasks
         WHERE contract_id = $1 AND deleted_at IS NULL
           AND $2::date IS NOT NULL AND due_date < $2::date)::int AS tasks_before,
       (SELECT COUNT(*) FROM contract_assignments
         WHERE contract_id = $1 AND $3::date IS NOT NULL AND scheduled_date > $3::date)::int AS days_after,
       (SELECT COUNT(*) FROM contract_assignments
         WHERE contract_id = $1 AND $2::date IS NOT NULL AND scheduled_date < $2::date)::int AS days_before`,
    [contractId, start, due]
  );
  const r = rows[0] || {};

  // "1 work item is after that date" / "2 work items and 1 crew day are after
  // that date". The verb agrees with the first noun, so one item and many
  // items both read correctly.
  const blocked = (tasks, days, where) => {
    const clauses = [];
    if (tasks > 0) clauses.push(`${tasks} work item${tasks === 1 ? ' is' : 's are'} due`);
    if (days > 0) clauses.push(`${days} planned crew day${days === 1 ? ' is' : 's are'}`);
    const total = tasks + days;
    return { text: `${clauses.join(' and ')} ${where}.`, total };
  };

  if (r.tasks_after > 0 || r.days_after > 0) {
    const { text, total } = blocked(r.tasks_after, r.days_after, 'after that date');
    throw new ApiError(
      400,
      `You cannot move the due date to ${due}. ${text} Change ${total === 1 ? 'it' : 'them'} first.`
    );
  }
  if (r.tasks_before > 0 || r.days_before > 0) {
    const { text, total } = blocked(r.tasks_before, r.days_before, 'before that date');
    throw new ApiError(
      400,
      `You cannot move the start date to ${start}. ${text} Change ${total === 1 ? 'it' : 'them'} first.`
    );
  }
}

async function loadContractDetail(contractId) {
  const { rows: cRows } = await query(
    `SELECT c.*, u.name AS created_by_name,
        cl.name AS client_record_name, cl.phone AS client_phone,
        cl.email AS client_email, cl.address AS client_address,
        COALESCE((SELECT COUNT(*) FROM tasks t WHERE t.contract_id = c.id AND t.deleted_at IS NULL), 0)::int AS task_count,
        COALESCE((SELECT COUNT(*) FROM tasks t WHERE t.contract_id = c.id AND t.deleted_at IS NULL AND t.status = 'completed'), 0)::int AS completed_task_count,
        COALESCE((SELECT COUNT(*) FROM contract_assignments ca WHERE ca.contract_id = c.id), 0)::int AS assignee_count,
        COALESCE((SELECT COUNT(*) FROM contract_assignments ca WHERE ca.contract_id = c.id AND ca.accepted_at IS NOT NULL), 0)::int AS accepted_count,
        COALESCE((SELECT array_agg(ca.user_id) FROM contract_assignments ca WHERE ca.contract_id = c.id), '{}') AS assignee_ids,
        (SELECT ca.scheduled_date FROM contract_assignments ca WHERE ca.contract_id = c.id ORDER BY ca.user_id LIMIT 1) AS scheduled_date,
        ${CONTRACT_STATUS_SQL('c')} AS effective_status
       FROM contracts c
       LEFT JOIN users u ON u.id = c.created_by
       LEFT JOIN clients cl ON cl.id = c.client_id
      WHERE c.id = $1 AND c.deleted_at IS NULL`,
    [contractId]
  );
  const contract = cRows[0];
  if (!contract) throw new ApiError(404, 'Contract not found');

  const { rows: taskRows } = await query(
    `SELECT t.*, ${EFFECTIVE_STATUS_SQL('t')} AS effective_status,
        COALESCE(
          json_agg(
            json_build_object(
              'assignmentId', a.id,
              'userId', a.user_id,
              'name', u.name,
              'isCompleted', a.is_completed,
              'completedAt', a.completed_at
            ) ORDER BY u.name
          ) FILTER (WHERE a.id IS NOT NULL),
          '[]'
        ) AS assignees
       FROM tasks t
       LEFT JOIN task_assignments a ON a.task_id = t.id
       LEFT JOIN users u ON u.id = a.user_id
      WHERE t.contract_id = $1 AND t.deleted_at IS NULL
      GROUP BY t.id
      ORDER BY t.sort_order, t.id`,
    [contractId]
  );

  const { rows: feedbackRows } = await query(
    `SELECT f.id, f.task_id, f.message, f.visibility, f.created_at,
            u.id AS user_id, u.name AS author_name, u.role AS author_role
       FROM task_feedback f
       JOIN users u ON u.id = f.user_id
      WHERE f.contract_id = $1
      ORDER BY f.created_at DESC`,
    [contractId]
  );

  const { rows: assigneeRows } = await query(
    `SELECT ca.user_id, ca.accepted_at, ca.scheduled_date, u.name
       FROM contract_assignments ca
       JOIN users u ON u.id = ca.user_id
      WHERE ca.contract_id = $1
      ORDER BY u.name`,
    [contractId]
  );

  return {
    contract: serializeContract(contract),
    // The site details the crew needs on the day.
    client: {
      name: contract.client_record_name || contract.client_name,
      phone: contract.client_phone || null,
      email: contract.client_email || null,
      address: contract.client_address || null,
    },
    tasks: taskRows.map(serializeTask),
    assignees: assigneeRows.map((a) => ({
      userId: a.user_id,
      name: a.name,
      acceptedAt: a.accepted_at,
      isAccepted: !!a.accepted_at,
      scheduledDate: a.scheduled_date || null,
    })),
    feedback: feedbackRows.map((f) => ({
      id: f.id,
      taskId: f.task_id,
      message: f.message,
      visibility: f.visibility,
      authorId: f.user_id,
      authorName: f.author_name,
      authorRole: f.author_role,
      createdAt: f.created_at,
    })),
  };
}

// ------------------------------------------------------------------
// List contracts. Admin sees all; a worker sees only contracts they
// are assigned to (directly or via a task).
// ------------------------------------------------------------------
contractsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const isAdmin = req.user.role === 'admin';
    const params = [];
    // `deleted_at IS NULL` is the difference between the live list and the
    // undo bin: a deleted contract keeps its rows.
    const clauses = ['c.deleted_at IS NULL'];
    if (!isAdmin) {
      params.push(req.user.id);
      clauses.push(`c.id IN (
        SELECT contract_id FROM contract_assignments WHERE user_id = $1
        UNION
        SELECT t.contract_id FROM tasks t
        JOIN task_assignments a ON a.task_id = t.id
        WHERE a.user_id = $1 AND t.deleted_at IS NULL)`);
    }
    const where = `WHERE ${clauses.join(' AND ')}`;

    const { rows } = await query(
      `SELECT c.*, u.name AS created_by_name,
          COALESCE((SELECT COUNT(*) FROM tasks t WHERE t.contract_id = c.id AND t.deleted_at IS NULL), 0)::int AS task_count,
          COALESCE((SELECT COUNT(*) FROM tasks t WHERE t.contract_id = c.id AND t.deleted_at IS NULL AND t.status = 'completed'), 0)::int AS completed_task_count,
          COALESCE((SELECT COUNT(*) FROM contract_assignments ca WHERE ca.contract_id = c.id), 0)::int AS assignee_count,
          COALESCE((SELECT COUNT(*) FROM contract_assignments ca WHERE ca.contract_id = c.id AND ca.accepted_at IS NOT NULL), 0)::int AS accepted_count,
          COALESCE((SELECT array_agg(ca.user_id) FROM contract_assignments ca WHERE ca.contract_id = c.id), '{}') AS assignee_ids,
          (SELECT ca.scheduled_date FROM contract_assignments ca WHERE ca.contract_id = c.id ORDER BY ca.user_id LIMIT 1) AS scheduled_date,
          ${CONTRACT_STATUS_SQL('c')} AS effective_status
         FROM contracts c
         LEFT JOIN users u ON u.id = c.created_by
         ${where}
        ORDER BY c.due_date NULLS LAST, c.created_at DESC`,
      params
    );
    res.json({ contracts: rows.map(serializeContract) });
  })
);

// ------------------------------------------------------------------
// Create a contract (admin only)
// ------------------------------------------------------------------
contractsRouter.post(
  '/',
  requireRole('admin'),
  csrfProtect,
  asyncHandler(async (req, res) => {
    const body = contractSchema.parse(req.body);
    checkStartBeforeDue(body.startDate, body.dueDate);
    if (body.scheduledDate !== undefined && body.scheduledDate !== null) {
      checkInsideContract(body.scheduledDate, body.startDate, body.dueDate);
    }

    // A saved client supplies the name; a typed name is copied as it is.
    let clientId = body.clientId || null;
    let clientName = body.clientName;
    if (clientId) {
      const { rows: cRows } = await query('SELECT name FROM clients WHERE id = $1', [clientId]);
      if (!cRows[0]) throw new ApiError(404, 'Client not found');
      clientName = cRows[0].name;
    }
    if (!clientName) throw new ApiError(400, 'Client name is required');

    const { rows } = await query(
      `INSERT INTO contracts (client_id, client_name, title, description, start_date, due_date, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        clientId,
        clientName,
        body.title,
        body.description || null,
        body.startDate || null,
        body.dueDate || null,
        'pending',
        req.user.id,
      ]
    );
    const contractId = rows[0].id;
    await refreshContractStatus(contractId, req.user.id);

    // Optional: assign workers right away, and let them know.
    const added = await setContractAssignees(
      contractId,
      body.assigneeIds || [],
      body.scheduledDate
    );

    const detail = await loadContractDetail(contractId);
    notifyAssignedWorkers(detail.contract, added, body.scheduledDate);

    await logAudit(req, {
      action: 'contract_created',
      targetType: 'contract',
      targetId: contractId,
      summary: `Created contract "${detail.contract.title}" for ${detail.contract.clientName}`,
    });
    res.status(201).json(detail);
  })
);

// ------------------------------------------------------------------
// The undo bin: contracts deleted in the last while, newest first. Kept
// separate so `/:id` never mistakes "deleted" for an id.
// ------------------------------------------------------------------
contractsRouter.get(
  '/deleted',
  requireRole('admin'),
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT c.id, c.client_name, c.title, c.due_date, c.deleted_at,
              COALESCE((SELECT COUNT(*) FROM tasks t
                         WHERE t.contract_id = c.id AND t.deleted_at IS NULL), 0)::int AS task_count
         FROM contracts c
        WHERE c.deleted_at IS NOT NULL
        ORDER BY c.deleted_at DESC
        LIMIT 50`
    );
    res.json({
      contracts: rows.map((r) => ({
        id: r.id,
        clientName: r.client_name,
        title: r.title,
        dueDate: r.due_date,
        deletedAt: r.deleted_at,
        taskCount: r.task_count,
      })),
    });
  })
);

// ------------------------------------------------------------------
// Contract detail. Admins only: this payload carries every worker's name,
// every task and every note, so a worker must use /api/me/work/:id instead.
// ------------------------------------------------------------------
contractsRouter.get(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'Contract');
    res.json(await loadContractDetail(id));
  })
);

// ------------------------------------------------------------------
// Update a contract (admin only)
// ------------------------------------------------------------------
contractsRouter.patch(
  '/:id',
  requireRole('admin'),
  csrfProtect,
  asyncHandler(async (req, res) => {
    const body = contractSchema.partial().parse(req.body);
    const id = parseId(req.params.id, 'Contract');

    const { rows: existingRows } = await query(
      'SELECT * FROM contracts WHERE id = $1 AND deleted_at IS NULL',
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw new ApiError(404, 'Contract not found');

    // Moving a contract to a saved client takes that client's name; typing a
    // new name unlinks the old client, so the two never disagree.
    let nextClientId = existing.client_id ?? null;
    let nextClientName = body.clientName ?? existing.client_name;
    if (body.clientId) {
      const { rows: cRows } = await query('SELECT name FROM clients WHERE id = $1', [
        body.clientId,
      ]);
      if (!cRows[0]) throw new ApiError(404, 'Client not found');
      nextClientId = body.clientId;
      nextClientName = cRows[0].name;
    } else if (body.clientId === null) {
      nextClientId = null;
    } else if (body.clientName !== undefined && body.clientName !== existing.client_name) {
      nextClientId = null;
    }

    const next = {
      clientName: nextClientName,
      title: body.title ?? existing.title,
      description: body.description === undefined ? existing.description : body.description || null,
      startDate: body.startDate === undefined ? existing.start_date : body.startDate || null,
      dueDate: body.dueDate === undefined ? existing.due_date : body.dueDate || null,
    };

    checkStartBeforeDue(next.startDate, next.dueDate);
    if (body.scheduledDate !== undefined && body.scheduledDate !== null) {
      checkInsideContract(body.scheduledDate, next.startDate, next.dueDate);
    }
    if (
      toDateOnly(next.startDate) !== toDateOnly(existing.start_date) ||
      toDateOnly(next.dueDate) !== toDateOnly(existing.due_date)
    ) {
      await assertPlannedWorkFits(id, next.startDate, next.dueDate);
    }

    const changed =
      next.clientName !== existing.client_name ||
      next.title !== existing.title ||
      (next.description ?? '') !== (existing.description ?? '') ||
      toDateOnly(next.startDate) !== toDateOnly(existing.start_date) ||
      toDateOnly(next.dueDate) !== toDateOnly(existing.due_date);

    await query(
      `UPDATE contracts
          SET client_id = $2,
              client_name = $3,
              title = $4,
              description = $5,
              start_date = $6,
              due_date = $7,
              updated_at = now()
        WHERE id = $1`,
      [id, nextClientId, next.clientName, next.title, next.description, next.startDate, next.dueDate]
    );
    // Status is derived from the tasks and dates (or kept as closed by the boss).
    await refreshContractStatus(id, req.user.id);

    // Optional: update the assigned worker list (edit later).
    let added = [];
    if (body.assigneeIds !== undefined) {
      added = await setContractAssignees(id, body.assigneeIds, body.scheduledDate);
    } else if (body.scheduledDate !== undefined) {
      // Only the planned day changed: move every worker on this contract.
      await query('UPDATE contract_assignments SET scheduled_date = $2 WHERE contract_id = $1', [
        id,
        body.scheduledDate || null,
      ]);
    }

    const detail = await loadContractDetail(id);
    notifyAssignedWorkers(detail.contract, added, body.scheduledDate);

    const touched = [];
    if (changed) touched.push('details');
    if (body.assigneeIds !== undefined) touched.push('workers');
    if (body.scheduledDate !== undefined) touched.push('planned day');
    if (touched.length) {
      await logAudit(req, {
        action: 'contract_updated',
        targetType: 'contract',
        targetId: id,
        summary: `Edited contract "${detail.contract.title}" (${touched.join(', ')})`,
      });
    }
    if (changed) {
      // Only mention a due date when one actually changed, otherwise the
      // message would claim a new date for a title/description edit.
      const dueDateChanged = toDateOnly(next.dueDate) !== toDateOnly(existing.due_date);
      notifyContractWorkers(
        id,
        detail.contract,
        'contract_updated',
        { dueDate: dueDateChanged ? isoDate(detail.contract.dueDate) : null },
        {
          kind: 'contract_updated',
          title: 'Work details changed',
          body: `${detail.contract.clientName} — ${detail.contract.title}${
            dueDateChanged ? ` · due ${isoDate(detail.contract.dueDate)}` : ''
          }`,
        }
      );
    }
    res.json(detail);
  })
);

// ------------------------------------------------------------------
// Close / reopen a contract (admin only). Closing pins the contract as
// completed even if some tasks are still unticked - the usual case is the
// client calling the job off. Reopening hands control back to task progress.
// The workers on the contract are told either way.
// ------------------------------------------------------------------
contractsRouter.post(
  '/:id/close',
  requireRole('admin'),
  csrfProtect,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'Contract');
    const { rows } = await query(
      'SELECT id FROM contracts WHERE id = $1 AND deleted_at IS NULL',
      [id]
    );
    if (!rows[0]) throw new ApiError(404, 'Contract not found');

    await query(
      `UPDATE contracts
          SET status_override = 'completed', updated_at = now()
        WHERE id = $1`,
      [id]
    );
    await refreshContractStatus(id, req.user.id);

    const detail = await loadContractDetail(id);
    notifyContractWorkers(id, detail.contract, 'contract_closed', {}, {
      kind: 'contract_closed',
      title: 'Contract closed',
      body: `${detail.contract.clientName} — ${detail.contract.title} was closed by the office.`,
    });
    await logAudit(req, {
      action: 'contract_closed',
      targetType: 'contract',
      targetId: id,
      summary: `Closed contract "${detail.contract.title}"`,
    });
    res.json(detail);
  })
);

contractsRouter.post(
  '/:id/reopen',
  requireRole('admin'),
  csrfProtect,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'Contract');
    const { rows } = await query(
      'SELECT id FROM contracts WHERE id = $1 AND deleted_at IS NULL',
      [id]
    );
    if (!rows[0]) throw new ApiError(404, 'Contract not found');

    await query(
      `UPDATE contracts SET status_override = NULL, updated_at = now() WHERE id = $1`,
      [id]
    );
    await refreshContractStatus(id, req.user.id);

    const detail = await loadContractDetail(id);
    notifyContractWorkers(
      id,
      detail.contract,
      'contract_reopened',
      { dueDate: isoDate(detail.contract.dueDate) },
      {
        kind: 'contract_reopened',
        title: 'Contract reopened',
        body: `${detail.contract.clientName} — ${detail.contract.title} is open again.`,
      }
    );
    await logAudit(req, {
      action: 'contract_reopened',
      targetType: 'contract',
      targetId: id,
      summary: `Reopened contract "${detail.contract.title}"`,
    });
    res.json(detail);
  })
);

// ------------------------------------------------------------------
// Replace the workers assigned to a contract (admin only). Newly added
// workers get a WhatsApp "you have been assigned" message.
// ------------------------------------------------------------------
const assigneesSchema = z.object({
  userIds: z.array(z.number().int().positive()).default([]),
  scheduledDate: dateSchema,
});

contractsRouter.put(
  '/:id/assignments',
  requireRole('admin'),
  csrfProtect,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'Contract');
    const { userIds, scheduledDate } = assigneesSchema.parse(req.body);

    const { rows } = await query(
      'SELECT id, start_date, due_date FROM contracts WHERE id = $1 AND deleted_at IS NULL',
      [id]
    );
    if (!rows[0]) throw new ApiError(404, 'Contract not found');
    if (scheduledDate) {
      checkInsideContract(scheduledDate, rows[0].start_date, rows[0].due_date);
    }

    const added = await setContractAssignees(id, userIds, scheduledDate);
    const detail = await loadContractDetail(id);
    notifyAssignedWorkers(detail.contract, added, scheduledDate);

    await logAudit(req, {
      action: 'contract_assignments_changed',
      targetType: 'contract',
      targetId: id,
      summary: `Set ${detail.assignees.length} worker${
        detail.assignees.length === 1 ? '' : 's'
      } on contract "${detail.contract.title}"`,
      details: { userIds },
    });
    res.json(detail);
  })
);

// ------------------------------------------------------------------
// Delete a contract (admin only). This is an undo, not a wipe: the contract,
// its tasks and its notes stay in the database, hidden from every list.
// ------------------------------------------------------------------
contractsRouter.delete(
  '/:id',
  requireRole('admin'),
  csrfProtect,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'Contract');
    const { rows, rowCount } = await query(
      'UPDATE contracts SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING title',
      [id]
    );
    if (!rowCount) throw new ApiError(404, 'Contract not found');
    await logAudit(req, {
      action: 'contract_deleted',
      targetType: 'contract',
      targetId: id,
      summary: `Moved contract "${rows[0].title}" to the undo bin`,
    });
    res.json({ ok: true, id, title: rows[0].title });
  })
);

// Put a deleted contract (with its tasks and notes) back.
contractsRouter.post(
  '/:id/restore',
  requireRole('admin'),
  csrfProtect,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'Contract');
    const { rows, rowCount } = await query(
      'UPDATE contracts SET deleted_at = NULL, updated_at = now() WHERE id = $1 AND deleted_at IS NOT NULL RETURNING title',
      [id]
    );
    if (!rowCount) throw new ApiError(404, 'That contract is not in the undo bin');
    await refreshContractStatus(id, req.user.id);
    await logAudit(req, {
      action: 'contract_restored',
      targetType: 'contract',
      targetId: id,
      summary: `Restored contract "${rows[0].title}"`,
    });
    res.json(await loadContractDetail(id));
  })
);

// ------------------------------------------------------------------
// A note from the office. "Visible to the crew" posts it to every worker on
// the contract; otherwise it stays between the office and the note list.
// ------------------------------------------------------------------
const noteSchema = z.object({
  message: z.string().trim().min(1, 'Write a note first').max(2000, 'Note is too long'),
  taskId: z.number().int().positive().nullish(),
  visibleToCrew: z.boolean().optional(),
});

contractsRouter.post(
  '/:id/notes',
  requireRole('admin'),
  csrfProtect,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'Contract');
    const { message, taskId, visibleToCrew } = noteSchema.parse(req.body);

    const { rows } = await query(
      'SELECT id, title, client_name FROM contracts WHERE id = $1 AND deleted_at IS NULL',
      [id]
    );
    const contract = rows[0];
    if (!contract) throw new ApiError(404, 'Contract not found');

    if (taskId) {
      const { rows: tRows } = await query(
        'SELECT 1 FROM tasks WHERE id = $1 AND contract_id = $2 AND deleted_at IS NULL',
        [taskId, id]
      );
      if (!tRows.length) throw new ApiError(404, 'Task not found on this contract');
    }

    await query(
      `INSERT INTO task_feedback (contract_id, task_id, user_id, message, visibility)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, taskId || null, req.user.id, message, visibleToCrew ? 'all' : 'office']
    );

    if (visibleToCrew) {
      notifyContractWorkers(id, { title: contract.title, clientName: contract.client_name }, 'contract_updated');
      const { rows: crew } = await query(
        `SELECT DISTINCT user_id FROM (
           SELECT user_id FROM contract_assignments WHERE contract_id = $1
           UNION
           SELECT a.user_id FROM task_assignments a
             JOIN tasks t ON t.id = a.task_id
            WHERE t.contract_id = $1 AND t.deleted_at IS NULL
         ) people`,
        [id]
      );
      for (const { user_id: userId } of crew) {
        notifyUserLater({
          userId,
          kind: 'office_note',
          title: 'Note from the office',
          body: `"${message.slice(0, 120)}" — ${contract.title}`,
          link: `/my-work/${id}`,
          relatedType: 'contract',
          relatedId: id,
        });
      }
    }

    await logAudit(req, {
      action: 'note_added',
      targetType: 'contract',
      targetId: id,
      summary: `Added a ${visibleToCrew ? 'crew-visible' : 'office'} note on "${contract.title}"`,
    });

    res.status(201).json(await loadContractDetail(id));
  })
);

// ------------------------------------------------------------------
// Add a task to a contract (admin only), optionally assigning workers.
// ------------------------------------------------------------------
const taskCreateSchema = z.object({
  title: z.string().trim().min(1, 'Task title is required'),
  description: z.string().trim().nullish(),
  dueDate: dateSchema,
  sortOrder: z.number().int().optional(),
  assigneeIds: z.array(z.number().int().positive()).default([]),
});

contractsRouter.post(
  '/:id/tasks',
  requireRole('admin'),
  csrfProtect,
  asyncHandler(async (req, res) => {
    const contractId = parseId(req.params.id, 'Contract');
    const body = taskCreateSchema.parse(req.body);

    const { rows: cRows } = await query(
      'SELECT id, start_date, due_date FROM contracts WHERE id = $1 AND deleted_at IS NULL',
      [contractId]
    );
    if (!cRows[0]) throw new ApiError(404, 'Contract not found');
    await assertActiveWorkers(body.assigneeIds);
    checkInsideContract(
      body.dueDate,
      cRows[0].start_date,
      cRows[0].due_date,
      'The task due date'
    );

    const task = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO tasks (contract_id, title, description, due_date, sort_order)
         VALUES ($1, $2, $3, $4, COALESCE($5, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM tasks WHERE contract_id = $1)))
         RETURNING *`,
        [contractId, body.title, body.description || null, body.dueDate || null, body.sortOrder ?? null]
      );
      const created = rows[0];

      for (const userId of body.assigneeIds) {
        await client.query(
          `INSERT INTO task_assignments (task_id, user_id)
           VALUES ($1, $2)
           ON CONFLICT (task_id, user_id) DO NOTHING`,
          [created.id, userId]
        );
      }
      return created;
    });

    await refreshTaskStatus(task.id);
    await refreshContractStatus(contractId, req.user.id);
    const detail = await loadContractDetail(contractId);

    // Notify each assigned worker on WhatsApp.
    for (const userId of body.assigneeIds) {
      notifyLater({
        userId,
        template: 'task_assigned',
        relatedType: 'task',
        relatedId: task.id,
        data: {
          taskTitle: task.title,
          contractTitle: detail.contract.title,
          clientName: detail.contract.clientName,
          dueDate: isoDate(body.dueDate),
        },
      });
      notifyUserLater({
        userId,
        kind: 'task_assigned',
        title: 'New task assigned to you',
        body: `"${task.title}" on ${detail.contract.title}${
          body.dueDate ? ` · due ${isoDate(body.dueDate)}` : ''
        }`,
        link: `/my-work/${contractId}`,
        relatedType: 'task',
        relatedId: task.id,
      });
    }

    await logAudit(req, {
      action: 'task_created',
      targetType: 'task',
      targetId: task.id,
      summary: `Added work item "${task.title}" to contract "${detail.contract.title}"`,
    });

    res.status(201).json(detail);
  })
);

export { loadContractDetail };
