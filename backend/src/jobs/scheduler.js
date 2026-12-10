// In-process scheduler:
//  - the daily reminder pass every morning at 09:00
//  - a full data backup every night at 02:00
// Both use the business timezone, not the server's own.
//
// DISABLE_CRON=true turns off the reminder pass only. Backups keep running: a
// small company cannot afford to lose the data just because messages are
// paused. Set DISABLE_BACKUP_SCHEDULE=true to turn the backup timer off too.
import { runDailyChecks, cleanupOldRows } from './daily.js';
import { runBackup } from '../lib/backup.js';
import { query } from '../db/index.js';
import { config } from '../config.js';
import { sendAlert } from '../lib/alerts.js';

const RUN_HOUR = 9; // 9am, notification checks
const BACKUP_HOUR = 2; // 2am, data backup
const CATCH_UP_MS = 20 * 60 * 60 * 1000; // a backup older than this is overdue

// How far the business clock is from UTC at this moment.
function zoneOffsetMs(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: config.businessTz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
    .formatToParts(date)
    .reduce((acc, p) => (p.type === 'literal' ? acc : { ...acc, [p.type]: p.value }), {});
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second)
  );
  return asUtc - date.getTime();
}

// The next time the business clock reads `hour:00`.
function nextRunAt(hour, from = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.businessTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .formatToParts(from)
    .reduce((acc, p) => (p.type === 'literal' ? acc : { ...acc, [p.type]: p.value }), {});
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);

  for (let add = 0; add <= 2; add += 1) {
    // Walk forward a day at a time until the target is still in the future.
    const guess = new Date(Date.UTC(year, month - 1, day + add, hour, 0, 0));
    for (let i = 0; i < 2; i += 1) {
      guess.setTime(guess.getTime() - zoneOffsetMs(guess));
    }
    if (guess.getTime() > from.getTime() + 1000) return guess.getTime();
  }
  // Two days is always enough; keep the timer alive even if it was not.
  return from.getTime() + 24 * 60 * 60 * 1000;
}

async function runBackupAndReport(kind) {
  try {
    const result = await runBackup(kind);
    console.log(`[backup] wrote ${result.name} (${result.body.length} bytes)`);
    if (result.offsite.attempted && !result.offsite.ok) {
      console.error('[backup] off-site copy failed:', result.offsite.error);
      sendAlert('error', 'Off-site backup failed', { error: result.offsite.error });
    } else if (!result.offsite.attempted) {
      console.warn('[backup] no off-site copy is configured');
    }
  } catch (err) {
    console.error('[backup] failed:', err?.message || err);
    sendAlert('error', 'Backup failed', { error: err?.message });
  }
}

// Free hosts sleep when idle, so a 02:00 timer can be missed. On start, if the
// last good backup is more than a day old, make one now.
async function catchUpBackup() {
  try {
    const { rows } = await query(
      `SELECT created_at FROM backup_runs
        WHERE local_ok = TRUE OR offsite_ok = TRUE
        ORDER BY created_at DESC
        LIMIT 1`
    );
    const last = rows[0]?.created_at ? new Date(rows[0].created_at).getTime() : 0;
    if (last && Date.now() - last < CATCH_UP_MS) return;
    console.log('[backup] the last backup is old: making one now');
    await runBackupAndReport('catch-up');
  } catch (err) {
    console.error('[backup] catch-up check failed:', err?.message || err);
  }
}

export function startScheduler() {
  // Housekeeping runs even when messages and the backup timer are off.
  cleanupOldRows().catch((err) =>
    console.error('[cron] cleanup failed:', err?.message || err)
  );

  if (process.env.DISABLE_CRON === 'true') {
    console.log('[cron] reminder pass disabled via DISABLE_CRON');
  } else {
    const scheduleChecks = () => {
      const delay = nextRunAt(RUN_HOUR) - Date.now();
      setTimeout(async () => {
        try {
          await runDailyChecks();
        } catch (err) {
          console.error('[cron] daily checks failed:', err?.message || err);
          sendAlert('error', 'Daily reminder pass failed', { error: err?.message });
        }
        scheduleChecks(); // re-arm for the next day
      }, delay);
      console.log(
        `[cron] next daily check in ~${Math.round(delay / 60000)} min (09:00 ${config.businessTz})`
      );
    };
    scheduleChecks();
  }

  if (process.env.DISABLE_BACKUP_SCHEDULE === 'true') {
    console.log('[backup] timer disabled via DISABLE_BACKUP_SCHEDULE');
    return;
  }

  const scheduleBackup = () => {
    const delay = nextRunAt(BACKUP_HOUR) - Date.now();
    setTimeout(async () => {
      await runBackupAndReport('nightly');
      scheduleBackup(); // re-arm for the next night
    }, delay);
    console.log(
      `[backup] next backup in ~${Math.round(delay / 60000)} min (02:00 ${config.businessTz})`
    );
  };

  scheduleBackup();
  catchUpBackup();
}
