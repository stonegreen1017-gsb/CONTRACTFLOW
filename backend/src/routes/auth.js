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
import { normalizePhone } from '../utils/phone.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Please try again later.' },
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your username or email'),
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

// Signs a user in: session cookie + readable CSRF cookie for the client.
function startSession(res, user) {
  const token = signToken({ sub: user.id, role: user.role });
  res.cookie(config.cookieName, token, sessionCookieOptions());

  const csrf = csrfTokenGenerator();
  res.cookie(config.csrfCookieName, csrf, { ...sessionCookieOptions(), httpOnly: false });

  return { user: publicUser(user), csrfToken: csrf };
}

// ------------------------------------------------------------------
// Sign in with the username and password the office handed out.
// The admin account can also use its email (or phone number).
// ------------------------------------------------------------------
authRouter.post(
  '/login',
  sameOriginProtect,
  loginLimiter,
  asyncHandler(async (req, res) => {
    const { identifier, password } = loginSchema.parse(req.body);

    // Only treat the value as a phone number when it looks like one, so a
    // username such as "worker.1" never gets normalised into a phone.
    const digits = identifier.replace(/\D/g, '');
    const looksLikePhone = /^[+\d\s()-]+$/.test(identifier) && digits.length >= 8;
    const phone = looksLikePhone ? normalizePhone(identifier) : null;

    const { rows } = await query(
      `SELECT * FROM users
        WHERE lower(username) = lower($1)
           OR lower(email) = lower($1)
           OR ($2::text IS NOT NULL AND phone = $2)
        LIMIT 1`,
      [identifier, phone]
    );
    const user = rows[0];

    // Same generic message for "no such user", "wrong password" and "disabled"
    // so we don't leak which accounts exist.
    if (!user || !user.is_active || !user.password_hash) {
      throw new ApiError(401, 'Incorrect username or password');
    }
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) throw new ApiError(401, 'Incorrect username or password');

    res.json(startSession(res, user));
  })
);

authRouter.post('/logout', sameOriginProtect, csrfProtect, (req, res) => {
  res.clearCookie(config.cookieName, { path: '/' });
  res.clearCookie(config.csrfCookieName, { path: '/' });
  res.json({ ok: true });
});
