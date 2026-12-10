import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db/index.js';
import { startScheduler } from './jobs/scheduler.js';
import { sendAlert } from './lib/alerts.js';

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

// A crash nobody sees is worse than a noisy webhook. These alerts do not stop
// the process: the platform decides about restarts.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
  sendAlert('error', 'Unhandled promise rejection', { error: String(reason) });
});

// An uncaught exception leaves the process in an unknown state. Tell the
// webhook, then let the platform restart a clean process.
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  sendAlert('error', 'Uncaught exception', { error: err?.message });
  setTimeout(() => process.exit(1), 1000).unref();
});
