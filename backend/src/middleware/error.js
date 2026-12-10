// Error helpers shared by every route.
import { sendAlert } from '../lib/alerts.js';

export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// Wraps async route handlers so thrown errors reach the error middleware.
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

export function notFound(req, res) {
  res.status(404).json({ error: 'Not found' });
}

export function errorHandler(err, req, res, _next) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: err.message, details: err.details });
  }
  if (err?.name === 'ZodError') {
    // Surface the first message so the UI can show "An email or phone number is
    // required" instead of a generic "Validation failed".
    return res.status(400).json({
      error: err.issues?.[0]?.message || 'Validation failed',
      details: err.issues,
    });
  }
  // Postgres unique-violation
  if (err?.code === '23505') {
    return res.status(409).json({ error: 'That value is already in use.' });
  }
  // Postgres foreign-key violation
  if (err?.code === '23503') {
    return res.status(400).json({ error: 'Related record does not exist.' });
  }
  // Postgres check-constraint violation (e.g. a user with no email and no phone)
  if (err?.code === '23514') {
    return res.status(400).json({ error: 'Some required details are missing.' });
  }
  console.error(err);
  // Something broke that we did not plan for: tell the webhook so it is seen
  // without waiting for a worker to complain.
  sendAlert('error', `API error on ${req.method} ${req.originalUrl}`, {
    error: err?.message,
    where: String(err?.stack || '').split('\n')[1]?.trim(),
  });
  res.status(500).json({ error: 'Internal server error' });
}
