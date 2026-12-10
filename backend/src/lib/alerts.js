// Error and uptime alerts.
//
// When something breaks at night nobody is watching the server, so a short
// message is posted to one webhook (Slack, Discord, ntfy or any endpoint that
// accepts {"text": "..."}). The same message is not repeated for 5 minutes,
// so one bad minute does not fill the channel.

const SEND_TIMEOUT_MS = 5000;
const REPEAT_MS = 5 * 60 * 1000;
const lastSent = new Map();

function text({ level, message, meta }) {
  const stamp = new Date().toISOString();
  const extra =
    meta && Object.keys(meta).length
      ? `\n${Object.entries(meta)
          .filter(([, v]) => v !== undefined && v !== null && v !== '')
          .map(([k, v]) => `${k}: ${String(v).slice(0, 300)}`)
          .join('\n')}`
      : '';
  return `${level === 'error' ? '🔴' : '⚠️'} ContractFlow ${level}\n${message}\nAt: ${stamp}${extra}`;
}

// Fire-and-forget. A failed alert must never break the request or the job.
export function sendAlert(level, message, meta = {}) {
  try {
    const url = process.env.ALERT_WEBHOOK_URL || '';
    if (!url) return;
    const body = text({ level, message, meta });
    const key = `${level}:${message}`;
    const now = Date.now();
    if (lastSent.get(key) && now - lastSent.get(key) < REPEAT_MS) return;
    lastSent.set(key, now);

    // ntfy takes plain text and a Title header; Slack, Discord and most other
    // webhooks take a JSON body with a text field.
    const isNtfy = /(^|\.)ntfy\.sh/i.test(new URL(url).hostname);
    fetch(url, {
      method: 'POST',
      headers: isNtfy
        ? { 'Content-Type': 'text/plain', Title: `ContractFlow ${level}` }
        : { 'Content-Type': 'application/json' },
      body: isNtfy ? body : JSON.stringify({ text: body, content: body }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    }).catch((err) => console.error('[alerts] send failed:', err?.message || err));
  } catch (err) {
    console.error('[alerts] error:', err?.message || err);
  }
}

export function alertConfigured() {
  return !!(process.env.ALERT_WEBHOOK_URL || '').trim();
}
