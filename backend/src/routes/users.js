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

export const usersRouter = Router();

// Everything below is admin-only.
usersRouter.use(requireAuth, requireRole('admin'), csrfProtect);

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

const createSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required'),
    email: z.string().trim().email('Enter a valid email').nullish(),
    phone: z.string().trim().min(4, 'Enter a valid phone number').nullish(),
    countryCode: z.string().trim().min(1).max(6).default('+1'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    role: z.enum(['admin', 'worker']).default('worker'),
  })
  .refine((v) => !!v.email || !!v.phone, {
    message: 'An email or phone number is required',
    path: ['phone'],
  });

// Create a worker (or another admin).
usersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = createSchema.parse(req.body);
    const phone = body.phone ? normalizePhone(body.phone, body.countryCode) : null;
    const passwordHash = await hashPassword(body.password);

    const { rows } = await query(
      `INSERT INTO users (name, email, phone, country_code, password_hash, role, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)
       RETURNING *`,
      [
        body.name,
        body.email || null,
        phone,
        body.countryCode,
        passwordHash,
        body.role,
        req.user.id,
      ]
    );
    res.status(201).json({ user: publicUser(rows[0]) });
  })
);

const updateSchema = z.object({
  name: z.string().trim().min(1).optional(),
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

    const countryCode = body.countryCode ?? existing.country_code ?? '+1';
    const phone =
      body.phone === undefined
        ? existing.phone
        : body.phone
          ? normalizePhone(body.phone, countryCode)
          : null;
    const passwordHash = body.password ? await hashPassword(body.password) : existing.password_hash;

    const { rows } = await query(
      `UPDATE users
          SET name = $2,
              email = $3,
              phone = $4,
              country_code = $5,
              password_hash = $6,
              is_active = $7,
              updated_at = now()
        WHERE id = $1
        RETURNING *`,
      [
        id,
        body.name ?? existing.name,
        body.email === undefined ? existing.email : body.email || null,
        phone,
        countryCode,
        passwordHash,
        body.isActive ?? existing.is_active,
      ]
    );
    res.json({ user: publicUser(rows[0]) });
  })
);

// Deactivate a worker account (soft disable - they can no longer sign in).
usersRouter.post(
  '/:id/deactivate',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'User');
    if (id === req.user.id) throw new ApiError(400, 'You cannot deactivate your own account');
    const { rows } = await query(
      'UPDATE users SET is_active = FALSE, updated_at = now() WHERE id = $1 RETURNING *',
      [id]
    );
    if (!rows[0]) throw new ApiError(404, 'User not found');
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
    res.json({ user: publicUser(rows[0]) });
  })
);
