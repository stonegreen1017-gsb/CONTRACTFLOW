import 'dotenv/config';

// Central place for all runtime configuration. Everything sensitive comes
// from environment variables so nothing secret is ever committed.
export const config = {
  env: process.env.NODE_ENV || 'development',
  isProd: (process.env.NODE_ENV || 'development') === 'production',
  port: parseInt(process.env.PORT || '4000', 10),

  databaseUrl:
    process.env.DATABASE_URL ||
    'postgres://postgres:postgres@localhost:5433/contractflow',

  // Verify the TLS certificate of the production database. Only turn this off
  // if your provider hands you a certificate no public CA can verify.
  dbSslRejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',

  jwtSecret: process.env.JWT_SECRET || 'dev-insecure-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',

  cookieName: process.env.COOKIE_NAME || 'cf_token',
  csrfCookieName: 'cf_csrf',
  cookieSecure: process.env.COOKIE_SECURE === 'true',

  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',

  // Shared secret for the external cron endpoint (POST/GET /api/cron/daily).
  // Needed on hosts that sleep when idle, where the in-process 09:00 timer
  // cannot fire. Leave blank to disable the endpoint entirely.
  cronSecret: process.env.CRON_SECRET || '',

  // How many works a worker can be planned for on one day. Once this many are
  // already planned, the boss sees a warning and can review / postpone.
  workerDailyLimit: parseInt(process.env.WORKER_DAILY_LIMIT || '2', 10),

  whatsapp: {
    provider: process.env.WHATSAPP_PROVIDER || '',
    twilio: {
      accountSid: process.env.TWILIO_ACCOUNT_SID || '',
      authToken: process.env.TWILIO_AUTH_TOKEN || '',
      from: process.env.TWILIO_WHATSAPP_FROM || '',
    },
    cloud: {
      token: process.env.WHATSAPP_CLOUD_TOKEN || '',
      phoneNumberId: process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || '',
    },
  },
};

if (config.isProd && config.jwtSecret === 'dev-insecure-secret-change-me') {
  // Fail loudly rather than shipping a known secret to production.
  throw new Error('JWT_SECRET must be set to a strong value in production.');
}
