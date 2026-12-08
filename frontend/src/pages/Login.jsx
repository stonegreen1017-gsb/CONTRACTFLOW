import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, ErrorText, Field, Input, Spinner } from '../components/ui.jsx';

export default function Login() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-slate-400">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }
  if (user) {
    return <Navigate to={location.state?.from || '/'} replace />;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const signedIn = await login(identifier.trim(), password);
      const fallback = signedIn.role === 'admin' ? '/admin/dashboard' : '/my-work';
      navigate(location.state?.from || fallback, { replace: true });
    } catch (err) {
      setError(err.message || 'Sign in failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-900 text-lg font-bold text-white">
            CF
          </span>
          <h1 className="mt-3 text-xl font-semibold text-slate-900">Sign in to ContractFlow</h1>
          <p className="mt-1 text-sm text-slate-500">Use your email or phone number.</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <Field label="Email or phone number">
            <Input
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="you@example.com or +15550000001"
              autoComplete="username"
              required
            />
          </Field>
          <Field label="Password">
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
              required
            />
          </Field>

          <ErrorText>{error}</ErrorText>

          <Button type="submit" size="lg" className="w-full" disabled={submitting}>
            {submitting ? <Spinner className="h-5 w-5" /> : 'Sign in'}
          </Button>
        </form>
      </div>
    </div>
  );
}
