import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { Button, Card, EmptyState, ErrorText, Select, Spinner, StatusBadge } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDate, todayISO } from '../lib/format.js';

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
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

function chipClass(event) {
  if (event.late) return 'bg-red-50 text-red-700 ring-red-200';
  if (event.status === 'completed') return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
  if (event.kind === 'task') return 'bg-sky-50 text-sky-700 ring-sky-200';
  if (event.status === 'in_progress') return 'bg-blue-50 text-blue-700 ring-blue-200';
  return 'bg-slate-50 text-slate-700 ring-slate-200';
}

export default function Calendar() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [view, setView] = useState(() => startOfMonth(new Date()));
  const [selectedDay, setSelectedDay] = useState(todayISO());
  const [events, setEvents] = useState([]);
  const [overdue, setOverdue] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [workers, setWorkers] = useState([]);
  const [workerFilter, setWorkerFilter] = useState('');

  const days = useMemo(() => buildGrid(view), [view]);
  const from = ymd(days[0]);
  const to = ymd(days[41]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = new URLSearchParams({ from, to });
    if (isAdmin && workerFilter) qs.set('userId', workerFilter);

    api(`/calendar?${qs}`)
      .then((data) => {
        if (!active) return;
        setEvents(data.events || []);
        setOverdue(data.overdue || []);
        setError('');
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [from, to, workerFilter, isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    api('/users?role=worker')
      .then((d) => setWorkers(d.users))
      .catch(() => setWorkers([]));
  }, [isAdmin]);

  const byDay = useMemo(() => {
    const map = new Map();
    for (const event of events) {
      if (!map.has(event.date)) map.set(event.date, []);
      map.get(event.date).push(event);
    }
    return map;
  }, [events]);

  const dayEvents = byDay.get(selectedDay) || [];
  const monthLabel = view.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const detailHref = (contractId) =>
    isAdmin ? `/admin/contracts/${contractId}` : `/my-work/${contractId}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Calendar</h1>
          <p className="text-sm text-slate-500">
            {isAdmin
              ? 'Every planned job, due task and delay across the team.'
              : 'Your planned work, due tasks and anything running late.'}
          </p>
        </div>
        {isAdmin && (
          <Select
            value={workerFilter}
            onChange={(e) => setWorkerFilter(e.target.value)}
            className="w-full sm:w-56"
          >
            <option value="">All workers</option>
            {workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => setView(addMonths(view, -1))}>
              ‹
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setView(addMonths(view, 1))}>
              ›
            </Button>
          </div>
          <p className="text-sm font-semibold text-slate-900">{monthLabel}</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              const now = new Date();
              setView(startOfMonth(now));
              setSelectedDay(todayISO());
            }}
          >
            Today
          </Button>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase text-slate-400">
          {WEEKDAYS.map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {days.map((day) => {
            const key = ymd(day);
            const list = byDay.get(key) || [];
            const inMonth = day.getMonth() === view.getMonth();
            const isToday = key === todayISO();
            const isSelected = key === selectedDay;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedDay(key)}
                className={`min-h-[62px] rounded-lg border p-1 text-left align-top transition sm:min-h-[86px] ${
                  isSelected
                    ? 'border-slate-900 bg-slate-50'
                    : inMonth
                      ? 'border-slate-200 bg-white hover:bg-slate-50'
                      : 'border-slate-100 bg-slate-50/60'
                }`}
              >
                <span
                  className={`inline-grid h-6 w-6 place-items-center rounded-full text-xs font-semibold ${
                    isToday
                      ? 'bg-slate-900 text-white'
                      : inMonth
                        ? 'text-slate-700'
                        : 'text-slate-300'
                  }`}
                >
                  {day.getDate()}
                </span>

                {/* Phones: just show how much is planned */}
                <span className="mt-1 flex sm:hidden">
                  {list.length > 0 && (
                    <span
                      className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold ${
                        list.some((e) => e.late) ? 'bg-red-600 text-white' : 'bg-slate-900 text-white'
                      }`}
                    >
                      {list.length}
                    </span>
                  )}
                </span>

                {/* Tablets and up: titles */}
                <span className="mt-1 hidden flex-col gap-0.5 sm:flex">
                  {list.slice(0, 2).map((event) => (
                    <span
                      key={event.id}
                      className={`truncate rounded px-1 py-0.5 text-[10px] font-medium ring-1 ${chipClass(event)}`}
                    >
                      {event.kind === 'task' ? '◦ ' : ''}
                      {event.title}
                    </span>
                  ))}
                  {list.length > 2 && (
                    <span className="text-[10px] font-medium text-slate-400">
                      +{list.length - 2} more
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-slate-900" /> planned work
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-sky-500" /> task due
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> completed
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-red-600" /> late
          </span>
        </div>
      </Card>

      <ErrorText>{error}</ErrorText>

      <div>
        <h2 className="text-base font-semibold text-slate-900">{formatDate(selectedDay)}</h2>
        <p className="mb-2 text-xs text-slate-500">
          {dayEvents.length === 0 ? 'Nothing planned.' : `${dayEvents.length} item(s)`}
        </p>

        {loading ? (
          <div className="flex justify-center py-6 text-slate-400">
            <Spinner className="h-6 w-6" />
          </div>
        ) : dayEvents.length === 0 ? (
          <EmptyState
            title="Nothing on this day"
            description={
              isAdmin
                ? 'Pick another day, or assign a contract with a work date.'
                : 'Enjoy the quiet — the office has not planned anything for you.'
            }
          />
        ) : (
          <div className="space-y-2">
            {dayEvents.map((event) => (
              <Link key={event.id} to={detailHref(event.contractId)}>
                <Card className={`space-y-2 transition hover:bg-slate-50 ${event.late ? 'ring-red-300' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{event.title}</p>
                      <p className="truncate text-xs text-slate-500">
                        {event.kind === 'task'
                          ? `Task on ${event.contractTitle} · ${event.clientName}`
                          : `${event.clientName}${event.workers?.length ? ` · ${event.workers.join(', ')}` : ''}`}
                      </p>
                    </div>
                    <StatusBadge status={event.status} />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span>{event.kind === 'task' ? 'Due' : 'Planned'} {formatDate(event.date)}</span>
                    {event.kind === 'contract' && event.dueDate && (
                      <span>· contract due {formatDate(event.dueDate)}</span>
                    )}
                    {event.kind === 'contract' && event.progress?.total > 0 && (
                      <span>
                        · {event.progress.completed}/{event.progress.total} tasks
                      </span>
                    )}
                    {event.kind === 'contract' && !event.accepted && (
                      <span className="font-medium text-amber-600">· not accepted yet</span>
                    )}
                    {event.late && <span className="font-semibold text-red-600">· late</span>}
                  </div>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>

      <div>
        <h2 className="text-base font-semibold text-slate-900">Running late</h2>
        <p className="mb-2 text-xs text-slate-500">
          Overdue contracts, so you can re-plan the days around them.
        </p>
        {overdue.length === 0 ? (
          <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 ring-1 ring-emerald-200">
            Nothing overdue. Nice.
          </p>
        ) : (
          <div className="space-y-2">
            {overdue.map((item) => (
              <Link key={item.contractId} to={detailHref(item.contractId)}>
                <Card className="flex items-center justify-between gap-3 ring-red-200 transition hover:bg-red-50/40">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{item.title}</p>
                    <p className="truncate text-xs text-slate-500">
                      {item.clientName} · was due {formatDate(item.dueDate)} ·{' '}
                      {item.openTasks} open task{item.openTasks === 1 ? '' : 's'}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700 ring-1 ring-red-200">
                    Overdue
                  </span>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
