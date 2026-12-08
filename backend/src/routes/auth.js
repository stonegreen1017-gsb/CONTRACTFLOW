import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../db/index.js';
import { verifyPassword } from '../utils/password.js';
import { signToken } from '../utils/tokens.js';
import { config } from '../config.js';
import { csrfTokenGenerator, csrfProtect, sameOriginProtect } from '../middleware/csrf.js';
import { asyncHandler, ApiError } from '../middleware/error.js';
import { publicUser } from '../lib/serialize.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Please try again later.' },
});

const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'Enter your email or phone number'),
  password: z.string().min(1, 'Enter your password'),
});

function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  };
}

// Sign in with email OR phone number.
authRouter.post(
  '/login',
  sameOriginProtect,
  loginLimiter,
  asyncHandler(async (req, res) => {
    const { identifier, password } = loginSchema.parse(req.body);
    const looksLikeEmail = identifier.includes('@');

    const { rows } = await query(
      looksLikeEmail
        ? 'SELECT * FROM users WHERE lower(email) = lower($1) LIMIT 1'
        : 'SELECT * FROM users WHERE phone = $1 LIMIT 1',
      [identifier]
    );
    const user = rows[0];

    // Same generic message for "no such user", "wrong password" and "disabled"
    // so we don't leak which accounts exist.
    if (!user || !user.is_active) throw new ApiError(401, 'Incorrect email/phone or password');
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) throw new ApiError(401, 'Incorrect email/phone or password');

    const token = signToken({ sub: user.id, role: user.role });
    res.cookie(config.cookieName, token, sessionCookieOptions());

    const csrf = csrfTokenGenerator();
    res.cookie(config.csrfCookieName, csrf, { ...sessionCookieOptions(), httpOnly: false });

    res.json({ user: publicUser(user), csrfToken: csrf });
  })
);

authRouter.post('/logout', sameOriginProtect, csrfProtect, (req, res) => {
  res.clearCookie(config.cookieName, { path: '/' });
  res.clearCookie(config.csrfCookieName, { path: '/' });
  res.json({ ok: true });
});
