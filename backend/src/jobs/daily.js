// Daily notification pass: overdue tasks (9am) and one-day-ahead reminders.
// Run in-process by the scheduler, or on demand with `npm run cron:daily`.
import { query } from '../db/index.js';
import { notify, alreadyNotifiedToday } from '../lib/notifications.js';

// Tasks that are past due and still open -> remind each assignee who hasn't ticked.
async function notifyOverdue() {
  const { rows } = await query(
    `SELECT t.id AS task_id, t.title, to_char(t.due_date, 'YYYY-MM-DD') AS due_date,
            c.title AS contract_title, c.client_name,
            u.id AS user_id
       FROM tasks t
       JOIN contracts c ON c.id = t.contract_id
       JOIN task_assignments a ON a.task_id = t.id
       JOIN users u ON u.id = a.user_id
      WHERE a.is_completed = FALSE
        AND t.status <> 'completed'
        AND t.due_date IS NOT NULL
        AND t.due_date < CURRENT_DATE
        AND u.is_active = TRUE`
  );

  let sent = 0;
  for (const r of rows) {
    const skip = await alreadyNotifiedToday({
      template: 'task_overdue',
      relatedType: 'task',
      relatedId: r.task_id,
      userId: r.user_id,
    });
    if (skip) continue;
    await notify({
      userId: r.user_id,
      template: 'task_overdue',
      relatedType: 'task',
      relatedId: r.task_id,
      data: {
        taskTitle: r.title,
        contractTitle: r.contract_title,
        clientName: r.client_name,
        dueDate: r.due_date,
      },
    });
    sent += 1;
  }
  return sent;
}

// Tasks due tomorrow -> remind each assignee who hasn't ticked.
async function notifyDueSoon() {
  const { rows } = await query(
    `SELECT t.id AS task_id, t.title, to_char(t.due_date, 'YYYY-MM-DD') AS due_date,
            c.title AS contract_title, c.client_name,
            u.id AS user_id
       FROM tasks t
       JOIN contracts c ON c.id = t.contract_id
       JOIN task_assignments a ON a.task_id = t.id
       JOIN users u ON u.id = a.user_id
      WHERE a.is_completed = FALSE
        AND t.status <> 'completed'
        AND t.due_date = CURRENT_DATE + 1
        AND u.is_active = TRUE`
  );

  let sent = 0;
  for (const r of rows) {
    const skip = await alreadyNotifiedToday({
      template: 'task_due_soon',
      relatedType: 'task',
      relatedId: r.task_id,
      userId: r.user_id,
    });
    if (skip) continue;
    await notify({
      userId: r.user_id,
      template: 'task_due_soon',
      relatedType: 'task',
      relatedId: r.task_id,
      data: {
        taskTitle: r.title,
        contractTitle: r.contract_title,
        clientName: r.client_name,
        dueDate: r.due_date,
      },
    });
    sent += 1;
  }
  return sent;
}

export async function runDailyChecks() {
  const overdue = await notifyOverdue();
  const dueSoon = await notifyDueSoon();
  const result = { overdue, dueSoon };
  console.log(`[cron] daily checks done ${JSON.stringify(result)}`);
  return result;
}
