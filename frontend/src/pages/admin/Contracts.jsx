import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Input,
  Modal,
  ProgressBar,
  Select,
  Spinner,
  StatusBadge,
  Textarea,
} from '../../components/ui.jsx';
import { formatDate, STATUS_OPTIONS, statusLabel, todayISO } from '../../lib/format.js';
import { ScheduleConflicts } from '../../components/ScheduleConflicts.jsx';

const emptyForm = {
  clientId: '',
  clientName: '',
  title: '',
  description: '',
  startDate: '',
  dueDate: '',
  scheduledDate: '',
  assigneeIds: [],
};

export default function Contracts() {
  const [contracts, setContracts] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  // The planned day the form opened with, so a change can be told apart from
  // an untouched field.
  const [initialScheduled, setInitialScheduled] = useState('');

  // Delete is undoable: the bar under the header offers the way back.
  const [lastDeleted, setLastDeleted] = useState(null);
  const [trash, setTrash] = useState(null); // null = not loaded yet
  const [trashLoading, setTrashLoading] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const data = await api('/contracts');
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
    api('/users?role=worker')
      .then((d) => setWorkers(d.users))
      .catch(() => setWorkers([]));
    api('/clients')
      .then((d) => setClients(d.clients))
      .catch(() => setClients([]));
  }, []);

  // Deactivated accounts keep their history but cannot take new work.
  const activeWorkers = workers.filter((w) => w.isActive !== false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contracts.filter((c) => {
      const matchesSearch =
        !q ||
        c.title.toLowerCase().includes(q) ||
        c.clientName.toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'all' || c.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [contracts, search, statusFilter]);

  function openCreate() {
    setEditing(null);
    setForm({ ...emptyForm, startDate: todayISO() });
    setInitialScheduled('');
    setFormError('');
    setModalOpen(true);
  }

  function openEdit(contract) {
    setEditing(contract);
    setForm({
      clientId: contract.clientId ? String(contract.clientId) : '',
      clientName: contract.clientId ? '' : contract.clientName,
      title: contract.title,
      description: contract.description || '',
      startDate: contract.startDate || '',
      dueDate: contract.dueDate || '',
      scheduledDate: contract.scheduledDate || '',
      assigneeIds: contract.assigneeIds || [],
    });
    setInitialScheduled(contract.scheduledDate || '');
    setFormError('');
    setModalOpen(true);
  }

  function toggleAssignee(userId) {
    setForm((f) => ({
      ...f,
      assigneeIds: f.assigneeIds.includes(userId)
        ? f.assigneeIds.filter((x) => x !== userId)
        : [...f.assigneeIds, userId],
    }));
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      if (!form.clientId && !form.clientName.trim()) {
        setFormError('Pick a saved client or type a client name.');
        return;
      }
      // The due date the client was promised is a hard limit.
      if (form.startDate && form.dueDate && form.startDate > form.dueDate) {
        setFormError('The start date cannot be after the due date.');
        return;
      }
      if (form.scheduledDate && form.dueDate && form.scheduledDate > form.dueDate) {
        setFormError(`The work date cannot be after the due date (${form.dueDate}).`);
        return;
      }
      if (form.scheduledDate && form.startDate && form.scheduledDate < form.startDate) {
        setFormError(`The work date cannot be before the start date (${form.startDate}).`);
        return;
      }
      const payload = {
        title: form.title,
        description: form.description || null,
        startDate: form.startDate || null,
        dueDate: form.dueDate || null,
        assigneeIds: form.assigneeIds,
        clientId: form.clientId ? Number(form.clientId) : null,
        ...(form.clientId ? {} : { clientName: form.clientName.trim() }),
      };
      // Send the planned day when the boss picked one, and also when the boss
      // cleared a day that was already planned. An untouched field is left
      // out, so saving a title never moves the crew's day by accident.
      const planned = form.scheduledDate || '';
      if (!editing || planned !== initialScheduled) {
        payload.scheduledDate = planned || null;
      }
      if (editing) {
        await api(`/contracts/${editing.id}`, { method: 'PATCH', body: payload });
      } else {
        await api('/contracts', { method: 'POST', body: payload });
      }
      setModalOpen(false);
      await load();
      setTrash(null);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(contract) {
    if (!window.confirm(`Move "${contract.title}" to the undo bin? Its tasks go with it.`)) return;
    try {
      const res = await api(`/contracts/${contract.id}`, { method: 'DELETE' });
      setLastDeleted({ id: res.id, title: res.title });
      await load();
      setTrash(null);
    } catch (err) {
      setError(err.message);
    }
  }

  async function restore(contractId) {
    try {
      await api(`/contracts/${contractId}/restore`, { method: 'POST' });
      setLastDeleted(null);
      await load();
      setTrash(null);
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleTrash() {
    if (trash) {
      setTrash(null);
      return;
    }
    setTrashLoading(true);
    try {
      const data = await api('/contracts/deleted');
      setTrash(data.contracts);
    } catch (err) {
      setError(err.message);
    } finally {
      setTrashLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Contracts</h1>
          <p className="text-sm text-slate-500">{contracts.length} total</p>
        </div>
        <Button onClick={openCreate}>+ New contract</Button>
      </div>

      {lastDeleted && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white">
          <span className="min-w-0 truncate">Moved “{lastDeleted.title}” to the undo bin</span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              onClick={() => restore(lastDeleted.id)}
              className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100"
            >
              Undo
            </button>
            <button
              onClick={() => setLastDeleted(null)}
              className="rounded-lg px-2 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          placeholder="Search title or client..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="sm:w-48"
        >
          <option value="all">All statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </Select>
      </div>

      <ErrorText>{error}</ErrorText>

      {loading ? (
        <div className="flex justify-center py-10 text-slate-400">
          <Spinner className="h-7 w-7" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No contracts yet"
          description="Create your first contract to start assigning work."
          action={<Button onClick={openCreate}>+ New contract</Button>}
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {filtered.map((c) => (
            <Card key={c.id} className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link
                    to={`/admin/contracts/${c.id}`}
                    className="block truncate text-base font-semibold text-slate-900 hover:underline"
                  >
                    {c.title}
                  </Link>
                  <p className="truncate text-sm text-slate-500">{c.clientName}</p>
                </div>
                <StatusBadge status={c.status} />
              </div>

              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Due {formatDate(c.dueDate)}</span>
                <span>
                  {c.progress.completed}/{c.progress.total} tasks · {c.progress.percent}%
                </span>
              </div>
              <ProgressBar percent={c.progress.percent} />

              {c.acceptance.total > 0 && (
                <div className="flex justify-end">
                  {c.acceptance.allAccepted ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                      ✓ Accepted by all {c.acceptance.total} worker{c.acceptance.total > 1 ? 's' : ''}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-amber-200">
                      {c.acceptance.accepted}/{c.acceptance.total} accepted
                    </span>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Link to={`/admin/contracts/${c.id}`}>
                  <Button variant="secondary" size="sm">
                    Open
                  </Button>
                </Link>
                <Button variant="ghost" size="sm" onClick={() => openEdit(c)}>
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleDelete(c)}
                  className="text-red-600 hover:bg-red-50"
                >
                  Delete
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <div className="border-t border-slate-200 pt-3">
        <button
          type="button"
          onClick={toggleTrash}
          className="text-xs font-medium text-slate-500 hover:text-slate-900"
        >
          {trashLoading
            ? 'Loading deleted contracts…'
            : trash
              ? 'Hide recently deleted'
              : 'Recently deleted'}
        </button>

        {trash && (
          <div className="mt-2 space-y-2">
            {trash.length === 0 ? (
              <p className="text-xs text-slate-500">The undo bin is empty.</p>
            ) : (
              trash.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-3 rounded-lg bg-white px-3 py-2 ring-1 ring-slate-200"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-800">{c.title}</p>
                    <p className="truncate text-xs text-slate-500">
                      {c.clientName} · {c.taskCount} task{c.taskCount === 1 ? '' : 's'} ·
                      deleted {formatDate(c.deletedAt)}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => restore(c.id)}>
                    Restore
                  </Button>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <Modal
        open={modalOpen}
        title={editing ? 'Edit contract' : 'New contract'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <Field
            label="Client"
            hint="Pick a saved client, or add a new name below."
          >
            <Select
              value={form.clientId}
              onChange={(e) => setForm({ ...form, clientId: e.target.value })}
            >
              <option value="">Type a new client name…</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          {!form.clientId && (
            <Field label="Client name">
              <Input
                value={form.clientName}
                onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                placeholder="e.g. Acme Ltd."
              />
            </Field>
          )}
          <Field label="Title">
            <Input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Office renovation"
              required
            />
          </Field>
          <Field label="Description">
            <Textarea
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Scope, notes..."
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Start date">
              <Input
                type="date"
                value={form.startDate}
                max={form.dueDate || undefined}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              />
            </Field>
            <Field label="Due date">
              <Input
                type="date"
                value={form.dueDate}
                min={form.startDate || undefined}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
              />
            </Field>
          </div>
          <Field
            label="Work date for the crew"
            hint="Optional — this day appears on the workers' calendar. It must be on or before the due date."
          >
            <Input
              type="date"
              value={form.scheduledDate}
              min={form.startDate || undefined}
              max={form.dueDate || undefined}
              onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })}
            />
          </Field>
          <div>
            <span className="mb-2 block text-sm font-medium text-slate-700">
              Assign workers <span className="font-normal text-slate-400">(optional)</span>
            </span>
            {activeWorkers.length === 0 ? (
              <p className="text-sm text-slate-500">No workers yet. Add workers first.</p>
            ) : (
              <div className="space-y-2">
                {activeWorkers.map((w) => (
                  <label
                    key={w.id}
                    className="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      className="h-5 w-5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                      checked={form.assigneeIds.includes(w.id)}
                      onChange={() => toggleAssignee(w.id)}
                    />
                    <span className="text-sm text-slate-800">{w.name}</span>
                    <span className="ml-auto text-xs text-slate-400">{w.phone}</span>
                  </label>
                ))}
              </div>
            )}
            <p className="mt-2 text-xs text-slate-500">
              Assigned workers get a notification in the app and can accept the work from their page.
            </p>
            <div className="mt-2">
              <ScheduleConflicts
                date={form.scheduledDate}
                userIds={form.assigneeIds}
                excludeContractId={editing?.id}
                onChanged={load}
              />
            </div>
          </div>

          <ErrorText>{formError}</ErrorText>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Spinner className="h-4 w-4" /> : editing ? 'Save changes' : 'Create contract'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
