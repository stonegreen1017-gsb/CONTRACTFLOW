// Seeds a single admin plus four sample workers.
// Run with: npm run seed   (safe to run repeatedly - existing users are skipped)
import { pool } from './index.js';
import { hashPassword } from '../utils/password.js';

const ADMIN_PASSWORD = 'Admin@12345';
const WORKER_PASSWORD = 'Worker@12345';

const users = [
  {
    name: 'Admin (Boss)',
    email: 'admin@contractflow.test',
    countryCode: '+1',
    phone: '+15550000001',
    role: 'admin',
    password: ADMIN_PASSWORD,
  },
  { name: 'Worker One', email: null, countryCode: '+1', phone: '+15550000002', role: 'worker', password: WORKER_PASSWORD },
  { name: 'Worker Two', email: null, countryCode: '+1', phone: '+15550000003', role: 'worker', password: WORKER_PASSWORD },
  { name: 'Worker Three', email: null, countryCode: '+1', phone: '+15550000004', role: 'worker', password: WORKER_PASSWORD },
  { name: 'Worker Four', email: null, countryCode: '+1', phone: '+15550000005', role: 'worker', password: WORKER_PASSWORD },
];

async function seed() {
  for (const u of users) {
    const passwordHash = await hashPassword(u.password);
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, phone, country_code, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [u.name, u.email, u.phone, u.countryCode, passwordHash, u.role]
    );
    if (rows.length) {
      console.log(`Created ${u.role}: ${u.name} (${u.email || u.phone})`);
    } else {
      console.log(`Skipped (already exists): ${u.name}`);
    }
  }

  console.log('\nSeed complete. Sign-in credentials:');
  console.log(`  Admin   -> admin@contractflow.test  /  ${ADMIN_PASSWORD}`);
  console.log('  Workers -> login by phone number:');
  for (const w of users.filter((x) => x.role === 'worker')) {
    console.log(`             ${w.phone}  /  ${WORKER_PASSWORD}`);
  }

  await pool.end();
}

seed().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
