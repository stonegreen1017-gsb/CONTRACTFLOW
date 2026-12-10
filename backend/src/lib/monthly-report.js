// Builds the data behind the admin "Monthly report" tab and its exports.
// Everything is derived from the existing tables: no extra columns needed.
import { query } from '../db/index.js';
import { CONTRACT_STATUS_SQL, localToday } from './serialize.js';

// 'YYYY-MM' -> first and last calendar day of that month.
export function monthRange(month) {
  const [year, mon] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return {
    from: `${month}-01`,
    to: `${month}-${String(lastDay).padStart(2, '0')}`,
  };
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function monthLabel(month) {
  const [year, mon] = month.split('-').map(Number);
  return `${MONTH_NAMES[mon - 1]} ${year}`;
}

export function currentMonthValue() {
  // The office calendar decides which month it is, not the server clock.
  return localToday().slice(0, 7);
}

const day = (value) => (value ? String(value).slice(0, 10) : null);

export async function buildMonthlyReport(month) {
  const { from, to } = monthRange(month);

  const [contractRows, completedRows, workerRows, taskSummary, noteRows] = await Promise.all([
    // Contracts that touched the period: created, completed, scheduled,
    // or with a task due/completed in it - plus everything still open at the
    // end of the month (the backlog a monthly report always shows).
    query(
      `SELECT c.id, c.client_name, c.title, c.description, c.start_date, c.due_date,
              c.created_at::date AS created_date,
              c.completed_at::date AS completed_date,
              ${CONTRACT_STATUS_SQL('c')} AS status,
              COALESCE((SELECT COUNT(*) FROM tasks t
                         WHERE t.contract_id = c.id AND t.deleted_at IS NULL), 0)::int AS task_total,
              COALESCE((SELECT COUNT(*) FROM tasks t
                         WHERE t.contract_id = c.id AND t.deleted_at IS NULL
                           AND t.status = 'completed'), 0)::int AS task_done,
              COALESCE((SELECT COUNT(*) FROM tasks t
                         WHERE t.contract_id = c.id AND t.deleted_at IS NULL
                           AND t.completed_at IS NOT NULL
                           AND t.completed_at::date BETWEEN $1::date AND $2::date), 0)::int AS task_done_month,
              COALESCE((SELECT string_agg(u.name, ', ' ORDER BY u.name)
                          FROM (
                            SELECT user_id FROM contract_assignments WHERE contract_id = c.id
                            UNION
                            SELECT a.user_id FROM task_assignments a
                              JOIN tasks t ON t.id = a.task_id
                             WHERE t.contract_id = c.id AND t.deleted_at IS NULL
                          ) p
                          JOIN users u ON u.id = p.user_id), '') AS worker_names
         FROM contracts c
        WHERE c.deleted_at IS NULL
          AND (c.created_at::date BETWEEN $1::date AND $2::date
           OR (c.completed_at IS NOT NULL AND c.completed_at::date BETWEEN $1::date AND $2::date)
           OR EXISTS (
                SELECT 1 FROM tasks t
                 WHERE t.contract_id = c.id
                   AND ((t.due_date BETWEEN $1::date AND $2::date)
                     OR (t.completed_at IS NOT NULL AND t.completed_at::date BETWEEN $1::date AND $2::date))
              )
           OR EXISTS (
                SELECT 1 FROM contract_assignments ca
                 WHERE ca.contract_id = c.id
                   AND ca.scheduled_date BETWEEN $1::date AND $2::date
              )
           OR (${CONTRACT_STATUS_SQL('c')} <> 'completed' AND c.created_at::date <= $2::date))
        ORDER BY CASE ${CONTRACT_STATUS_SQL('c')}
                   WHEN 'overdue' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,
                 c.due_date NULLS LAST, c.title`,
      [from, to]
    ),

    // Work items ticked off during the month.
    query(
      `SELECT t.id, t.title, t.due_date, t.completed_at::date AS completed_date,
              c.id AS contract_id, c.title AS contract_title, c.client_name,
              COALESCE((SELECT string_agg(u.name, ', ' ORDER BY u.name)
                          FROM task_assignments ta
                          JOIN users u ON u.id = ta.user_id
                         WHERE ta.task_id = t.id), '') AS worker_names
         FROM tasks t
         JOIN contracts c ON c.id = t.contract_id
        WHERE t.completed_at IS NOT NULL
          AND t.deleted_at IS NULL AND c.deleted_at IS NULL
          AND t.completed_at::date BETWEEN $1::date AND $2::date
        ORDER BY t.completed_at::date, c.title, t.title`,
      [from, to]
    ),

    // Who did what in the month.
    query(
      `WITH touched AS (
         SELECT ca.user_id FROM contract_assignments ca
          WHERE ca.scheduled_date BETWEEN $1::date AND $2::date
         UNION
         SELECT ta.user_id FROM task_assignments ta
           JOIN tasks t ON t.id = ta.task_id
          WHERE t.deleted_at IS NULL
            AND ((t.due_date BETWEEN $1::date AND $2::date)
             OR (t.completed_at IS NOT NULL AND t.completed_at::date BETWEEN $1::date AND $2::date))
       )
       SELECT u.id, u.name,
              (SELECT COUNT(*) FROM contract_assignments ca
                WHERE ca.user_id = u.id AND ca.scheduled_date BETWEEN $1::date AND $2::date)::int AS planned_days,
              (SELECT COUNT(DISTINCT ca.contract_id) FROM contract_assignments ca
                WHERE ca.user_id = u.id AND ca.scheduled_date BETWEEN $1::date AND $2::date)::int AS planned_contracts,
              (SELECT COUNT(*) FROM task_assignments ta
                 JOIN tasks t ON t.id = ta.task_id
                WHERE ta.user_id = u.id AND t.deleted_at IS NULL
                  AND t.completed_at IS NOT NULL
                  AND t.completed_at::date BETWEEN $1::date AND $2::date)::int AS tasks_completed,
              (SELECT COUNT(*) FROM task_assignments ta
                 JOIN tasks t ON t.id = ta.task_id
                WHERE ta.user_id = u.id AND t.deleted_at IS NULL
                  AND t.due_date <= $2::date
                  AND (t.completed_at IS NULL OR t.completed_at::date > $2::date))::int AS tasks_pending
         FROM touched x
         JOIN users u ON u.id = x.user_id
        ORDER BY tasks_completed DESC, u.name`,
      [from, to]
    ),

    // Deadlines that fell in the month, and how many of them were met.
    query(
      `SELECT COUNT(*) FILTER (WHERE due_date BETWEEN $1::date AND $2::date)::int AS due,
              COUNT(*) FILTER (WHERE due_date BETWEEN $1::date AND $2::date
                                 AND status = 'completed')::int AS due_done
         FROM tasks WHERE deleted_at IS NULL`,
      [from, to]
    ),

    // Worker notes written during the month.
    query(
      `SELECT f.message, f.created_at, u.name AS author_name, c.title AS contract_title
         FROM task_feedback f
         JOIN users u ON u.id = f.user_id
         JOIN contracts c ON c.id = f.contract_id AND c.deleted_at IS NULL
        WHERE f.created_at::date BETWEEN $1::date AND $2::date
        ORDER BY f.created_at DESC
        LIMIT 25`,
      [from, to]
    ),
  ]);

  const contracts = contractRows.rows.map((r) => ({
    id: r.id,
    clientName: r.client_name,
    title: r.title,
    description: r.description,
    status: r.status,
    startDate: day(r.start_date),
    dueDate: day(r.due_date),
    createdAt: day(r.created_date),
    completedAt: day(r.completed_date),
    workers: r.worker_names ? r.worker_names.split(', ') : [],
    tasks: {
      total: r.task_total,
      completed: r.task_done,
      completedThisMonth: r.task_done_month,
      percent: r.task_total === 0 ? 0 : Math.round((r.task_done / r.task_total) * 100),
    },
  }));

  const completedWork = completedRows.rows.map((r) => ({
    id: r.id,
    title: r.title,
    contractId: r.contract_id,
    contractTitle: r.contract_title,
    clientName: r.client_name,
    dueDate: day(r.due_date),
    completedAt: day(r.completed_date),
    workers: r.worker_names ? r.worker_names.split(', ') : [],
    onTime: !r.due_date || day(r.completed_date) <= day(r.due_date),
  }));

  const workers = workerRows.rows.map((r) => ({
    id: r.id,
    name: r.name,
    plannedDays: r.planned_days,
    plannedContracts: r.planned_contracts,
    tasksCompleted: r.tasks_completed,
    tasksPending: r.tasks_pending,
  }));

  const notes = noteRows.rows.map((n) => ({
    authorName: n.author_name,
    contractTitle: n.contract_title,
    message: n.message,
    createdAt: n.created_at,
  }));

  const totalContracts = contracts.length;
  const created = contracts.filter((c) => c.createdAt && c.createdAt >= from && c.createdAt <= to).length;
  const completedContracts = contracts.filter((c) => c.completedAt && c.completedAt >= from && c.completedAt <= to);
  const openContracts = contracts.filter((c) => c.status !== 'completed');
  const overdueContracts = contracts.filter((c) => c.status === 'overdue');
  const plannedDays = workers.reduce((sum, w) => sum + w.plannedDays, 0);
  const onTime = completedWork.filter((w) => w.onTime).length;
  const due = taskSummary.rows[0]?.due || 0;
  const dueDone = taskSummary.rows[0]?.due_done || 0;

  return {
    month,
    label: monthLabel(month),
    period: { from, to },
    generatedAt: new Date().toISOString(),
    generatedBy: null, // filled in by the route with the signed-in admin's name
    summary: {
      contracts: {
        total: totalContracts,
        created,
        completed: completedContracts.length,
        open: openContracts.length,
        overdue: overdueContracts.length,
        completionRate: totalContracts === 0 ? 0 : Math.round((completedContracts.length / totalContracts) * 100),
      },
      tasks: {
        due,
        dueCompleted: dueDone,
        completed: completedWork.length,
        onTime,
        onTimeRate: completedWork.length === 0 ? 0 : Math.round((onTime / completedWork.length) * 100),
      },
      workers: {
        active: workers.length,
        plannedDays,
      },
    },
    contracts,
    completedWork,
    workers,
    notes,
  };
}
