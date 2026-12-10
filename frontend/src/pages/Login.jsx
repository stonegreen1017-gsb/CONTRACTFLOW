import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, ErrorText, Field, Input, Spinner } from '../components/ui.jsx';

const ROLE_TABS = [
  { id: 'admin', label: 'Admin', blurb: 'The office — contracts, workers and planning' },
  { id: 'worker', label: 'Worker', blurb: 'The crew — your work, calendar and tasks' },
];

function homeFor(user) {
  return user?.role === 'admin' ? '/admin/dashboard' : '/today';
}

export default function Login() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [role, setRole] = useState('admin');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
    return <Navigate to={location.state?.from || homeFor(user)} replace />;
  }

  function switchRole(next) {
    setRole(next);
    setError('');
    setIdentifier('');
    setPassword('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      // Pass the picked tab as the expected role, so a worker account cannot
      // open the admin screen by mistake.
      const signedIn = await login(identifier.trim(), password, role);
      navigate(location.state?.from || homeFor(signedIn), { replace: true });
    } catch (err) {
      setError(err.message || 'Sign in failed');
    } finally {
      setSubmitting(false);
    }
  }

  const isAdminTab = role === 'admin';
  const notice = location.state?.notice;

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-5 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-900 text-lg font-bold text-white">
            CF
          </span>
          <h1 className="mt-3 text-xl font-semibold text-slate-900">Sign in to ContractFlow</h1>
          <p className="mt-1 text-sm text-slate-500">{ROLE_TABS.find((t) => t.id === role).blurb}</p>
        </div>

        {/* Role switch: the admin and worker screens are deliberately different */}
        <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
          {ROLE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchRole(tab.id)}
              className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${
                role === tab.id
                  ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {notice && (
          <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 ring-1 ring-emerald-200">
            {notice}
          </p>
        )}

        <form
          onSubmit={handleSubmit}
          className={`space-y-4 overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ${
            isAdminTab ? 'ring-slate-200' : 'ring-emerald-200'
          }`}
        >
          <div className={`px-5 py-4 text-white ${isAdminTab ? 'bg-slate-900' : 'bg-emerald-600'}`}>
            <p className="text-sm font-semibold">{isAdminTab ? 'Admin sign in' : 'Worker sign in'}</p>
            <p className={`text-xs ${isAdminTab ? 'text-slate-300' : 'text-emerald-50'}`}>
              {isAdminTab
                ? 'Full control: contracts, workers and plans.'
                : 'Use the username and password the office gave you.'}
            </p>
          </div>

          <div className="space-y-4 px-5 pb-5">
            <Field
              label={isAdminTab ? 'Email or username' : 'Username'}
              hint={isAdminTab ? undefined : 'Ask the office if you have not been given one yet'}
            >
              <Input
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={isAdminTab ? 'you@example.com' : 'worker1'}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
              />
            </Field>
            <Field label="Password">
              <div className="relative">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                  className="pr-11"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                    </svg>
                  ) : (
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                  )}
                </button>
              </div>
            </Field>

            <ErrorText>{error}</ErrorText>

            <Button type="submit" size="lg" className="w-full" disabled={submitting}>
              {submitting ? <Spinner className="h-5 w-5" /> : `Sign in as ${isAdminTab ? 'admin' : 'worker'}`}
            </Button>
          </div>
        </form>

        <p className="mt-4 text-center text-xs text-slate-400">
          {isAdminTab
            ? 'Admin accounts sign in with a password — workers use the username the office created for them.'
            : 'Forgot your password? The office can set a new one for your username.'}
        </p>
      </div>
    </div>
  );
}
