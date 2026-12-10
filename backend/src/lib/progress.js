import { query } from '../db/index.js';
import { localToday, toDateOnly, TODAY_SQL } from './serialize.js';

// Recomputes a task's status from its assignments + due date.
// - completed when every assignee has ticked it
// - in_progress when at least one assignee has ticked it
// - overdue when past due and unticked
// - pending otherwise
export async function refreshTaskStatus(taskId) {
  const { rows } = await query(
    `SELECT t.id, t.due_date,
            (SELECT COUNT(*) FROM task_assignments a WHERE a.task_id = t.id) AS assignee_count,
            (SELECT COUNT(*) FROM task_assignments a WHERE a.task_id = t.id AND a.is_completed) AS done_count
       FROM tasks t WHERE t.id = $1 AND t.deleted_at IS NULL`,
    [taskId]
  );
  const t = rows[0];
  if (!t) return;

  const total = Number(t.assignee_count);
  const done = Number(t.done_count);
  const due = toDateOnly(t.due_date);

  let status = 'pending';
  if (total > 0 && done === total) status = 'completed';
  else if (done > 0) status = 'in_progress';
  else if (due && due < localToday()) status = 'overdue';

  await query(
    `UPDATE tasks
        SET status = $2::work_status,
            completed_at = CASE WHEN $2::work_status = 'completed'
                                THEN COALESCE(completed_at, now()) ELSE NULL END,
            updated_at = now()
      WHERE id = $1`,
    [taskId, status]
  );
}

// Broadcasts the aggregate of a contract's tasks onto the contract row.
// `actorId` is stored as `completed_by` when this call is what completes the
// contract (null when the caller isn't a person, e.g. a cron/cleanup path).
export async function refreshContractStatus(contractId, actorId = null) {
  const { rows } = await query(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE status = 'completed')::int AS done,
       COUNT(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
       COUNT(*) FILTER (WHERE status <> 'completed'
                          AND due_date IS NOT NULL
                          AND due_date < ${TODAY_SQL})::int AS overdue
     FROM tasks WHERE contract_id = $1 AND deleted_at IS NULL`,
    [contractId]
  );
  const r = rows[0] || { total: 0, done: 0, in_progress: 0, overdue: 0 };

  const { rows: cRows } = await query(
    'SELECT status, due_date, status_override FROM contracts WHERE id = $1 AND deleted_at IS NULL',
    [contractId]
  );
  const contract = cRows[0];
  if (!contract) return;

  let status;
  if (contract.status_override) {
    // The boss closed this contract by hand; tasks don't change that.
    status = contract.status_override;
  } else if (r.total > 0 && r.done === r.total) status = 'completed';
  else if (r.done > 0 || r.in_progress > 0) status = 'in_progress';
  else if (r.overdue > 0) status = 'overdue';
  // No work at all has been done (e.g. a finished contract that got new tasks),
  // so the contract is pending, not "in progress".
  else status = 'pending';

  // A contract whose own due date has passed can never look "on track".
  const due = toDateOnly(contract.due_date);
  if (!contract.status_override && due && due < localToday() && status !== 'completed') {
    status = 'overdue';
  }

  await query(
    `UPDATE contracts
        SET status = $2::work_status,
            completed_at = CASE WHEN $2::work_status = 'completed'
                                THEN COALESCE(completed_at, now()) ELSE NULL END,
            completed_by = CASE WHEN $2::work_status = 'completed'
                                THEN COALESCE(completed_by, $3) ELSE NULL END,
            updated_at = now()
      WHERE id = $1`,
    [contractId, status, actorId]
  );
}

// Convenience: refresh a task and its parent contract together.
export async function refreshTaskAndContract(contractId, taskId, actorId = null) {
  if (taskId) await refreshTaskStatus(taskId);
  await refreshContractStatus(contractId, actorId);
}
