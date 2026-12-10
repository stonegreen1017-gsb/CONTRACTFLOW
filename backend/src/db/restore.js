// Puts a backup file back into the database. Destructive: it empties the
// tables in the file first. Run with:
//   CONFIRM_RESTORE=yes npm run restore -- ../backups/<file>
//
// On a production database one more switch is needed, so a copy of a command
// from a chat or a note cannot wipe live data by accident.
import { restoreBackup } from '../lib/backup.js';
import { pool } from './index.js';

const path = process.argv[2];
if (!path) {
  console.error('Usage: CONFIRM_RESTORE=yes npm run restore -- <path-to-backup.json.gz>');
  process.exit(1);
}

if (process.env.CONFIRM_RESTORE !== 'yes') {
  console.error(
    'Refusing to restore. This replaces the data in the database.\n' +
      'Run it again with CONFIRM_RESTORE=yes when you are sure.'
  );
  process.exit(1);
}

if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PRODUCTION_RESTORE !== 'yes') {
  console.error(
    'Refusing to restore into production.\n' +
      'Take the app offline first, then add ALLOW_PRODUCTION_RESTORE=yes.'
  );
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
