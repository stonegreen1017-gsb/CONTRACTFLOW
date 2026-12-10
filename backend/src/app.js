import crypto from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { config } from './config.js';
import { query } from './db/index.js';
import { authRouter } from './routes/auth.js';
import { meRouter } from './routes/me.js';
import { usersRouter } from './routes/users.js';
import { contractsRouter } from './routes/contracts.js';
import { clientsRouter } from './routes/clients.js';
import { tasksRouter } from './routes/tasks.js';
import { dashboardRouter } from './routes/dashboard.js';
import { calendarRouter } from './routes/calendar.js';
import { reportsRouter } from './routes/reports.js';
import { backupsRouter } from './routes/backups.js';
import { auditRouter } from './routes/audit.js';
import { notificationsRouter } from './routes/notifications.js';
import { notFound, errorHandler, asyncHandler } from './middleware/error.js';
import { runDailyChecks } from './jobs/daily.js';

const here = dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();

  // Behind a reverse proxy (nginx / Render / etc.) so secure cookies work.
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  // The app does not use the camera, the microphone or the location.
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // API answers are private and must not sit in a browser or proxy cache.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // A health check that really checks the database: a process that cannot read
  // data must not be reported as healthy.
  app.get('/api/health', async (_req, res) => {
    try {
      await query('SELECT 1');
      res.json({ ok: true, db: 'ok', time: new Date().toISOString(), tz: config.businessTz });
    } catch (err) {
      console.error('[health] database check failed:', err?.message || err);
      res.status(503).json({ ok: false, db: 'down', error: 'Database unavailable' });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/me', meRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/clients', clientsRouter);
  app.use('/api/contracts', contractsRouter);
  app.use('/api/tasks', tasksRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/calendar', calendarRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/backups', backupsRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/notifications', notificationsRouter);

  // External cron entry point, for hosts that sleep when idle (free tiers) or
  // when an external scheduler is preferred over the in-process 09:00 timer.
  // Requires CRON_SECRET; call it with the header "x-cron-secret: <secret>".
  app.all(
    '/api/cron/daily',
    asyncHandler(async (req, res) => {
      if (!config.cronSecret) return res.status(404).json({ error: 'Not found' });
      // Compare in constant time so the secret cannot be guessed by timing.
      const given = Buffer.from(String(req.get('x-cron-secret') || ''));
      const want = Buffer.from(config.cronSecret);
      const ok = given.length === want.length && crypto.timingSafeEqual(given, want);
      if (!ok) return res.status(401).json({ error: 'Unauthorized' });
      const result = await runDailyChecks();
      res.json({ ok: true, ...result });
    })
  );

  // In production the built React app is served from here as well.
  const distDir = join(here, '..', '..', 'frontend', 'dist');
  if (existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(join(distDir, 'index.html'));
    });
  }

  app.use('/api', notFound);
  app.use(errorHandler);

  return app;
}
