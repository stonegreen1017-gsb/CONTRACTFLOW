import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/error.js';
import { backupFile } from '../lib/backup.js';

export const backupsRouter = Router();

// Whole-database copies, so admins only.
backupsRouter.use(requireAuth, requireRole('admin'));

// Download one full copy of all data as a .json.gz file.
backupsRouter.get(
  '/download',
  asyncHandler(async (_req, res) => {
    const file = await backupFile();
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    res.setHeader('Content-Length', file.body.length);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  })
);
