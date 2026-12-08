import { useEffect, useState } from 'react';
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
} from '../../components/ui.jsx';

const emptyForm = { name: '', username: '', phone: '', countryCode: '+1', email: '', password: '' };

export default function Workers() {
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const data = await api('/users?role=worker');
      setWorkers(data.users);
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

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setFormError('');
    setModalOpen(true);
  }

  function openEdit(worker) {
    setEditing(worker);
    setForm({
      name: worker.name,
      username: worker.username || '',
      phone: worker.phone || '',
      countryCode: worker.countryCode || '+1',
      email: worker.email || '',
      password: '',
    });
    setFormError('');
    setModalOpen(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const base = {
        name: form.name,
        username: form.username.trim().toLowerCase() || null,
        phone: form.phone.trim() || null,
        countryCode: form.countryCode,
        email: form.email || null,
      };
      if (editing) {
        await api(`/users/${editing.id}`, {
          method: 'PATCH',
          body: { ...base, ...(form.password ? { password: form.password } : {}) },
        });
      } else {
        await api('/users', { method: 'POST', body: { ...base, password: form.password } });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(worker) {
    try {
      const action = worker.isActive ? 'deactivate' : 'activate';
      await api(`/users/${worker.id}/${action}`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Workers</h1>
                            <p className="text-sm text-slate-500">
                    {workers.length} workers — each signs in with their own username and password
                  </p>
        </div>
        <Button onClick={openCreate}>+ Add worker</Button>
      </div>

      <ErrorText>{error}</ErrorText>

      {loading ? (
        <div className="flex justify-center py-10 text-slate-400">
          <Spinner className="h-7 w-7" />
        </div>
      ) : workers.length === 0 ? (
        <EmptyState
          title="No workers yet"
          description="Add your team so you can assign them tasks."
          action={<Button onClick={openCreate}>+ Add worker</Button>}
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
          {workers.map((w) => (
            <Card key={w.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-semibold text-slate-900">{w.name}</p>
                  {!w.isActive && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
                      Inactive
                    </span>
                  )}
                </div>
                <p className="truncate text-xs font-medium text-slate-600">
                  {w.username ? `@${w.username}` : 'No username yet — workers cannot sign in'}
                </p>
                {w.phone && <p className="truncate text-xs text-slate-500">{w.phone}</p>}
                {w.email && <p className="truncate text-xs text-slate-500">{w.email}</p>}
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                <Button variant="secondary" size="sm" onClick={() => openEdit(w)}>
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className={w.isActive ? 'text-red-600 hover:bg-red-50' : 'text-emerald-600 hover:bg-emerald-50'}
                  onClick={() => toggleActive(w)}
                >
                  {w.isActive ? 'Deactivate' : 'Activate'}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        title={editing ? 'Edit worker' : 'Add worker'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <Field label="Name">
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </Field>
          <Field
            label="Sign-in username"
            hint="The worker signs in with this and the password below. Letters, numbers, dots, dashes."
          >
            <Input
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              placeholder="e.g. ravi.k"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
            />
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Country code">
              <Input
                value={form.countryCode}
                onChange={(e) => setForm({ ...form, countryCode: e.target.value })}
                placeholder="+1"
              />
            </Field>
            <div className="col-span-2">
              <Field label="Phone number" hint="Optional — digits only, e.g. 5550000002">
                <Input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="5550000002"
                />
              </Field>
            </div>
          </div>
          <Field label="Email" hint="Optional — for the record only">
            <Input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="worker@example.com"
            />
          </Field>
          <Field
            label={editing ? 'New password (leave blank to keep current)' : 'Password'}
            hint="At least 8 characters — give it to the worker with the username"
          >
            <Input
              type="password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              required={!editing}
            />
          </Field>

          <ErrorText>{formError}</ErrorText>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Spinner className="h-4 w-4" /> : editing ? 'Save changes' : 'Add worker'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
