import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/index.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { asyncHandler, ApiError } from '../middleware/error.js';
import { refreshTaskAndContract } from '../lib/progress.js';
import { notifyLater, isoDate } from '../lib/notifications.js';
import { notifyUserLater } from '../lib/app-notify.js';
import { parseId } from '../lib/params.js';
import { checkInsideContract } from '../lib/serialize.js';
import { loadContractDetail } from './contracts.js';
import { logAudit } from '../lib/audit.js';

export const tasksRouter = Router();

// Task management is admin-only.
tasksRouter.use(requireAuth, requireRole('admin'), csrfProtect);

async function getTaskOr404(rawId) {
  const taskId = parseId(rawId, 'Task');
  const { rows } = await query('SELECT * FROM tasks WHERE id = $1', [taskId]);
  if (!rows[0]) throw new ApiError(404, 'Task not found');
  return rows[0];
}

const taskUpdateSchema = z.object({
  title: z.string().trim().min(1).optional(),
  description: z.string().trim().nullish(),
  dueDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
    .nullish(),
  sortOrder: z.number().int().optional(),
});

// Edit a task.
tasksRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const task = await getTaskOr404(req.params.id);
    const body = taskUpdateSchema.parse(req.body);

    // A task may not fall due outside the contract's own start / due window.
    if (body.dueDate !== undefined) {
      const { rows } = await query(
        'SELECT start_date, due_date FROM contracts WHERE id = $1',
        [task.contract_id]
      );
      checkInsideContract(
        body.dueDate,
        rows[0]?.start_date,
        rows[0]?.due_date,
        'The task due date'
      );
    }

    await query(
      `UPDATE tasks
          SET title = $2,
              description = $3,
              due_date = $4,
              sort_order = $5,
              updated_at = now()
        WHERE id = $1`,
      [
        task.id,
        body.title ?? task.title,
        body.description === undefined ? task.description : body.description || null,
        body.dueDate === undefined ? task.due_date : body.dueDate || null,
        body.sortOrder ?? task.sort_order,
      ]
    );

    await refreshTaskAndContract(task.contract_id, task.id, req.user.id);
    const detail = await loadContractDetail(task.contract_id);
    await logAudit(req, {
      action: 'task_updated',
      targetType: 'task',
      targetId: task.id,
      summary: `Edited work item "${body.title ?? task.title}" on contract "${detail.contract.title}"`,
    });
    res.json(detail);
  })
);

// Delete a task.
tasksRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const task = await getTaskOr404(req.params.id);
    await query('DELETE FROM tasks WHERE id = $1', [task.id]);
    await refreshTaskAndContract(task.contract_id, null, req.user.id);
    const detail = await loadContractDetail(task.contract_id);
    await logAudit(req, {
      action: 'task_deleted',
      targetType: 'task',
      targetId: task.id,
      summary: `Deleted work item "${task.title}" from contract "${detail.contract.title}"`,
    });
    res.json(detail);
  })
);

// Replace the full set of workers assigned to a task.
const assignSchema = z.object({
  userIds: z.array(z.number().int().positive()).default([]),
});

tasksRouter.put(
  '/:id/assignments',
  asyncHandler(async (req, res) => {
    const task = await getTaskOr404(req.params.id);
    const { userIds } = assignSchema.parse(req.body);

    const newlyAssigned = await withTransaction(async (client) => {
      // Existing assignments that will be removed
      await client.query(
        `DELETE FROM task_assignments WHERE task_id = $1 AND user_id <> ALL($2::int[])`,
        [task.id, userIds]
      );
      const added = [];
      for (const userId of userIds) {
        const { rows } = await client.query(
          `INSERT INTO task_assignments (task_id, user_id)
           VALUES ($1, $2)
           ON CONFLICT (task_id, user_id) DO NOTHING
           RETURNING id`,
          [task.id, userId]
        );
        if (rows.length) added.push(userId);
      }
      return added;
    });

    await refreshTaskAndContract(task.contract_id, task.id, req.user.id);
    const detail = await loadContractDetail(task.contract_id);

    // Notify each newly assigned worker on WhatsApp.
    for (const userId of newlyAssigned) {
      notifyLater({
        userId,
        template: 'task_assigned',
        relatedType: 'task',
        relatedId: task.id,
        data: {
          taskTitle: task.title,
          contractTitle: detail.contract.title,
          clientName: detail.contract.clientName,
          dueDate: isoDate(task.due_date),
        },
      });
      notifyUserLater({
        userId,
        kind: 'task_assigned',
        title: 'New task assigned to you',
        body: `"${task.title}" on ${detail.contract.title}${
          task.due_date ? ` · due ${isoDate(task.due_date)}` : ''
        }`,
        link: `/my-work/${task.contract_id}`,
        relatedType: 'task',
        relatedId: task.id,
      });
    }
    await logAudit(req, {
      action: 'task_assignments_changed',
      targetType: 'task',
      targetId: task.id,
      summary: `Set ${userIds.length} worker${
        userIds.length === 1 ? '' : 's'
      } on work item "${task.title}"`,
      details: { userIds },
    });
    res.json({ ...detail, newlyAssigned });
  })
);
