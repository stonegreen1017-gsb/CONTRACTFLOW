// In-process scheduler: runs the daily notification pass every morning at 09:00
// (server local time). Set DISABLE_CRON=true to turn it off (e.g. when an
// external scheduler calls `npm run cron:daily` instead).
import { runDailyChecks } from './daily.js';

const RUN_HOUR = 9; // 9am

function msUntilNextRun() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(RUN_HOUR, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next - now;
}

export function startScheduler() {
  if (process.env.DISABLE_CRON === 'true') {
    console.log('[cron] disabled via DISABLE_CRON');
    return;
  }

  const schedule = () => {
    const delay = msUntilNextRun();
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

  schedule();
}
