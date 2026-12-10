// Makes one backup right now, and sends it off-site when configured.
// Run with: npm run backup
import { runBackup } from '../lib/backup.js';
import { pool } from './index.js';

runBackup('manual')
  .then((result) => {
    console.log(`Backup written: ${result.path || '(only in memory)'} (${result.body.length} bytes)`);
    console.log('Rows per table:', result.counts);
    console.log(
      result.offsite.ok
        ? 'Off-site copy sent.'
        : result.offsite.attempted
          ? `Off-site copy failed: ${result.offsite.error}`
          : 'No off-site copy configured.'
    );
  })
  .catch((err) => {
    console.error('Backup failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
