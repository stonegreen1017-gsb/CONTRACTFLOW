import crypto from 'node:crypto';
import { config } from '../config.js';
import { query } from '../db/index.js';
import { ApiError } from '../middleware/error.js';

// Six digits, leading zeros kept: "004821" is a valid code.
export const generateCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

// Codes are stored hashed so the database never holds a usable code. The
// phone number is part of the hash, so a code only works for the number it
// was sent to.
export const hashCode = (phone, code) =>
  crypto.createHmac('sha256', config.jwtSecret).update(`${phone}:${code}`).digest('hex');

function sameHash(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

// Creates a fresh code for a phone number. Refuses to spam a number: a new
// code can only be requested once the resend window has passed.
export async function createOtp(phone, { purpose = 'login', name = null } = {}) {
  const { rows } = await query(
    `SELECT created_at FROM otp_codes
      WHERE phone = $1 AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [phone]
  );
  if (rows[0]) {
    const ageSeconds = (Date.now() - new Date(rows[0].created_at).getTime()) / 1000;
    const wait = Math.ceil(config.otp.resendSeconds - ageSeconds);
    if (wait > 0) {
      throw new ApiError(429, `Please wait ${wait}s before asking for another code.`);
    }
  }

  const code = generateCode();
  const { rows: inserted } = await query(
    `INSERT INTO otp_codes (phone, purpose, code_hash, name, expires_at)
     VALUES ($1, $2, $3, $4, now() + ($5 || ' minutes')::interval)
     RETURNING id, expires_at`,
    [phone, purpose, hashCode(phone, code), name, String(config.otp.ttlMinutes)]
  );

  return { id: inserted[0].id, code, expiresAt: inserted[0].expires_at };
}

// Checks a code and burns it on success. Returns { ok, reason }.
export async function verifyOtp(phone, code) {
  const { rows } = await query(
    `SELECT * FROM otp_codes
      WHERE phone = $1 AND consumed_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`,
    [phone]
  );
  const record = rows[0];
  if (!record) return { ok: false, reason: 'missing' };

  if (record.attempts >= config.otp.maxAttempts) {
    await query('UPDATE otp_codes SET consumed_at = now() WHERE id = $1', [record.id]);
    return { ok: false, reason: 'locked' };
  }

  if (!sameHash(record.code_hash, hashCode(phone, code))) {
    await query('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1', [record.id]);
    return { ok: false, reason: 'invalid' };
  }

  await query('UPDATE otp_codes SET consumed_at = now() WHERE id = $1', [record.id]);
  return { ok: true, name: record.name };
}
