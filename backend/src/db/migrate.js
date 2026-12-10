// Creates all tables / enum types. Run with: npm run migrate
import { applySchema, pool } from './apply-schema.js';

applySchema()
  .then(async () => {
    console.log('Schema applied successfully.');
    await pool.end();
  })
  .catch(async (err) => {
    console.error('Migration failed:', err.message);
    await pool.end();
    process.exit(1);
  });
