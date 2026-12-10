import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { asyncHandler } from '../middleware/error.js';
import { backupFile, runBackup, latestBackupRuns } from '../lib/backup.js';
import { config } from '../config.js';
import { logAudit } from '../lib/audit.js';
import { alertConfigured } from '../lib/alerts.js';

export const backupsRouter = Router();

// Whole-database copies, so admins only.
backupsRouter.use(requireAuth, requireRole('admin'));

// Download one full copy of all data as a .json.gz file.
backupsRouter.get(
  '/download',
  asyncHandler(async (req, res) => {
    const file = await backupFile();
    await logAudit(req, {
      action: 'backup_downloaded',
      summary: 'Downloaded a backup file',
    });
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    res.setHeader('Content-Length', file.body.length);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  })
);

// What the last runs did, and whether an off-site copy is set up.
backupsRouter.get(
  '/status',
  asyncHandler(async (_req, res) => {
    const runs = await latestBackupRuns(5);
    res.json({
      offsiteConfigured: !!config.backupUploadUrl,
      alertsConfigured: alertConfigured(),
      timezone: config.businessTz,
      runs,
    });
  })
);

// Make a backup now and send it off-site (when configured).
backupsRouter.post(
  '/run',
  csrfProtect,
  asyncHandler(async (req, res) => {
    const result = await runBackup('manual');
    await logAudit(req, {
      action: 'backup_sent',
      summary: result.offsite.ok
        ? 'Sent a backup off-site'
        : result.offsite.attempted
          ? 'Tried to send a backup off-site (failed)'
          : 'Made a backup file on the server',
      details: { file: result.name, offsite: result.offsite.offsite },
    });
    res.json({
      ok: result.localOk || result.offsite.ok,
      fileName: result.name,
      bytes: result.body.length,
      rows: result.rowsTotal,
      localOk: result.localOk,
      offsite: result.offsite,
    });
  })
);
