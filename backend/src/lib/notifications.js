// WhatsApp notifications.
//
// Design goals:
//  - Never break the API: a failed notification must not fail the request.
//  - Always record the attempt in `notifications_log` (queued -> sent/failed).
//  - Work in development with no credentials by logging "queued" rows only.
//
// Two providers are supported and selected with WHATSAPP_PROVIDER:
//  - "twilio" : Twilio WhatsApp API (account SID + auth token + from number)
//  - "cloud"  : WhatsApp Business Cloud API (permanent token + phone number id)
import { query } from '../db/index.js';
import { config } from '../config.js';
import { TODAY_SQL } from './serialize.js';

// ------------------------------------------------------------------
// Pre-approved message wording. Keep these strings stable so they match the
// templates approved in the WhatsApp Business account.
// ------------------------------------------------------------------
export const TEMPLATES = {
  contract_assigned: (p) =>
    `Hi ${p.workerName}, you have been assigned to the contract "${p.contractTitle}" for ${p.clientName}` +
    `${p.scheduledDate ? `. Planned for ${p.scheduledDate}` : ''}` +
    `${p.startDate ? ` starting ${p.startDate}` : ''}${p.dueDate ? `, due ${p.dueDate}` : ''}. ` +
    `Open ContractFlow to view the details and accept the work. — ContractFlow`,
  contract_accepted: (p) =>
    `${p.workerName} accepted the contract "${p.contractTitle}" (${p.clientName}). — ContractFlow`,
  task_assigned: (p) =>
    `Hi ${p.workerName}, you have a new task: "${p.taskTitle}" for ${p.clientName} ` +
    `(contract "${p.contractTitle}").${p.dueDate ? ` Due ${p.dueDate}.` : ''} — ContractFlow`,
  task_completed: (p) =>
    `${p.workerName} completed "${p.taskTitle}" on "${p.contractTitle}" (${p.clientName}). ` +
    `${p.remaining} task(s) still open on this contract. — ContractFlow`,
  feedback_received: (p) =>
    `${p.workerName} left a note on "${p.contractTitle}" (${p.clientName}): "${p.message}". — ContractFlow`,
  contract_completed: (p) =>
    `${p.workerName} marked their part of "${p.contractTitle}" (${p.clientName}) as done. — ContractFlow`,
  contract_updated: (p) =>
    `Update from the office on "${p.contractTitle}" (${p.clientName}):` +
    `${p.dueDate ? ` due date is now ${p.dueDate}.` : ' the details changed.'} ` +
    `Open ContractFlow to see the latest. — ContractFlow`,
  contract_closed: (p) =>
    `The office closed the contract "${p.contractTitle}" (${p.clientName}). ` +
    `No further work is needed on it. — ContractFlow`,
  contract_reopened: (p) =>
    `The office reopened the contract "${p.contractTitle}" (${p.clientName}).` +
    `${p.dueDate ? ` Due ${p.dueDate}.` : ''} — ContractFlow`,
  task_overdue: (p) =>
    `Reminder: "${p.taskTitle}" on "${p.contractTitle}" (${p.clientName}) is overdue` +
    `${p.dueDate ? ` (was due ${p.dueDate})` : ''}. Please finish it. — ContractFlow`,
  task_due_soon: (p) =>
    `Reminder: "${p.taskTitle}" on "${p.contractTitle}" (${p.clientName}) is due tomorrow` +
    `${p.dueDate ? ` (${p.dueDate})` : ''}. — ContractFlow`,
};

// Format a DATE (string or Date) as YYYY-MM-DD in local time.
export function isoDate(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  const d = new Date(value);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function activeProvider() {
  const p = (config.whatsapp.provider || '').toLowerCase();
  return p === 'twilio' || p === 'cloud' ? p : '';
}

function providerReady(name) {
  if (name === 'twilio') {
    const t = config.whatsapp.twilio;
    return !!(t.accountSid && t.authToken && t.from);
  }
  if (name === 'cloud') {
    const c = config.whatsapp.cloud;
    return !!(c.token && c.phoneNumberId);
  }
  return false;
}

// Never let a hung provider call hold an API request open.
const SEND_TIMEOUT_MS = 10_000;

function withWhatsappPrefix(number) {
  return number.startsWith('whatsapp:') ? number : `whatsapp:${number}`;
}

async function deliverViaTwilio(to, body) {
  const { accountSid, authToken, from } = config.whatsapp.twilio;
  const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
  const form = new URLSearchParams({
    From: withWhatsappPrefix(from),
    To: withWhatsappPrefix(to),
    Body: body,
  });
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form,
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || `Twilio error ${res.status}`);
  return { id: data.sid };
}

