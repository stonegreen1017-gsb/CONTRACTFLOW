import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Button, EmptyState, ErrorText, Select, Spinner } from '../../components/ui.jsx';
import { formatDateTime } from '../../lib/format.js';

const PAGE = 100;

const CATEGORIES = [
  { value: '', label: 'All changes' },
  { value: 'signin', label: 'Sign-ins' },
  { value: 'account', label: 'Passwords' },
  { value: 'user', label: 'Accounts' },
  { value: 'contract', label: 'Contracts' },
  { value: 'task', label: 'Work items' },
  { value: 'work', label: 'Work by the crew' },
  { value: 'client', label: 'Clients' },
  { value: 'backup', label: 'Backups' },
];

const ACTION_LABELS = {
  login: 'Sign in',
  login_failed: 'Failed sign-in',
  logout: 'Sign out',
  password_changed: 'Password',
  user_created: 'New account',
  user_updated: 'Account edit',
  user_deactivated: 'Deactivated',
  user_activated: 'Activated',
  contract_created: 'New contract',
  contract_updated: 'Contract edit',
  contract_closed: 'Closed',
  contract_reopened: 'Reopened',
  contract_deleted: 'Deleted',
  contract_restored: 'Restored',
  contract_assignments_changed: 'Workers',
  task_created: 'New work item',
  task_updated: 'Work item edit',
  task_deleted: 'Work item deleted',
  task_restored: 'Work item restored',
  task_assignments_changed: 'Workers',
  // What the crew did.
  task_completed: 'Task ticked',
  task_reopened: 'Task unticked',
  contract_accepted: 'Accepted',
  contract_completed: 'Part done',
  note_added: 'Note',
  client_created: 'New client',
  client_updated: 'Client edit',
  client_deleted: 'Client deleted',
  clients_imported: 'Clients linked',
  backup_downloaded: 'Backup',
  backup_sent: 'Backup sent',
};

function actionTone(action) {
  if (action === 'login_failed' || action.endsWith('_deleted') || action === 'user_deactivated') {
    return 'bg-red-50 text-red-700 ring-red-200';
  }
  if (action === 'login' || action === 'logout') {
    return 'bg-slate-100 text-slate-600 ring-slate-200';
  }
  if (action.startsWith('contract')) {
    return 'bg-blue-50 text-blue-700 ring-blue-200';
  }
  if (action.startsWith('task')) {
    return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
  }
  if (action.startsWith('user') || action === 'password_changed') {
    return 'bg-amber-50 text-amber-700 ring-amber-200';
  }
  if (action.startsWith('client')) {
    return 'bg-indigo-50 text-indigo-700 ring-indigo-200';
  }
  return 'bg-slate-100 text-slate-600 ring-slate-200';
}

const ROLE_LABELS = { admin: 'Admin', worker: 'Worker' };

export default function Activity() {
  const [category, setCategory] = useState('');
  const [entries, setEntries] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  async function fetchPage(offset, append) {
    const data = await api(
      `/audit?limit=${PAGE}&offset=${offset}&category=${encodeURIComponent(category)}`
    );
    setEntries((prev) => (append ? [...prev, ...data.entries] : data.entries));
    setTotal(data.total);
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api(`/audit?limit=${PAGE}&offset=0&category=${encodeURIComponent(category)}`)
      .then((data) => {
        if (!active) return;
        setEntries(data.entries);
        setTotal(data.total);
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
  }, [category, reload]);

  async function loadOlder() {
    setLoadingMore(true);
    try {
      await fetchPage(entries.length, true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Change log</h1>
        <p className="text-sm text-slate-500">
          Who signed in, what each person changed, and the work the crew did. Newest first.
        </p>
      </div>

      <div className="flex flex-col gap-2 rounded-xl bg-white p-3 ring-1 ring-slate-200 sm:flex-row sm:items-end sm:justify-between">
        <label className="block w-full sm:w-56">
          <span className="mb-1 block text-sm font-medium text-slate-700">Show</span>
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        </label>
        <div className="flex items-center justify-between gap-3 sm:justify-end">
          <span className="text-xs text-slate-500">
            {total} {total === 1 ? 'entry' : 'entries'}
          </span>
          <Button
            variant="secondary"
            onClick={() => setReload((n) => n + 1)}
            disabled={loading}
          >
            Refresh
          </Button>
        </div>
      </div>

      <ErrorText>{error}</ErrorText>

      {loading ? (
        <div className="flex justify-center py-10 text-slate-400">
          <Spinner className="h-7 w-7" />
        </div>
      ) : entries.length === 0 ? (
        <EmptyState
          title="Nothing logged yet"
          description="Sign-ins and changes will appear here as they happen."
        />
      ) : (
        <>
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            {entries.map((e) => (
              <li
                key={e.id}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-sm text-slate-900">
                    <span className="font-semibold">{e.actorName || 'Unknown'}</span>
                    <span className="text-slate-600"> · {e.summary}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatDateTime(e.createdAt)}
                    {e.actorRole ? ` · ${ROLE_LABELS[e.actorRole] || e.actorRole}` : ''}
                    {e.ip ? ` · ${e.ip}` : ''}
                  </p>
                </div>
                <span
                  className={`shrink-0 self-start rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${actionTone(e.action)}`}
                >
                  {ACTION_LABELS[e.action] || e.action}
                </span>
              </li>
            ))}
          </ul>

          <div className="flex flex-col items-center gap-2 sm:flex-row sm:justify-between">
            <p className="text-xs text-slate-500">
              Showing {entries.length} of {total}.
            </p>
            {entries.length < total && (
              <Button variant="secondary" onClick={loadOlder} disabled={loadingMore}>
                {loadingMore ? 'Loading…' : 'Load older changes'}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
