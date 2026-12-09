// Reads a backup file and prints what is inside. It does not touch the
// database. Run with: npm run check-backup -- <path-to-backup.json.gz>
import { inspectBackupFile } from '../lib/backup.js';

const path = process.argv[2];
if (!path) {
  console.error('Usage: npm run check-backup -- <path-to-backup.json.gz>');
  process.exit(1);
}

inspectBackupFile(path)
  .then((info) => {
    const when = info.createdAt ? new Date(info.createdAt).toLocaleString() : 'unknown';
    console.log(`File:    ${path}`);
    console.log(`Made on: ${when}`);
    console.log(`Tables:  ${Object.keys(info.counts).length}`);
    console.log(`Rows:    ${info.total}`);
    for (const [name, n] of Object.entries(info.counts)) {
      console.log(`  ${name.padEnd(24)} ${n}`);
    }
  })
  .catch((err) => {
    console.error('Check failed:', err.message);
    process.exitCode = 1;
  });
