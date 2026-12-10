import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { asyncHandler, ApiError } from '../middleware/error.js';
import { hashPassword } from '../utils/password.js';
import { normalizePhone } from '../utils/phone.js';
import { publicUser } from '../lib/serialize.js';
import { parseId } from '../lib/params.js';
import { logAudit } from '../lib/audit.js';

export const usersRouter = Router();

// Everything below is admin-only.
usersRouter.use(requireAuth, requireRole('admin'), csrfProtect);

// The office must always keep one way in. A second admin may be removed, the
// last active admin may not.
async function assertNotLastAdmin(id) {
  const { rows } = await query('SELECT role, is_active FROM users WHERE id = $1', [id]);
  const user = rows[0];
  if (!user || user.role !== 'admin' || !user.is_active) return;
  const { rows: others } = await query(
    `SELECT COUNT(*)::int AS n FROM users
      WHERE role = 'admin' AND is_active = TRUE AND id <> $1`,
    [id]
  );
  if (others[0].n === 0) throw new ApiError(400, 'There must be at least one active admin.');
}

// List users (optionally filtered by role).
usersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const role = req.query.role;
    const params = [];
    let where = '';
    if (role === 'worker' || role === 'admin') {
      params.push(role);
      where = 'WHERE role = $1';
    }
    const { rows } = await query(
      `SELECT * FROM users ${where} ORDER BY role, name`,
      params
    );
    res.json({ users: rows.map(publicUser) });
  })
);

usersRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'User');
    const { rows } = await query('SELECT * FROM users WHERE id = $1', [id]);
    if (!rows[0]) throw new ApiError(404, 'User not found');
    res.json({ user: publicUser(rows[0]) });
  })
);

// Workers sign in with a short handle the office gives them. Keep it simple and
// URL-safe; uniqueness is enforced case-insensitively by the database.
const usernameField = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Username must be at least 3 characters')
  .max(32, 'Username is too long')
  .regex(
    /^[a-z0-9][a-z0-9._-]*$/,
    'Use letters, numbers, dots, dashes or underscores only (starting with a letter or number)'
  );

const createSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required'),
    username: usernameField.optional(),
    email: z.string().trim().email('Enter a valid email').nullish(),
    phone: z.string().trim().min(4, 'Enter a valid phone number').nullish(),
    countryCode: z.string().trim().min(1).max(6).default('+1'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    role: z.enum(['admin', 'worker']).default('worker'),
  })
  .refine((v) => v.role !== 'worker' || !!v.username, {
    message: 'Workers sign in with a username — choose one for them',
    path: ['username'],
  });

// Create a worker (or another admin).
usersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = createSchema.parse(req.body);
    const phone = body.phone ? normalizePhone(body.phone, body.countryCode) : null;
    const passwordHash = await hashPassword(body.password);

    let rows;
    try {
      ({ rows } = await query(
        `INSERT INTO users (name, username, email, phone, country_code, password_hash, role, is_active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8)
         RETURNING *`,
        [
          body.name,
          body.username || null,
          body.email || null,
          phone,
          body.countryCode,
          passwordHash,
          body.role,
          req.user.id,
        ]
      ));
    } catch (err) {
      if (err.code === '23505') {
        throw new ApiError(409, 'That username, email or phone number is already in use');
      }
      throw err;
    }

    await logAudit(req, {
      action: 'user_created',
      targetType: 'user',
      targetId: rows[0].id,
      summary: `Added ${rows[0].role} ${rows[0].name}`,
    });
    res.status(201).json({ user: publicUser(rows[0]) });
  })
);

const updateSchema = z.object({
  name: z.string().trim().min(1).optional(),
  username: usernameField.nullish(),
  email: z.string().trim().email().nullish(),
  phone: z.string().trim().min(4).nullish(),
  countryCode: z.string().trim().min(1).max(6).optional(),
  password: z.string().min(8, 'Password must be at least 8 characters').optional(),
  isActive: z.boolean().optional(),
});

