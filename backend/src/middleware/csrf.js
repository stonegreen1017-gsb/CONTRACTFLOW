import crypto from 'node:crypto';
import { config } from '../config.js';
import { ApiError } from './error.js';

// Generates the random token handed to the browser (readable cookie).
export const csrfTokenGenerator = () => crypto.randomBytes(24).toString('hex');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function tokensMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

// Double-submit-cookie CSRF protection: the token must appear both in a
// readable cookie and in the X-CSRF-Token request header.
export function csrfProtect(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  const cookieToken = req.cookies?.[config.csrfCookieName];
  const headerToken = req.get('x-csrf-token');

  if (!cookieToken || !headerToken || !tokensMatch(cookieToken, headerToken)) {
    return next(new ApiError(403, 'Invalid or missing CSRF token'));
  }
  next();
}

// Rejects cross-site writes to endpoints that can't use the double-submit cookie
// yet (sign-in), by comparing the browser-supplied Origin with our own origin.
// Requests without an Origin (curl, native apps) are left to the route's own
// checks.
export function sameOriginProtect(req, _res, next) {
  const origin = req.get('origin');
  if (!origin) return next();

  // In development the Vite dev server may fall back to another port (5174...),
  // so accept any loopback origin there.
  if (!config.isProd && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return next();
  }

  const host = req.get('host');
  const allowed = new Set([config.corsOrigin]);
  if (host) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }

  if (!allowed.has(origin)) {
    return next(new ApiError(403, 'Request blocked: unexpected origin'));
  }
  next();
}
