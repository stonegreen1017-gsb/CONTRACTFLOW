import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { Button, Modal, Spinner } from './ui.jsx';
import { formatDate, statusLabel } from '../lib/format.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);

// Six weeks starting on Monday, so every month fits the same grid.
function buildGrid(view) {
  const first = startOfMonth(view);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
  return Array.from({ length: 42 }, (_, i) =>
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
  );
}

// A month grid where days the worker already has work on are blurred out, so
// only the free days stand out as pickable.
function FreeDayPicker({ busyDays, onPick }) {
  const [view, setView] = useState(() => startOfMonth(new Date()));
  const days = useMemo(() => buildGrid(view), [view]);

  return (
    <div className="mt-2 rounded-xl border border-slate-200 bg-white p-2">
      <div className="mb-1 flex items-center justify-between">
        <Button type="button" variant="ghost" size="sm" onClick={() => setView(addMonths(view, -1))}>
          ‹
        </Button>
        <span className="text-xs font-semibold text-slate-700">
          {view.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </span>
        <Button type="button" variant="ghost" size="sm" onClick={() => setView(addMonths(view, 1))}>
          ›
        </Button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold uppercase text-slate-400">
        {WEEKDAYS.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>

      <div className="mt-1 grid grid-cols-7 gap-1">
        {days.map((day) => {
          const key = ymd(day);
          const busy = busyDays.has(key);
          const inMonth = day.getMonth() === view.getMonth();
          return (
            <button
              key={key}
              type="button"
              disabled={busy}
              onClick={() => onPick(key)}
              title={busy ? 'This worker already has work that day' : 'Free — move the work here'}
              className={`h-8 rounded-md text-xs font-semibold transition ${
                busy
                  ? 'cursor-not-allowed bg-slate-100 text-slate-400 opacity-40 blur-[1.5px]'
                  : inMonth
                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : 'bg-white text-slate-300 hover:bg-slate-50'
              }`}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>

      <p className="mt-2 text-[11px] text-slate-500">
        Blurred days already have work for this worker — pick a clear day.
      </p>
    </div>
  );
}

// One worker's already-planned works, with a way to open a work for editing or
// move it to a free day.
function WorkerReview({ worker, date, limit, onMoved }) {
  const [pickerFor, setPickerFor] = useState(null);
  const [busyDays, setBusyDays] = useState(new Set());
  const [loadingDays, setLoadingDays] = useState(false);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState('');

  async function openPicker(contractId) {
    setPickerFor(contractId);
    setError('');
    setLoadingDays(true);
    try {
      const from = ymd(new Date());
      const to = ymd(new Date(Date.now() + 120 * 24 * 60 * 60 * 1000));
      const data = await api(`/calendar?${new URLSearchParams({ from, to, userId: worker.userId })}`);
      setBusyDays(new Set((data.events || []).map((e) => e.date)));
    } catch {
      setBusyDays(new Set());
    } finally {
      setLoadingDays(false);
    }
  }

  async function move(contractId, newDate) {
    setMoving(true);
    setError('');
    try {
      await api('/calendar/assignments', {
        method: 'PATCH',
        body: { contractId, userId: worker.userId, date: newDate },
      });
      setPickerFor(null);
      await onMoved();
    } catch (err) {
      setError(err.message || 'Could not move the work');
    } finally {
      setMoving(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
      <p className="text-xs font-semibold text-amber-900">
        {worker.name} — {worker.total} work{worker.total === 1 ? '' : 's'} on {formatDate(date)}{' '}
        <span className="font-normal">(limit {limit})</span>
      </p>

      <ul className="space-y-2">
        {worker.contracts.map((c) => (
          <li key={c.id} className="rounded-lg bg-white p-2 ring-1 ring-amber-200">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-slate-900">{c.title}</p>
                <p className="truncate text-[11px] text-slate-500">
                  {c.clientName} · {statusLabel(c.status)}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Link
                  to={`/admin/contracts/${c.id}`}
                  className="rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 ring-1 ring-slate-300 hover:bg-slate-50"
                >
                  Open work
                </Link>
                <button
                  type="button"
                  onClick={() => (pickerFor === c.id ? setPickerFor(null) : openPicker(c.id))}
                  className="rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                >
                  {pickerFor === c.id ? 'Cancel' : 'Postpone'}
                </button>
              </div>
            </div>

            {pickerFor === c.id && (
              <div>
                {loadingDays ? (
                  <p className="mt-2 flex items-center gap-2 text-[11px] text-slate-500">
                    <Spinner className="h-3 w-3" /> Checking free days…
                  </p>
                ) : (
                  <FreeDayPicker
                    busyDays={busyDays}
                    onPick={(newDate) => move(c.id, newDate)}
                  />
                )}
                {moving && <p className="mt-1 text-[11px] text-slate-500">Moving…</p>}
              </div>
            )}
          </li>
        ))}

        {worker.tasks.map((t) => (
          <li key={`t-${t.id}`} className="text-[11px] text-amber-900">
            Task due that day: {t.title} · {t.contractTitle}
          </li>
        ))}
      </ul>

      {error && <p className="text-[11px] font-medium text-red-600">{error}</p>}
    </div>
  );
}

// Shows what the picked workers already have on the chosen day. Stays quiet
// until someone is at the daily limit; then it warns and offers a review box.
export function ScheduleConflicts({ date, userIds, excludeContractId, onChanged }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const key = [...(userIds || [])].sort((a, b) => a - b).join(',');

  useEffect(() => {
    if (!date || !key) {
      setData(null);
      return;
    }
    let active = true;
    setLoading(true);
    const qs = new URLSearchParams({ date, userIds: key });
    if (excludeContractId) qs.set('excludeContractId', String(excludeContractId));

    api(`/calendar/conflicts?${qs}`)
      .then((d) => {
        if (active) setData(d);
      })
      .catch(() => {
        if (active) setData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [date, key, excludeContractId, version]);

  if (!date || !key) return null;
  if (loading && !data) {
    return (
      <p className="flex items-center gap-2 text-xs text-slate-400">
        <Spinner className="h-3.5 w-3.5" /> Checking who is busy that day…
      </p>
    );
  }

  const limit = data?.limit ?? 2;
  const workers = data?.workers || [];
  const atLimit = workers.filter((w) => w.total >= limit);
  const partlyBusy = workers.filter((w) => w.total > 0 && w.total < limit);

  async function refresh() {
    setVersion((v) => v + 1);
    if (onChanged) await onChanged();
  }

  return (
    <div className="space-y-2">
      {atLimit.length > 0 ? (
        <div className="space-y-2 rounded-lg bg-red-50 px-3 py-2.5 ring-1 ring-red-200">
          <p className="flex items-start gap-1.5 text-xs font-semibold text-red-800">
            <span aria-hidden>⚠</span>
            <span>
              {atLimit.map((w) => `${w.name} already has ${w.total} works`).join('; ')} planned on{' '}
              {formatDate(date)} — a worker can only do {limit} a day.
            </span>
          </p>
          <Button type="button" size="sm" variant="danger" onClick={() => setReviewOpen(true)}>
            Review the day
          </Button>
        </div>
      ) : partlyBusy.length > 0 ? (
        <p className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 ring-1 ring-sky-200">
          {partlyBusy.map((w) => `${w.name} already has ${w.total} work${w.total === 1 ? '' : 's'}`).join('; ')}{' '}
          that day — still under the {limit}-a-day limit.
        </p>
      ) : (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
          Free on that day — nobody you picked has work planned yet.
        </p>
      )}

      <Modal
        open={reviewOpen}
        title={`Review ${formatDate(date)}`}
        onClose={() => setReviewOpen(false)}
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-500">
            These workers are already at their {limit}-works-a-day limit. Open a work if you need to
            edit it, or postpone the less important one to a free day — blurred days already have
            work on them.
          </p>
          {atLimit.length === 0 ? (
            <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 ring-1 ring-emerald-200">
              Nothing left over the limit on this day.
            </p>
          ) : (
            atLimit.map((w) => (
              <WorkerReview
                key={w.userId}
                worker={w}
                date={date}
                limit={limit}
                onMoved={refresh}
              />
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}
