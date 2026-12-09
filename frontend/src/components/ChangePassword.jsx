import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, ErrorText, Field, Input, Modal, Spinner } from './ui.jsx';

const EMPTY = { current: '', next: '', confirm: '' };

// Changes the signed-in user's own password. A successful change ends every
// session for that account, so the user signs in again with the new password.
export function ChangePasswordModal({ open, onClose }) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  function close() {
    setForm(EMPTY);
    setError('');
    onClose();
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    if (form.next.length < 8) {
      setError('The new password must be at least 8 characters');
      return;
    }
    if (form.next !== form.confirm) {
      setError('The two new passwords do not match');
      return;
    }

    setSaving(true);
    try {
      await api('/me/password', {
        method: 'PATCH',
        body: { currentPassword: form.current, newPassword: form.next },
      });
      await logout();
      setForm(EMPTY);
      navigate('/login', {
        replace: true,
        state: { notice: 'Your password is changed. Sign in again with the new password.' },
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} title="Change password" onClose={close}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-slate-500">
          Use at least 8 characters. Every other signed-in device will be signed out.
        </p>

        <Field label="Current password">
          <Input
            type="password"
            value={form.current}
            onChange={(e) => setForm({ ...form, current: e.target.value })}
            autoComplete="current-password"
            required
          />
        </Field>
        <Field label="New password" hint="At least 8 characters">
          <Input
            type="password"
            value={form.next}
            onChange={(e) => setForm({ ...form, next: e.target.value })}
            autoComplete="new-password"
            required
          />
        </Field>
        <Field label="Repeat new password">
          <Input
            type="password"
            value={form.confirm}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })}
            autoComplete="new-password"
            required
          />
        </Field>

        <ErrorText>{error}</ErrorText>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? <Spinner className="h-4 w-4" /> : 'Change password'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
