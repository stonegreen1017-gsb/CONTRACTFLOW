import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../db/index.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { signToken, verifyToken } from '../utils/tokens.js';
import { config } from '../config.js';
import { csrfTokenGenerator, csrfProtect, sameOriginProtect } from '../middleware/csrf.js';
import { asyncHandler, ApiError } from '../middleware/error.js';
import { publicUser } from '../lib/serialize.js';
import { normalizePhone } from '../utils/phone.js';
import { createOtp, verifyOtp } from '../utils/otp.js';
import { smsConfigured, sendSms } from '../utils/sms.js';
import { sendWhatsApp, whatsappConfigured } from '../lib/notifications.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Please try again later.' },
});

const otpRequestLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many codes requested. Please wait a few minutes and try again.' },
});

const otpVerifyLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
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

// Signs a user in: session cookie + readable CSRF cookie for the client.
function startSession(res, user) {
  const token = signToken({ sub: user.id, role: user.role });
  res.cookie(config.cookieName, token, sessionCookieOptions());

  const csrf = csrfTokenGenerator();
  res.cookie(config.csrfCookieName, csrf, { ...sessionCookieOptions(), httpOnly: false });

  return { user: publicUser(user), csrfToken: csrf };
}

// ------------------------------------------------------------------
// Password sign-in (the office / anyone who has set a password)
// ------------------------------------------------------------------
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
    if (!user.password_hash) {
      throw new ApiError(
        401,
        'This account has no password yet. Sign in with your mobile number and a code.'
      );
    }
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) throw new ApiError(401, 'Incorrect email/phone or password');

    res.json(startSession(res, user));
  })
);

// ------------------------------------------------------------------
// Worker sign-in: mobile number + one-time code
//
// 1. POST /otp/request  -> sends (or, with no provider, shows) a 6-digit code
// 2. POST /otp/verify   -> signs in, or asks for a password first
// 3. POST /password     -> sets the worker's own password and signs them in
// ------------------------------------------------------------------
const otpRequestSchema = z.object({
  phone: z.string().trim().min(4, 'Enter your mobile number'),
  name: z.string().trim().max(80).optional(),
});

authRouter.post(
  '/otp/request',
  sameOriginProtect,
  otpRequestLimiter,
  asyncHandler(async (req, res) => {
    const body = otpRequestSchema.parse(req.body);
    const phone = normalizePhone(body.phone);
    if (!phone || phone.replace(/\D/g, '').length < 8) {
      throw new ApiError(400, 'Enter your number with the country code, e.g. +15550000002');
    }

    const { rows } = await query('SELECT * FROM users WHERE phone = $1', [phone]);
    const user = rows[0];
    if (user && !user.is_active) {
      throw new ApiError(403, 'This account is disabled. Ask the office to re-enable it.');
    }

    const needsPassword = !user || !user.password_set_at;
    const otp = await createOtp(phone, {
      purpose: needsPassword ? 'set_password' : 'login',
      name: body.name || null,
    });

    const message =
      `ContractFlow verification code: ${otp.code}. ` +
      `It expires in ${config.otp.ttlMinutes} minutes. ` +
      `If you did not ask for this, ignore it.`;

    let delivered = false;
    let channel = 'none';
    try {
      if (whatsappConfigured()) {
        await sendWhatsApp({ to: phone, message, templateName: 'otp_code' });
        delivered = true;
        channel = 'whatsapp';
      } else if (smsConfigured()) {
        await sendSms(phone, message);
        delivered = true;
        channel = 'sms';
      }
    } catch (err) {
      console.error('[otp] delivery failed:', err?.message || err);
    }
    if (!delivered) console.log(`[otp] no provider configured, code for ${phone}: ${otp.code}`);

    res.json({
      ok: true,
      phone,
      isNewAccount: !user,
      needsPassword,
      delivered,
      channel,
      // Only when nothing could deliver the code: keeps the app usable while
      // no SMS/WhatsApp provider is connected. Turn off with OTP_DEBUG=false.
      devCode: !delivered && config.otp.showCodeWhenUndelivered ? otp.code : undefined,
      expiresInSeconds: config.otp.ttlMinutes * 60,
    });
  })
);

const otpVerifySchema = z.object({
  phone: z.string().trim().min(4, 'Enter your mobile number'),
  code: z
    .string()
    .trim()
    .regex(/^\d{4,8}$/, 'Enter the code from the message'),
});

authRouter.post(
  '/otp/verify',
  sameOriginProtect,
  otpVerifyLimiter,
  asyncHandler(async (req, res) => {
    const body = otpVerifySchema.parse(req.body);
    const phone = normalizePhone(body.phone);

    const result = await verifyOtp(phone, body.code);
    if (!result.ok) {
      const messages = {
        missing: 'Send a code to your number first.',
        expired: 'That code has expired. Send a new one.',
        invalid: 'That code is not correct. Check it and try again.',
        locked: 'Too many wrong attempts. Request a new code.',
      };
      throw new ApiError(400, messages[result.reason] || 'Could not verify that code');
    }

    let { rows } = await query('SELECT * FROM users WHERE phone = $1', [phone]);
    let user = rows[0];

    // First verified code for a new number creates a worker account. They pick
    // their own password in the next step.
    if (!user) {
      const name = result.name || `Worker ${phone.slice(-4)}`;
      ({ rows } = await query(
        `INSERT INTO users (name, phone, password_hash, role, password_set_at)
         VALUES ($1, $2, NULL, 'worker', NULL)
         RETURNING *`,
        [name, phone]
      ));
      user = rows[0];
    }

    if (!user.is_active) throw new ApiError(403, 'This account is disabled.');

    if (!user.password_set_at) {
      return res.json({
        needsPassword: true,
        phone,
        name: user.name,
        setupToken: signToken({ sub: user.id, scope: 'set_password' }, '20m'),
      });
    }

    res.json({ needsPassword: false, ...startSession(res, user) });
  })
);

const setPasswordSchema = z.object({
  setupToken: z.string().min(10, 'Verify your number again'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(72, 'Password is too long'),
});

authRouter.post(
  '/password',
  sameOriginProtect,
  otpVerifyLimiter,
  asyncHandler(async (req, res) => {
    const body = setPasswordSchema.parse(req.body);

    let payload;
    try {
      payload = verifyToken(body.setupToken);
    } catch {
      throw new ApiError(400, 'That verification expired. Please verify your number again.');
    }
    if (payload.scope !== 'set_password') {
      throw new ApiError(400, 'That verification cannot be used here.');
    }

    const { rows } = await query('SELECT * FROM users WHERE id = $1', [payload.sub]);
    const user = rows[0];
    if (!user || !user.is_active) throw new ApiError(404, 'Account not found');

    const passwordHash = await hashPassword(body.password);
    const { rows: updated } = await query(
      `UPDATE users
          SET password_hash = $2, password_set_at = now(), updated_at = now()
        WHERE id = $1
        RETURNING *`,
      [user.id, passwordHash]
    );

    res.json(startSession(res, updated[0]));
  })
);

authRouter.post('/logout', sameOriginProtect, csrfProtect, (req, res) => {
  res.clearCookie(config.cookieName, { path: '/' });
  res.clearCookie(config.csrfCookieName, { path: '/' });
  res.json({ ok: true });
});
