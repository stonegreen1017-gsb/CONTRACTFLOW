import { config } from '../config.js';
import { query } from '../db/index.js';
import { verifyToken } from '../utils/tokens.js';
import { ApiError, asyncHandler } from './error.js';

// Validates the session cookie, loads the (still active) user, attaches req.user.
export const requireAuth = asyncHandler(async (req, _res, next) => {
  const token = req.cookies?.[config.cookieName];
  if (!token) throw new ApiError(401, 'Not authenticated');

  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    throw new ApiError(401, 'Session expired, please sign in again');
  }

  const { rows } = await query('SELECT * FROM users WHERE id = $1', [payload.sub]);
  const user = rows[0];
  if (!user || !user.is_active) throw new ApiError(401, 'Account is not active');

  // Signing out or changing the password raises users.token_version, which
  // makes every older session cookie invalid straight away.
  if (payload.ver !== user.token_version) {
    throw new ApiError(401, 'Your session ended, please sign in again');
  }

  req.user = user;
  next();
});

// Role gate. Usage: requireRole('admin')
export const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new ApiError(403, 'You do not have permission to do that'));
    }
    next();
  };
