import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorText,
  ProgressBar,
  Spinner,
  StatusBadge,
} from '../../components/ui.jsx';
import { formatDate } from '../../lib/format.js';

// Overview of the worker's assigned contracts, sorted by due date.
export default function MyWork() {
  const [contracts, setContracts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [accepting, setAccepting] = useState(null);

  async function load() {
    try {
      const data = await api('/me/work');
      setContracts(data.contracts);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function accept(contractId) {
    setAccepting(contractId);
    setError('');
    try {
      await api(`/me/contracts/${contractId}/accept`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setAccepting(null);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">My Work</h1>
        <p className="text-sm text-slate-500">Your assigned contracts, most urgent first.</p>
      </div>

      <ErrorText>{error}</ErrorText>

      {loading ? (
        <div className="flex justify-center py-10 text-slate-400">
          <Spinner className="h-7 w-7" />
        </div>
      ) : contracts.length === 0 ? (
        <EmptyState
          title="Nothing assigned yet"
          description="When the boss assigns you work, it will show up here."
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {contracts.map((c) => (
            <Card key={c.id} className="space-y-3">
              <Link to={`/my-work/${c.id}`} className="block space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold text-slate-900">{c.title}</p>
                    <p className="truncate text-sm text-slate-500">{c.clientName}</p>
                  </div>
                  <StatusBadge status={c.status} />
                </div>

                {c.scheduledDate && (
                  <p className="rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200">
                    Planned for {formatDate(c.scheduledDate)}
                  </p>
                )}

                {c.myOverdue > 0 && (
                  <p className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 ring-1 ring-red-200">
                    {c.myOverdue} overdue task{c.myOverdue > 1 ? 's' : ''}
                  </p>
                )}

                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Next due {formatDate(c.nextDue)}</span>
                  <span>
                    {c.progress.completed}/{c.progress.total} of my tasks · {c.progress.percent}%
                  </span>
                </div>
                <ProgressBar percent={c.progress.percent} />
              </Link>

              {c.isContractAssigned &&
                (c.accepted ? (
                  <p className="flex items-center gap-1 text-xs font-medium text-emerald-700">
                    ✓ You accepted this work
                  </p>
                ) : (
                  <Button
                    size="sm"
                    className="w-full"
                    onClick={() => accept(c.id)}
                    disabled={accepting === c.id}
                  >
                    {accepting === c.id ? <Spinner className="h-4 w-4" /> : 'Accept work'}
                  </Button>
                ))}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
