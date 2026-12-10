import { api } from '../api/client.js';

// ---- Status helpers -------------------------------------------------------
export const STATUS_META = {
  pending: { label: 'Pending', badge: 'bg-slate-100 text-slate-700 ring-slate-200' },
  in_progress: { label: 'In Progress', badge: 'bg-blue-100 text-blue-700 ring-blue-200' },
  completed: { label: 'Completed', badge: 'bg-emerald-100 text-emerald-700 ring-emerald-200' },
  overdue: { label: 'Overdue', badge: 'bg-red-100 text-red-700 ring-red-200' },
};

export const STATUS_OPTIONS = Object.keys(STATUS_META);

export function statusLabel(status) {
  return STATUS_META[status]?.label || status;
}

export function statusBadgeClass(status) {
  return STATUS_META[status]?.badge || 'bg-slate-100 text-slate-700 ring-slate-200';
}

// ---- Date helpers ---------------------------------------------------------

// The office timezone, sent by the server with /api/me. Until it arrives the
// phone's own clock is a fine fallback.
let businessTz = null;

export function setBusinessTz(tz) {
  businessTz = tz || null;
}

// Today's date in the office calendar, as YYYY-MM-DD.
export function todayISO() {
  if (businessTz) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: businessTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
        .formatToParts(new Date())
        .reduce((acc, p) => (p.type === 'literal' ? acc : { ...acc, [p.type]: p.value }), {});
      return `${parts.year}-${parts.month}-${parts.day}`;
    } catch {
      // Fall through to the phone clock.
    }
  }
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

// A plain YYYY-MM-DD date is a calendar day, not an instant: parse it in local
// time so it never renders as the day before in western timezones. Timestamps
// (createdAt etc.) still go through the normal parser.
export function parseDate(value) {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDate(value) {
  const d = parseDate(value);
  if (!d) return '—';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

// Date plus the time of day, for the change log.
export function formatDateTime(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function isOverdue(value, completed) {
  if (completed || !value) return false;
  // Compare calendar days on the office clock. A phone in another timezone
  // must not paint a job red a day early.
  return String(value).slice(0, 10) < todayISO();
}

export { api };