// Edit a user (name, contact details, password, active flag).
usersRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const body = updateSchema.parse(req.body);
    const id = parseId(req.params.id, 'User');

    const { rows: existingRows } = await query('SELECT * FROM users WHERE id = $1', [id]);
    const existing = existingRows[0];
    if (!existing) throw new ApiError(404, 'User not found');
    // The same rule as the Deactivate button: never lock yourself out here.
    if (id === req.user.id && body.isActive === false) {
      throw new ApiError(400, 'You cannot deactivate your own account');
    }
    if (body.isActive === false) await assertNotLastAdmin(id);

    const countryCode = body.countryCode ?? existing.country_code ?? '+1';
    const phone =
      body.phone === undefined
        ? existing.phone
        : body.phone
          ? normalizePhone(body.phone, countryCode)
          : null;
    const passwordHash = body.password ? await hashPassword(body.password) : existing.password_hash;

    // A password set by the office also ends every open session of that user.
    const bumpSession = body.password ? 1 : 0;

    let rows;
    try {
      ({ rows } = await query(
        `UPDATE users
            SET name = $2,
                username = $3,
                email = $4,
                phone = $5,
                country_code = $6,
                password_hash = $7,
                is_active = $8,
                token_version = token_version + $9,
                updated_at = now()
          WHERE id = $1
          RETURNING *`,
        [
          id,
          body.name ?? existing.name,
          body.username === undefined ? existing.username : body.username || null,
          body.email === undefined ? existing.email : body.email || null,
          phone,
          countryCode,
          passwordHash,
          body.isActive ?? existing.is_active,
          bumpSession,
        ]
      ));
    } catch (err) {
      if (err.code === '23505') {
        throw new ApiError(409, 'That username, email or phone number is already in use');
      }
      throw err;
    }

    // Say what changed, without ever writing a password into the log.
    const changes = [];
    if (body.name !== undefined && body.name !== existing.name) changes.push('name');
    if (body.username !== undefined && (body.username || null) !== existing.username) changes.push('username');
    if (body.email !== undefined && (body.email || null) !== existing.email) changes.push('email');
    if (body.phone !== undefined && phone !== existing.phone) changes.push('phone');
    if (body.isActive !== undefined && body.isActive !== existing.is_active) {
      changes.push(body.isActive ? 'reactivated' : 'deactivated');
    }
    if (body.password) changes.push('password reset');

    await logAudit(req, {
      action: 'user_updated',
      targetType: 'user',
      targetId: id,
      summary: `Edited ${existing.role} ${rows[0].name}${
        changes.length ? ` (${changes.join(', ')})` : ''
      }`,
      details: { fields: changes },
    });

    res.json({ user: publicUser(rows[0]) });
  })
);

// Deactivate a worker account (soft disable - they can no longer sign in).
usersRouter.post(
  '/:id/deactivate',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'User');
    if (id === req.user.id) throw new ApiError(400, 'You cannot deactivate your own account');
    await assertNotLastAdmin(id);
    const { rows } = await query(
      'UPDATE users SET is_active = FALSE, updated_at = now() WHERE id = $1 RETURNING *',
      [id]
    );
    if (!rows[0]) throw new ApiError(404, 'User not found');
    await logAudit(req, {
      action: 'user_deactivated',
      targetType: 'user',
      targetId: id,
      summary: `Deactivated ${rows[0].role} ${rows[0].name}`,
    });
    res.json({ user: publicUser(rows[0]) });
  })
);

// Re-activate a previously deactivated account.
usersRouter.post(
  '/:id/activate',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'User');
    const { rows } = await query(
      'UPDATE users SET is_active = TRUE, updated_at = now() WHERE id = $1 RETURNING *',
      [id]
    );
    if (!rows[0]) throw new ApiError(404, 'User not found');
    await logAudit(req, {
      action: 'user_activated',
      targetType: 'user',
      targetId: id,
      summary: `Activated ${rows[0].role} ${rows[0].name}`,
    });
    res.json({ user: publicUser(rows[0]) });
  })
);
