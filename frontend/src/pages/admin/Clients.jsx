import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Input,
  Modal,
  Spinner,
  Textarea,
} from '../../components/ui.jsx';
import { formatDate } from '../../lib/format.js';

const emptyForm = { name: '', phone: '', email: '', address: '', notes: '' };

// The people the office works for. A client record holds the site address and
// the phone number the crew needs on the day, and keeps the job history in one
// place instead of a typed name on each contract.
export default function Clients() {
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const data = await api('/clients');
      setClients(data.clients);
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q)
    );
  }, [clients, search]);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setFormError('');
    setModalOpen(true);
  }

  function openEdit(client) {
    setEditing(client);
    setForm({
      name: client.name,
      phone: client.phone || '',
      email: client.email || '',
      address: client.address || '',
      notes: client.notes || '',
    });
    setFormError('');
    setModalOpen(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const body = {
        name: form.name,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        notes: form.notes.trim() || null,
      };
      if (editing) {
        await api(`/clients/${editing.id}`, { method: 'PATCH', body });
      } else {
        await api('/clients', { method: 'POST', body });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(client) {
    if (
      !window.confirm(
        `Delete client "${client.name}"? Its contracts stay, and keep the name they were written with.`
      )
    ) {
      return;
    }
    try {
      await api(`/clients/${client.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  // Takes the names already typed into contracts and makes client records from
  // them. Nothing happens until this button is pressed.
  async function importNames() {
    setImporting(true);
    setNotice('');
    try {
      const res = await api('/clients/import', { method: 'POST' });
      setNotice(
        `Linked ${res.linked} contract${res.linked === 1 ? '' : 's'} to clients (${res.created} new client${
          res.created === 1 ? '' : 's'
        }).`
      );
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Clients</h1>
          <p className="text-sm text-slate-500">{clients.length} on file</p>
        </div>
        <Button onClick={openCreate}>+ Add client</Button>
      </div>

      <Input
        placeholder="Search name, phone or address…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {notice && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200">
          {notice}
        </p>
      )}
      <ErrorText>{error}</ErrorText>

      {loading ? (
        <div className="flex justify-center py-10 text-slate-400">
          <Spinner className="h-7 w-7" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={clients.length === 0 ? 'No clients yet' : 'No match'}
          description={
            clients.length === 0
              ? 'Add a client once, then pick them on each new contract.'
              : 'Try another name or number.'
          }
          action={clients.length === 0 ? <Button onClick={openCreate}>+ Add client</Button> : null}
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {filtered.map((c) => (
            <Card key={c.id} className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">{c.name}</p>
                  {c.address && <p className="text-sm text-slate-600">{c.address}</p>}
                  {c.phone && (
                    <a
                      href={`tel:${c.phone}`}
                      className="text-sm font-medium text-slate-700 underline"
                    >
                      {c.phone}
                    </a>
                  )}
                </div>
                <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  {c.openCount} open / {c.contractCount}
                </span>
              </div>

              {c.notes && <p className="text-xs text-slate-500">{c.notes}</p>}
              <p className="text-xs text-slate-400">
                {c.contractCount === 0
                  ? 'No contracts yet'
                  : `Last due ${formatDate(c.lastDueDate)}`}
              </p>

              <div className="flex justify-end gap-2 pt-1">
                <Button variant="secondary" size="sm" onClick={() => openEdit(c)}>
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-red-600 hover:bg-red-50"
                  onClick={() => handleDelete(c)}
                >
                  Delete
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Card className="space-y-2">
        <p className="text-sm font-medium text-slate-900">Clients from older contracts</p>
        <p className="text-xs text-slate-500">
          Contracts written before this page existed only have a typed client name. Press below to
          make a client record for each name and link its contracts. Safe to press more than once.
        </p>
        <Button variant="secondary" onClick={importNames} disabled={importing}>
          {importing ? 'Linking…' : 'Link existing contract names'}
        </Button>
      </Card>

      <Modal open={modalOpen} title={editing ? 'Edit client' : 'Add client'} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} className="space-y-4">
          <Field label="Name">
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Acme Ltd."
              required
            />
          </Field>
          <Field label="Phone" hint="The number the crew calls on site">
            <Input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="+971 50 123 4567"
            />
          </Field>
          <Field label="Email">
            <Input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="client@example.com"
            />
          </Field>
          <Field label="Site address">
            <Textarea
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              rows={2}
              placeholder="Building, street, area…"
            />
          </Field>
          <Field label="Notes">
            <Textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={2}
              placeholder="Gate code, contact hours, anything useful…"
            />
          </Field>

          <ErrorText>{formError}</ErrorText>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Spinner className="h-4 w-4" /> : editing ? 'Save changes' : 'Add client'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
