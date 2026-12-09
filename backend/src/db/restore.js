// Puts a backup file back into the database. Destructive: it empties the
// tables in the file first. Run with: npm run restore -- ../backups/<file>
import { restoreBackup } from '../lib/backup.js';
import { pool } from './index.js';

const path = process.argv[2];
if (!path) {
  console.error('Usage: npm run restore -- <path-to-backup.json.gz>');
  process.exit(1);
}

restoreBackup(path)
  .then((counts) => {
    console.log('Restore done. Rows written:', counts);
  })
  .catch((err) => {
    console.error('Restore failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
