import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, ErrorText, Field, Input, Spinner } from '../components/ui.jsx';

const ROLE_TABS = [
  { id: 'admin', label: 'Admin', blurb: 'The office — contracts, workers and planning' },
  { id: 'worker', label: 'Worker', blurb: 'The crew — your work, calendar and tasks' },
];

function homeFor(user) {
  return user?.role === 'admin' ? '/admin/dashboard' : '/my-work';
}

export default function Login() {
  const { user, loading, login, requestCode, verifyCode, setPassword: savePassword } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [role, setRole] = useState('admin');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Admin (and any password account): email or phone + password.
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // Worker: mobile number -> one-time code -> choose a password.
  const [step, setStep] = useState('phone'); // phone | code | set-password | password
  const [phoneInput, setPhoneInput] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState('');
  const [info, setInfo] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [setupToken, setSetupToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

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
    setInfo('');
    setDevCode('');
    setStep('phone');
  }

  function finish(signedIn) {
    navigate(location.state?.from || homeFor(signedIn), { replace: true });
  }

  async function handleAdminSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      finish(await login(identifier.trim(), password));
    } catch (err) {
      setError(err.message || 'Sign in failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSendCode(e) {
    e?.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const data = await requestCode(phoneInput.trim());
      setPhone(data.phone);
      setDevCode(data.devCode || '');
      setNeedsPassword(!!data.needsPassword);
      setInfo(
        data.delivered
          ? `Code sent to ${data.phone}.`
          : `No SMS service is connected yet, so your code is shown here.`
      );
      setCode('');
      setStep('code');
    } catch (err) {
      setError(err.message || 'Could not send the code');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyCode(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const data = await verifyCode(phone, code.trim());
      if (data.needsPassword) {
        setSetupToken(data.setupToken);
        setStep('set-password');
        return;
      }
      finish(data.user);
    } catch (err) {
      setError(err.message || 'Could not verify that code');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSetPassword(e) {
    e.preventDefault();
    setError('');
    if (newPassword.length < 8) {
      setError('Choose a password with at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('The two passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      finish(await savePassword(setupToken, newPassword));
    } catch (err) {
      setError(err.message || 'Could not save the password');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleWorkerPassword(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      finish(await login(phoneInput.trim(), password));
    } catch (err) {
      setError(err.message || 'Sign in failed');
    } finally {
      setSubmitting(false);
    }
  }

  const isAdminTab = role === 'admin';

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

        {isAdminTab ? (
          <form
            onSubmit={handleAdminSubmit}
            className="space-y-4 overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200"
          >
            <div className="bg-slate-900 px-5 py-4 text-white">
              <p className="text-sm font-semibold">Admin sign in</p>
              <p className="text-xs text-slate-300">Full control: contracts, workers and plans.</p>
            </div>
            <div className="space-y-4 px-5 pb-5">
              <Field label="Email or mobile number">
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
                {submitting ? <Spinner className="h-5 w-5" /> : 'Sign in as admin'}
              </Button>
            </div>
          </form>
        ) : (
          <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-emerald-200">
            <div className="bg-emerald-600 px-5 py-4 text-white">
              <p className="text-sm font-semibold">Worker sign in</p>
              <p className="text-xs text-emerald-50">
                Use your mobile number — we send a code, then you set your own password.
              </p>
            </div>

            <div className="flex items-center gap-2 px-5 pt-4">
              {['phone', 'code', 'password'].map((s, i) => {
                const active =
                  step === s || (s === 'code' && step === 'set-password') || (s === 'password' && step === 'set-password');
                return (
                  <div key={s} className="flex flex-1 items-center gap-2">
                    <span
                      className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
                        active ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-400'
                      }`}
                    >
                      {i + 1}
                    </span>
                    {i < 2 && <span className="h-px flex-1 bg-slate-200" />}
                  </div>
                );
              })}
            </div>

            {step === 'phone' && (
              <form onSubmit={handleSendCode} className="space-y-4 px-5 py-4">
                <Field
                  label="Mobile number"
                  hint="Include the country code, e.g. +15550000002"
                >
                  <Input
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="+15550000002"
                    inputMode="tel"
                    autoComplete="tel"
                    required
                  />
                </Field>

                <ErrorText>{error}</ErrorText>

                <Button type="submit" size="lg" className="w-full" disabled={submitting}>
                  {submitting ? <Spinner className="h-5 w-5" /> : 'Send my code'}
                </Button>

                <button
                  type="button"
                  onClick={() => {
                    setStep('password');
                    setError('');
                  }}
                  className="w-full text-center text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  I already set a password — sign in with it
                </button>
              </form>
            )}

            {step === 'code' && (
              <form onSubmit={handleVerifyCode} className="space-y-4 px-5 py-4">
                {info && (
                  <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                    {info}
                  </p>
                )}
                {devCode && (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
                    No SMS provider is connected, so here is your code:{' '}
                    <span className="font-mono text-base font-bold tracking-widest">{devCode}</span>
                  </p>
                )}

                <Field label={`6-digit code sent to ${phone}`}>
                  <Input
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="123456"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={8}
                    required
                  />
                </Field>

                <ErrorText>{error}</ErrorText>

                <Button type="submit" size="lg" className="w-full" disabled={submitting}>
                  {submitting ? <Spinner className="h-5 w-5" /> : 'Verify code'}
                </Button>

                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setStep('phone')}
                    className="font-medium text-slate-500 hover:text-slate-800"
                  >
                    Change number
                  </button>
                  <button
                    type="button"
                    onClick={handleSendCode}
                    disabled={submitting}
                    className="font-medium text-emerald-700 hover:text-emerald-800"
                  >
                    Send a new code
                  </button>
                </div>
              </form>
            )}

            {step === 'set-password' && (
              <form onSubmit={handleSetPassword} className="space-y-4 px-5 py-4">
                <p className="text-sm text-slate-600">
                  Your number is verified. Choose a password so you can sign in faster next time.
                </p>
                <Field label="New password" hint="At least 8 characters">
                  <Input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    required
                  />
                </Field>
                <Field label="Repeat password">
                  <Input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    required
                  />
                </Field>

                <ErrorText>{error}</ErrorText>

                <Button type="submit" size="lg" className="w-full" disabled={submitting}>
                  {submitting ? <Spinner className="h-5 w-5" /> : 'Save password and sign in'}
                </Button>
              </form>
            )}

            {step === 'password' && (
              <form onSubmit={handleWorkerPassword} className="space-y-4 px-5 py-4">
                <Field label="Mobile number">
                  <Input
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="+15550000002"
                    inputMode="tel"
                    autoComplete="username"
                    required
                  />
                </Field>
                <Field label="Password">
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </Field>

                <ErrorText>{error}</ErrorText>

                <Button type="submit" size="lg" className="w-full" disabled={submitting}>
                  {submitting ? <Spinner className="h-5 w-5" /> : 'Sign in'}
                </Button>

                <button
                  type="button"
                  onClick={() => {
                    setStep('phone');
                    setError('');
                  }}
                  className="w-full text-center text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  I forgot it — send me a code instead
                </button>
              </form>
            )}
          </div>
        )}

        <p className="mt-4 text-center text-xs text-slate-400">
          {needsPassword
            ? 'Your account has no password yet — the code step sets one.'
            : 'Admin accounts use a password. Workers can use a code every time.'}
        </p>
      </div>
    </div>
  );
}
