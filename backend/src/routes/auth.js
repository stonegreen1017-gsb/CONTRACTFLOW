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

// Per-account lockout. The IP limit above stops one machine from guessing many
// names; this stops many machines from guessing one account. Kept in memory:
// one server process, and a restart clears it.
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
const failures = new Map();

// A real bcrypt hash, compared when the name does not exist, so a missing
// account does not answer faster than a wrong password.
const DUMMY_HASH = '$2a$12$gf28ojmGOFHjd/eApoA.8uJrHd2oGUkOBeMF5uTHPs1Oy09czv5kq';

function failureKey(identifier) {
  return String(identifier || '').trim().toLowerCase().slice(0, 80);
}

function isLocked(identifier) {
  const key = failureKey(identifier);
  const item = failures.get(key);
  if (!item) return false;
  if (Date.now() - item.first > LOCK_MS) {
    failures.delete(key);
    return false;
  }
  return item.count >= MAX_FAILURES;
}

function noteFailure(identifier) {
  const key = failureKey(identifier);
  const now = Date.now();
  const item = failures.get(key);
  if (!item || now - item.first > LOCK_MS) failures.set(key, { count: 1, first: now });
  else item.count += 1;
  // Do not let a flood of made-up names fill memory.
  if (failures.size > 2000) {
    for (const [k, v] of failures) if (now - v.first > LOCK_MS) failures.delete(k);
  }
}

function clearFailures(identifier) {
  failures.delete(failureKey(identifier));
}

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

  return { user: publicUser(user), csrfToken: csrf, tz: config.businessTz };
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

    if (isLocked(identifier)) {
      throw new ApiError(429, 'Too many failed attempts for this account. Try again in 15 minutes.');
    }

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

    // Always run one bcrypt compare, even for a missing account, so the answer
    // time does not tell an attacker which names exist.
    const ok = await verifyPassword(password, user?.password_hash || DUMMY_HASH);

    // Same generic message for "no such user", "wrong password" and "disabled"
    // so we don't leak which accounts exist.
    if (!user || !user.is_active || !user.password_hash || !ok) {
      noteFailure(identifier);
      await recordFailedLogin(req, identifier);
      throw new ApiError(401, 'Incorrect username or password');
    }
    clearFailures(identifier);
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
