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

  // Plain SMS (for one-time sign-in codes). Reuses the Twilio account settings
  // above; TWILIO_SMS_FROM is an SMS-capable sender, not a WhatsApp number.
  sms: {
    twilio: {
      accountSid: process.env.TWILIO_ACCOUNT_SID || '',
      authToken: process.env.TWILIO_AUTH_TOKEN || '',
      from: process.env.TWILIO_SMS_FROM || '',
    },
  },

  otp: {
    ttlMinutes: parseInt(process.env.OTP_TTL_MINUTES || '10', 10),
    maxAttempts: parseInt(process.env.OTP_MAX_ATTEMPTS || '5', 10),
    // Minimum gap between two codes for the same number, in seconds.
    resendSeconds: parseInt(process.env.OTP_RESEND_SECONDS || '30', 10),
    // With no SMS/WhatsApp provider configured there is no way to deliver a
    // code, so the API returns it in the response (and logs it) to keep the
    // app usable. Set OTP_DEBUG=false to stop that once delivery works.
    showCodeWhenUndelivered: process.env.OTP_DEBUG !== 'false',
  },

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
