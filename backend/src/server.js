import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db/index.js';
import { startScheduler } from './jobs/scheduler.js';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`ContractFlow API listening on http://localhost:${config.port}`);
  startScheduler();
});

async function shutdown(signal) {
  console.log(`\nReceived ${signal}, shutting down...`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
