// In-process scheduler: the daily notification pass every morning at 09:00 and
// a full data backup every night at 02:00 (server local time). Set
// DISABLE_CRON=true to turn both off (e.g. when an external scheduler calls
// `npm run cron:daily` instead).
import { runDailyChecks } from './daily.js';
import { writeBackup } from '../lib/backup.js';

const RUN_HOUR = 9; // 9am, notification checks
const BACKUP_HOUR = 2; // 2am, data backup

function msUntilNextRun(hour) {
  const now = new Date();
  const next = new Date(now);
  next.setHours(hour, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next - now;
}

export function startScheduler() {
  if (process.env.DISABLE_CRON === 'true') {
    console.log('[cron] disabled via DISABLE_CRON');
    return;
  }

  const schedule = () => {
    const delay = msUntilNextRun(RUN_HOUR);
    setTimeout(async () => {
      try {
        await runDailyChecks();
      } catch (err) {
        console.error('[cron] daily checks failed:', err?.message || err);
      }
      schedule(); // re-arm for the next day
    }, delay);
    console.log(`[cron] next daily check in ~${Math.round(delay / 60000)} min (09:00 local)`);
  };

  const scheduleBackup = () => {
    const delay = msUntilNextRun(BACKUP_HOUR);
    setTimeout(async () => {
      try {
        const file = await writeBackup();
        console.log(`[backup] wrote ${file.name} (${file.body.length} bytes)`);
      } catch (err) {
        console.error('[backup] failed:', err?.message || err);
      }
      scheduleBackup(); // re-arm for the next night
    }, delay);
    console.log(`[cron] next backup in ~${Math.round(delay / 60000)} min (02:00 local)`);
  };

  schedule();
  scheduleBackup();
}
