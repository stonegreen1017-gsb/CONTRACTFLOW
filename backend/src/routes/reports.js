import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/error.js';
import { buildMonthlyReport, currentMonthValue } from '../lib/monthly-report.js';
import { buildExport } from '../lib/report-export.js';

export const reportsRouter = Router();

// Monthly reports cover the whole company's work, so admins only.
reportsRouter.use(requireAuth, requireRole('admin'));

const monthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick a month in the format YYYY-MM')
  .optional();

function resolveMonth(raw) {
  const month = monthSchema.parse(raw || undefined);
  return month || currentMonthValue();
}

// The numbers and lists shown on the Reports tab.
reportsRouter.get(
  '/monthly',
  asyncHandler(async (req, res) => {
    const report = await buildMonthlyReport(resolveMonth(req.query.month));
    report.generatedBy = req.user.name;
    res.json(report);
  })
);

// The same report as a Word, PDF or Excel download.
reportsRouter.get(
  '/monthly/export',
  asyncHandler(async (req, res) => {
    const month = resolveMonth(req.query.month);
    const format = z.enum(['pdf', 'docx', 'xlsx']).parse(req.query.format);

    const report = await buildMonthlyReport(month);
    report.generatedBy = req.user.name;

    const file = await buildExport(report, format);
    const filename = `ContractFlow-Monthly-Report-${month}.${file.extension}`;

    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', file.body.length);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  })
);
