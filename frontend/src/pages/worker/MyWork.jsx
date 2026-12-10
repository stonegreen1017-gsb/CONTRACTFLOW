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
import { isNetworkError } from '../../lib/offline.js';
import { saveCache, readCache } from '../../lib/cache.js';

// Overview of the worker's assigned contracts. Open work is the default tab;
// finished work goes to the archive so the list does not grow forever.
export default function MyWork() {
  const [contracts, setContracts] = useState([]);
  const [counts, setCounts] = useState({ open: 0, done: 0 });
  const [tab, setTab] = useState('open');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [accepting, setAccepting] = useState(null);
  const [offlineCopy, setOfflineCopy] = useState(false);

  async function load(which = tab) {
    setLoading(true);
    try {
      const data = await api(`/me/work?status=${which}`);
      saveCache(`work_list_${which}`, data);
      setContracts(data.contracts);
      setCounts(data.counts || { open: 0, done: 0 });
      setOfflineCopy(false);
      setError('');
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = readCache(`work_list_${which}`);
        if (cached) {
          setContracts(cached.contracts || []);
          setCounts(cached.counts || { open: 0, done: 0 });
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
    load(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    const onSynced = () => load(tab);
    window.addEventListener('cf:synced', onSynced);
    window.addEventListener('online', onSynced);
    return () => {
      window.removeEventListener('cf:synced', onSynced);
      window.removeEventListener('online', onSynced);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  async function accept(contractId) {
    setAccepting(contractId);
    setError('');
    try {
      await api(`/me/contracts/${contractId}/accept`, { method: 'POST' });
      await load(tab);
    } catch (err) {
      setError(err.message);
    } finally {
      setAccepting(null);
    }
  }

  const tabs = [
    { value: 'open', label: `Open (${counts.open})` },
    { value: 'done', label: `Done (${counts.done})` },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">My Work</h1>
        <p className="text-sm text-slate-500">Your assigned contracts, most urgent first.</p>
      </div>

      <div className="flex gap-1 rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Work filter">
        {tabs.map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => setTab(t.value)}
            className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium transition ${
              tab === t.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <ErrorText>{error}</ErrorText>

      {offlineCopy && (
        <p className="rounded-lg bg-slate-100 px-3 py-2 text-center text-sm text-slate-700 ring-1 ring-slate-200">
          Offline copy. New work will show up when you are back online.
        </p>
      )}

      {loading ? (
        <div className="flex justify-center py-10 text-slate-400">
          <Spinner className="h-7 w-7" />
        </div>
      ) : contracts.length === 0 ? (
        <EmptyState
          title={tab === 'done' ? 'No finished work yet' : 'Nothing assigned yet'}
          description={
            tab === 'done'
              ? 'Contracts you finish will be kept here.'
              : 'When the boss assigns you work, it will show up here.'
          }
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
                !c.manuallyClosed &&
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