async function deliverViaCloud(to, body) {
  const { token, phoneNumberId } = config.whatsapp.cloud;
  const url = `https://graph.facebook.com/v20.0/${phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: to.replace(/^\+/, ''),
      type: 'text',
      text: { body },
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Cloud API error ${res.status}`);
  return { id: data?.messages?.[0]?.id };
}

// Low-level: record the attempt, then deliver it. Returns the log result.
export async function sendWhatsApp({
  to,
  message,
  templateName,
  userId = null,
  relatedType = null,
  relatedId = null,
  payload = null,
}) {
  // Sending is switched off by default (WHATSAPP_ENABLED=false). Nothing is
  // written to notifications_log while it is off: that table would otherwise
  // grow every day with rows that will never be sent.
  if (!config.whatsappEnabled) {
    console.log(`[notifications] (paused) not sent to ${to}: ${message}`);
    return { status: 'paused', skipped: true };
  }

  const { rows } = await query(
    `INSERT INTO notifications_log
       (channel, recipient, recipient_user_id, template_name, payload, status, related_type, related_id)
     VALUES ('whatsapp', $1, $2, $3, $4, 'queued', $5, $6)
     RETURNING id`,
    [to, userId, templateName, payload ? JSON.stringify(payload) : null, relatedType, relatedId]
  );
  const logId = rows[0].id;

  const provider = activeProvider();
  if (!provider || !providerReady(provider)) {
    console.log(`[notifications] (dev) queued for ${to}: ${message}`);
    return { id: logId, status: 'queued', skipped: true };
  }

  try {
    const result =
      provider === 'twilio' ? await deliverViaTwilio(to, message) : await deliverViaCloud(to, message);
    await query(
      `UPDATE notifications_log
          SET status = 'sent', provider = $2, provider_message_id = $3, sent_at = now()
        WHERE id = $1`,
      [logId, provider, result?.id || null]
    );
    return { id: logId, status: 'sent', providerMessageId: result?.id || null };
  } catch (err) {
    await query(
      `UPDATE notifications_log SET status = 'failed', provider = $2, error = $3 WHERE id = $1`,
      [logId, provider, String(err?.message || err)]
    );
    console.error('[notifications] send failed:', err?.message || err);
    return { id: logId, status: 'failed', error: String(err?.message || err) };
  }
}

// High-level: render a template for one user and send it. Swallows all errors
// so callers can `await notify(...)` without risking their own request.
export async function notify({ userId, template, data = {}, relatedType = null, relatedId = null }) {
  try {
    const render = TEMPLATES[template];
    if (!render) return { status: 'skipped', error: `Unknown template: ${template}` };

    const { rows } = await query('SELECT id, name, phone, is_active FROM users WHERE id = $1', [userId]);
    const user = rows[0];
    if (!user || !user.is_active || !user.phone) {
      return { status: 'skipped', error: 'Recipient has no phone number' };
    }

    const message = render({ workerName: user.name, ...data });
    return await sendWhatsApp({
      to: user.phone,
      message,
      templateName: template,
      userId: user.id,
      relatedType,
      relatedId,
      payload: data,
    });
  } catch (err) {
    console.error('[notifications] notify error:', err?.message || err);
    return { status: 'failed', error: String(err?.message || err) };
  }
}

// Notify every active admin (the boss / managers).
export async function notifyAdmins({ template, data = {}, relatedType = null, relatedId = null }) {
  const { rows } = await query('SELECT id FROM users WHERE role = $1 AND is_active = TRUE', ['admin']);
  return Promise.all(rows.map((a) => notify({ userId: a.id, template, data, relatedType, relatedId })));
}

// Fire-and-forget wrappers: the request returns immediately instead of waiting
// on WhatsApp. `notify` already swallows its own errors, so nothing is lost if
// these are not awaited.
export function notifyLater(args) {
  notify(args).catch((err) => console.error('[notifications] background error:', err?.message || err));
}

export function notifyAdminsLater(args) {
  notifyAdmins(args).catch((err) =>
    console.error('[notifications] background error:', err?.message || err)
  );
}

// Used by the daily cron so a worker is never reminded twice in one day for
// the same item.
export async function alreadyNotifiedToday({ template, relatedType, relatedId, userId }) {
  const { rows } = await query(
    `SELECT 1 FROM notifications_log
      WHERE template_name = $1
        AND related_type = $2
        AND related_id = $3
        AND recipient_user_id = $4
        AND created_at::date = ${TODAY_SQL}
      LIMIT 1`,
    [template, relatedType, relatedId, userId]
  );
  return rows.length > 0;
}
