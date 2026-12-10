import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { Card, EmptyState, ErrorText, ProgressBar, Spinner, StatusBadge } from '../../components/ui.jsx';
import { formatDate } from '../../lib/format.js';
import { isNetworkError } from '../../lib/offline.js';
import { saveCache, readCache } from '../../lib/cache.js';

function TaskRow({ task, tone }) {
  return (
    <Link
      to={`/my-work/${task.contractId}`}
      className="flex items-start justify-between gap-3 rounded-lg bg-white px-3 py-2.5 ring-1 ring-slate-200 hover:ring-slate-300"
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-slate-900">{task.title}</p>
        <p className="truncate text-xs text-slate-500">
          {task.contractTitle} · {task.clientName}
        </p>
      </div>
      <span className={`shrink-0 text-xs font-medium ${tone}`}>{formatDate(task.dueDate)}</span>
    </Link>
  );
}

// The one screen a worker opens in the morning: what is planned for today,
// what is late, and what is due next. No message is needed for this.
export default function Today() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [offlineCopy, setOfflineCopy] = useState(false);

  async function load() {
    try {
      const res = await api('/me/today');
      saveCache('today', res);
      setData(res);
      setOfflineCopy(false);
      setError('');
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = readCache('today');
        if (cached) {
          setData(cached);
          setOfflineCopy(true);
          setError('');
          return;
        }
      }
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    const onSynced = () => load();
    window.addEventListener('cf:synced', onSynced);
    window.addEventListener('online', onSynced);
    return () => {
      window.removeEventListener('cf:synced', onSynced);
      window.removeEventListener('online', onSynced);
    };
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-10 text-slate-400">
        <Spinner className="h-7 w-7" />
      </div>
    );
  }
  if (error && !data) return <ErrorText>{error}</ErrorText>;
  if (!data) return null;

  const nothing =
    data.planned.length === 0 &&
    data.late.length === 0 &&
    data.dueToday.length === 0 &&
    data.dueTomorrow.length === 0;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Today</h1>
        <p className="text-sm text-slate-500">{formatDate(data.date)} · your jobs and deadlines</p>
      </div>

      <ErrorText>{error}</ErrorText>

      {offlineCopy && (
        <p className="rounded-lg bg-slate-100 px-3 py-2 text-center text-sm text-slate-700 ring-1 ring-slate-200">
          Offline copy. New work will show up when you are back online.
        </p>
      )}

      {nothing ? (
        <EmptyState
          title="Nothing planned for today"
          description="New work from the office will show up here."
        />
      ) : null}

      {data.late.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-red-700">
            Late ({data.late.length})
          </h2>
          <div className="space-y-2 rounded-xl bg-red-50 p-2 ring-1 ring-red-200">
            {data.late.map((t) => (
              <TaskRow key={t.taskId} task={t} tone="text-red-700" />
            ))}
          </div>
        </section>
      )}

      {data.planned.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">Planned for today</h2>
          <div className="grid gap-2">
            {data.planned.map((c) => (
              <Link key={c.contractId} to={`/my-work/${c.contractId}`}>
                <Card className="space-y-2 transition hover:ring-slate-300">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{c.title}</p>
                      <p className="truncate text-xs text-slate-500">{c.clientName}</p>
                    </div>
                    <StatusBadge status={c.status} />
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>
                      {c.accepted ? '✓ Accepted' : c.myTasks > 0 ? 'Accept the work on its page' : 'Seen'}
                    </span>
                    <span>
                      {c.myDone}/{c.myTasks} of my tasks
                    </span>
                  </div>
                  {c.myTasks > 0 && (
                    <ProgressBar percent={Math.round((c.myDone / c.myTasks) * 100)} />
                  )}
                </Card>
              </Link>
            ))}
          </div>
        </section>
      )}

      {data.dueToday.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">Due today ({data.dueToday.length})</h2>
          <div className="space-y-2">
            {data.dueToday.map((t) => (
              <TaskRow key={t.taskId} task={t} tone="text-amber-700" />
            ))}
          </div>
        </section>
      )}

      {data.dueTomorrow.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">Due tomorrow</h2>
          <div className="space-y-2">
            {data.dueTomorrow.map((t) => (
              <TaskRow key={t.taskId} task={t} tone="text-slate-500" />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
