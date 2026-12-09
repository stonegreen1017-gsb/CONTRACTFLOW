// Writes one backup file right now. Run with: npm run backup
import { writeBackup } from '../lib/backup.js';
import { pool } from './index.js';

writeBackup()
  .then((file) => {
    console.log(`Backup written: ${file.path} (${file.body.length} bytes)`);
    console.log('Rows per table:', file.counts);
  })
  .catch((err) => {
    console.error('Backup failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
