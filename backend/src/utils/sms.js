import { config } from '../config.js';

// Plain SMS delivery through Twilio. It reuses the Twilio account used for
// WhatsApp; only the sender is different (an SMS-capable number).
export function smsConfigured() {
  const t = config.sms.twilio;
  return !!(t.accountSid && t.authToken && t.from);
}

const SEND_TIMEOUT_MS = 10_000;

export async function sendSms(to, body) {
  const { accountSid, authToken, from } = config.sms.twilio;
  if (!smsConfigured()) throw new Error('SMS is not configured');

  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ From: from, To: to, Body: body }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || `Twilio SMS error ${res.status}`);
  return { id: data.sid };
}
