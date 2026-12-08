import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { Button, Card, EmptyState, ErrorText, Spinner, StatusBadge } from '../../components/ui.jsx';
import { formatDate } from '../../lib/format.js';

function StatCard({ label, value, tone = 'slate' }) {
  const tones = {
    slate: 'text-slate-900',
    blue: 'text-blue-600',
    emerald: 'text-emerald-600',
    red: 'text-red-600',
  };
  return (
    <Card className="space-y-1">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`text-2xl font-bold ${tones[tone]}`}>{value}</p>
    </Card>
  );
}

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api('/dashboard')
      .then((d) => {
        if (active) setData(d);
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

  const { contracts, tasks, workers, needsAttention, recentFeedback } = data;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Dashboard</h1>
        <p className="text-sm text-slate-500">An overview of your contracts and team.</p>
      </div>

      <ErrorText>{error}</ErrorText>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Contracts" value={contracts.total} />
        <StatCard label="In Progress" value={contracts.in_progress} tone="blue" />
        <StatCard label="Overdue" value={contracts.overdue} tone="red" />
        <StatCard label="Completed" value={contracts.completed} tone="emerald" />
        <StatCard label="Open Tasks" value={tasks.open} tone={tasks.open > 0 ? 'blue' : 'slate'} />
        <StatCard label="Active Workers" value={`${workers.active}/${workers.total}`} />
      </div>

      <div className="flex flex-wrap gap-2">
        <Link to="/admin/contracts">
          <Button>+ New contract</Button>
        </Link>
        <Link to="/admin/workers">
          <Button variant="secondary">Manage workers</Button>
        </Link>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">Needs attention</h2>
          <Link to="/admin/contracts" className="text-xs font-medium text-slate-500 hover:text-slate-900">
            View all
          </Link>
        </div>

        {needsAttention.length === 0 ? (
          <EmptyState title="All clear" description="No open or overdue contracts right now." />
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {needsAttention.map((c) => (
              <Link key={c.id} to={`/admin/contracts/${c.id}`} className="block">
                <Card className="flex items-center justify-between gap-3 transition hover:ring-slate-300">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{c.title}</p>
                    <p className="truncate text-xs text-slate-500">
                      {c.clientName} · due {formatDate(c.dueDate)}
                    </p>
                  </div>
                  <StatusBadge status={c.status} />
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Recent feedback</h2>
        {recentFeedback.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 bg-white/50 px-4 py-6 text-center text-sm text-slate-500">
            No worker notes yet.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {recentFeedback.map((f) => (
              <Card key={f.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-medium text-slate-700">{f.authorName}</span>
                  <span>{formatDate(f.createdAt)}</span>
                </div>
                <p className="text-sm text-slate-700">{f.message}</p>
                <Link
                  to={`/admin/contracts/${f.contractId}`}
                  className="inline-block text-xs font-medium text-slate-500 hover:text-slate-900"
                >
                  {f.contractTitle}
                </Link>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
