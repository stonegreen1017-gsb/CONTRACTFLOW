// Shapes database rows into clean JSON payloads for the client.
import { ApiError } from '../middleware/error.js';
import { config } from '../config.js';

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    username: u.username || null,
    email: u.email,
    phone: u.phone,
    countryCode: u.country_code,
    role: u.role,
    isActive: u.is_active,
    createdAt: u.created_at,
  };
}

// DATE columns arrive as 'YYYY-MM-DD' strings (see db/index.js). Comparing them
// as strings avoids the UTC-vs-local shift you get from `new Date('2026-01-15')`,
// which is parsed as UTC midnight and can show up as the previous day.
export function toDateOnly(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10) || null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

// Today's date on the office calendar, as 'YYYY-MM-DD'. The business timezone
// is used, so a server running on UTC never thinks it is still yesterday
// during the first hours of a Dubai morning.
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: config.businessTz,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function localToday() {
  return dayFormatter.format(new Date());
}

// The same day, as a SQL expression. Every date rule uses this instead of
// CURRENT_DATE, which would follow the database server's own timezone.
export const TODAY_SQL = `(CURRENT_TIMESTAMP AT TIME ZONE '${config.businessTz}')::date`;

// Date rules. The office picks two dates for a contract: the start date and
// the date the client wants the work finished. Nothing the office plans may
// break that window, so these helpers reject bad dates before they are stored.

// A start date after its due date is always a mistake.
export function checkStartBeforeDue(startDate, dueDate) {
  const start = toDateOnly(startDate);
  const due = toDateOnly(dueDate);
  if (start && due && start > due) {
    throw new ApiError(400, 'The start date cannot be after the due date.');
  }
}

// A planned work day, or a task due date, must sit inside the contract window.
// `label` starts the sentence, so pass 'The work date' or 'The task due date'.
export function checkInsideContract(date, startDate, dueDate, label = 'The work date') {
  const day = toDateOnly(date);
  if (!day) return;
  const start = toDateOnly(startDate);
  const due = toDateOnly(dueDate);
  if (due && day > due) {
    throw new ApiError(400, `${label} cannot be after the contract due date (${due}).`);
  }
  if (start && day < start) {
    throw new ApiError(400, `${label} cannot be before the contract start date (${start}).`);
  }
}

// A task is overdue when it is unfinished and its due date has passed.
export const EFFECTIVE_STATUS_SQL = (alias) =>
  `(CASE WHEN ${alias}.status <> 'completed' AND ${alias}.due_date IS NOT NULL AND ${alias}.due_date < ${TODAY_SQL} THEN 'overdue' ELSE ${alias}.status END)`;

// A contract is overdue when its own due date has passed, or when any of its
// unfinished tasks is past due. Otherwise the stored status already reflects
// task progress (it is re-derived in lib/progress.js on every change).
export const CONTRACT_STATUS_SQL = (alias) =>
  `(CASE
      WHEN ${alias}.status_override IS NOT NULL THEN ${alias}.status_override
      WHEN ${alias}.status = 'completed' THEN 'completed'
      WHEN ${alias}.due_date IS NOT NULL AND ${alias}.due_date < ${TODAY_SQL} THEN 'overdue'
      WHEN EXISTS (
        SELECT 1 FROM tasks st
         WHERE st.contract_id = ${alias}.id
           AND st.deleted_at IS NULL
           AND st.status <> 'completed'
           AND st.due_date IS NOT NULL
           AND st.due_date < ${TODAY_SQL}
      ) THEN 'overdue'
      ELSE ${alias}.status
    END)`;

export function effectiveStatus(row) {
  if (row.status === 'completed') return 'completed';
  const due = toDateOnly(row.due_date);
  if (due && due < localToday()) return 'overdue';
  return row.status;
}

export function serializeContract(row) {
  const total = Number(row.task_count ?? 0);
  const done = Number(row.completed_task_count ?? 0);
  const assigneeCount = Number(row.assignee_count ?? 0);
  const acceptedCount = Number(row.accepted_count ?? 0);
  return {
    id: row.id,
    clientId: row.client_id ?? null,
    clientName: row.client_name,
    title: row.title,
    description: row.description,
    startDate: row.start_date,
    dueDate: row.due_date,
    status: row.effective_status || effectiveStatus(row),
    // true when the boss closed the contract by hand instead of the tasks
    // simply all being ticked off.
    manuallyClosed: !!row.status_override,
    createdBy: row.created_by,
    createdByName: row.created_by_name || null,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    // The day planned for the crew, so the edit form can show it and clear it.
    scheduledDate: row.scheduled_date || null,
    assigneeIds: (row.assignee_ids || []).map(Number),
    acceptance: {
      total: assigneeCount,
      accepted: acceptedCount,
      allAccepted: assigneeCount > 0 && acceptedCount === assigneeCount,
    },
    progress: {
      total,
      completed: done,
      percent: total === 0 ? 0 : Math.round((done / total) * 100),
    },
  };
}

export function serializeTask(row) {
  return {
    id: row.id,
    contractId: row.contract_id,
    title: row.title,
    description: row.description,
    dueDate: row.due_date,
    sortOrder: row.sort_order,
    status: row.effective_status || effectiveStatus(row),
    completedAt: row.completed_at,
    assignees: row.assignees || [],
  };
}
