import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../db/index.js';
import { verifyPassword } from '../utils/password.js';
import { signToken, verifyToken } from '../utils/tokens.js';
import { writeAudit } from '../lib/audit.js';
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
// `ver` ties the cookie to the account's current session version.
function startSession(res, user) {
  const token = signToken({ sub: user.id, role: user.role, ver: user.token_version ?? 0 });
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
      await recordFailedLogin(req, identifier);
      throw new ApiError(401, 'Incorrect username or password');
    }
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      await recordFailedLogin(req, identifier);
      throw new ApiError(401, 'Incorrect username or password');
    }

    await writeAudit({
      userId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: 'login',
      summary: 'Signed in',
      ip: req.ip || null,
    });

    res.json(startSession(res, user));
  })
);

// A failed attempt is recorded with the name that was typed, so the admin can
// see guesses against the app. The password itself is never logged.
async function recordFailedLogin(req, identifier) {
  const typed = String(identifier).slice(0, 80);
  await writeAudit({
    action: 'login_failed',
    actorName: typed,
    summary: `Failed sign-in attempt with "${typed}"`,
    ip: req.ip || null,
  });
}

// Sign out ends the session on the server too: the account's session version is
// raised, so the cookie cannot be used again even if it was copied.
authRouter.post(
  '/logout',
  sameOriginProtect,
  csrfProtect,
  asyncHandler(async (req, res) => {
    const token = req.cookies?.[config.cookieName];
    if (token) {
      try {
        const payload = verifyToken(token);
        const { rows } = await query(
          `UPDATE users
              SET token_version = token_version + 1, updated_at = now()
            WHERE id = $1 AND token_version = $2
            RETURNING id, name, role`,
          [payload.sub, payload.ver ?? -1]
        );
        const user = rows[0];
        if (user) {
          await writeAudit({
            userId: user.id,
            actorName: user.name,
            actorRole: user.role,
            action: 'logout',
            summary: 'Signed out',
            ip: req.ip || null,
          });
        }
      } catch {
        // Expired or invalid session: there is nothing to revoke.
      }
    }

    res.clearCookie(config.cookieName, { path: '/' });
    res.clearCookie(config.csrfCookieName, { path: '/' });
    res.json({ ok: true });
  })
);
