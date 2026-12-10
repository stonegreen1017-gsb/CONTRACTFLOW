import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { asyncHandler } from '../middleware/error.js';

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

function serialize(row) {
  return {
    // BIGSERIAL arrives as a string from pg; keep it a string end to end.
    id: String(row.id),
    kind: row.kind,
    title: row.title,
    body: row.body,
    link: row.link,
    relatedType: row.related_type,
    relatedId: row.related_id,
    isRead: !!row.read_at,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

// Your own notifications, newest first, plus how many are still unread.
notificationsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.min(Math.max(parseInt(req.query.offset, 10) || 0, 0), 100000);

    const { rows } = await query(
      `SELECT * FROM app_notifications
        WHERE user_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT $2 OFFSET $3`,
      [req.user.id, limit, offset]
    );

    const { rows: countRows } = await query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE read_at IS NULL)::int AS unread
         FROM app_notifications
        WHERE user_id = $1`,
      [req.user.id]
    );
    const total = countRows[0]?.total ?? 0;

    res.json({
      notifications: rows.map(serialize),
      unreadCount: countRows[0]?.unread ?? 0,
      total,
      hasMore: offset + rows.length < total,
    });
  })
);

// Only the unread number, for the badge poll.
notificationsRouter.get(
  '/count',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT COUNT(*)::int AS unread FROM app_notifications
        WHERE user_id = $1 AND read_at IS NULL`,
      [req.user.id]
    );
    res.json({ unreadCount: rows[0]?.unread ?? 0 });
  })
);

// Mark some of your notifications as read. No ids means "all of mine".
const readSchema = z.object({
  ids: z.array(z.union([z.string(), z.number()])).optional(),
});

notificationsRouter.post(
  '/read',
  csrfProtect,
  asyncHandler(async (req, res) => {
    const { ids } = readSchema.parse(req.body || {});

    if (ids && ids.length > 0) {
      await query(
        `UPDATE app_notifications
            SET read_at = now()
          WHERE user_id = $1
            AND read_at IS NULL
            AND id = ANY($2::bigint[])`,
        [req.user.id, ids.map((v) => String(v))]
      );
    } else {
      await query(
        `UPDATE app_notifications
            SET read_at = now()
          WHERE user_id = $1 AND read_at IS NULL`,
        [req.user.id]
      );
    }

    const { rows } = await query(
      `SELECT COUNT(*)::int AS unread FROM app_notifications
        WHERE user_id = $1 AND read_at IS NULL`,
      [req.user.id]
    );
    res.json({ ok: true, unreadCount: rows[0]?.unread ?? 0 });
  })
);
