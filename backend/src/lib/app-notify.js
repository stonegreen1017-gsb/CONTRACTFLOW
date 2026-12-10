// In-app notifications (the bell in the app).
//
// Same rule as the WhatsApp messages: a failed notification must never fail
// the request that caused it, so every helper here swallows its own errors.
import { query } from '../db/index.js';

export async function createNotification({
  userId,
  kind,
  title,
  body = null,
  link = null,
  relatedType = null,
  relatedId = null,
}) {
  try {
    await query(
      `INSERT INTO app_notifications (user_id, kind, title, body, link, related_type, related_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [userId, kind, title, body, link, relatedType, relatedId]
    );
  } catch (err) {
    console.error('[app-notify] insert failed:', err?.message || err);
  }
}

// Fire-and-forget: the request returns without waiting on the database write.
export function notifyUserLater(args) {
  createNotification(args).catch((err) =>
    console.error('[app-notify] background error:', err?.message || err)
  );
}

// Tell every active admin. Used for work that a worker finishes or accepts.
export async function notifyAdminsInApp({ kind, title, body = null, link = null, relatedType = null, relatedId = null }) {
  try {
    const { rows } = await query(
      `SELECT id FROM users WHERE role = 'admin' AND is_active = TRUE`
    );
    for (const admin of rows) {
      await createNotification({
        userId: admin.id,
        kind,
        title,
        body,
        link,
        relatedType,
        relatedId,
      });
    }
  } catch (err) {
    console.error('[app-notify] admin fan-out failed:', err?.message || err);
  }
}

export function notifyAdminsLater(args) {
  notifyAdminsInApp(args).catch((err) =>
    console.error('[app-notify] background error:', err?.message || err)
  );
}

// One short line from a longer note, so the list stays tidy.
export function shortText(text, max = 120) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ');
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
