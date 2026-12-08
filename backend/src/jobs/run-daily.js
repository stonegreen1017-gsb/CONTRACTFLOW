// One-shot daily notification pass for external schedulers (cron / Task
// Scheduler / cloud cron). Usage: npm run cron:daily
import { pool } from '../db/index.js';
import { runDailyChecks } from './daily.js';

runDailyChecks()
  .then((result) => {
    console.log('[cron] result', result);
  })
  .catch((err) => {
    console.error('[cron] failed:', err?.message || err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
