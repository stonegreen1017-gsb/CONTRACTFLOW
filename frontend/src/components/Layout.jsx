import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { ChangePasswordModal } from './ChangePassword.jsx';
import {
  NotificationBell,
  NotificationPanel,
  NotificationToasts,
  useNotifications,
} from './Notifications.jsx';

function Icon({ path }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {path}
    </svg>
  );
}

const ICONS = {
  dashboard: <Icon path={<><rect x="3" y="3" width="7" height="9" rx="1" /><rect x="14" y="3" width="7" height="5" rx="1" /><rect x="14" y="12" width="7" height="9" rx="1" /><rect x="3" y="16" width="7" height="5" rx="1" /></>} />,
  contracts: <Icon path={<><path d="M8 3h8a2 2 0 012 2v14a2 2 0 01-2 2H8a2 2 0 01-2-2V5a2 2 0 012-2z" /><path d="M9 8h6M9 12h6M9 16h4" /></>} />,
  workers: <Icon path={<><circle cx="9" cy="8" r="3" /><path d="M3 20a6 6 0 0112 0" /><path d="M16 11a3 3 0 100-6M21 20a5 5 0 00-4-4.9" /></>} />,
  reports: <Icon path={<><path d="M4 3h14a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2z" /><path d="M9 9h6M9 12h6M4 15h4" /></>} />,
  work: <Icon path={<><path d="M9 11l3 3 8-8" /><path d="M20 12v7a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h9" /></>} />,
  calendar: <Icon path={<><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M8 2v4M16 2v4M3 10h18" /></>} />,
  activity: <Icon path={<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>} />,
};

function navItems(role) {
  if (role === 'admin') {
    return [
      { to: '/admin/dashboard', label: 'Dashboard', icon: ICONS.dashboard },
      { to: '/calendar', label: 'Calendar', icon: ICONS.calendar },
      { to: '/admin/contracts', label: 'Contracts', icon: ICONS.contracts },
      { to: '/admin/reports', label: 'Reports', icon: ICONS.reports },
      { to: '/admin/workers', label: 'Workers', icon: ICONS.workers },
      { to: '/admin/activity', label: 'Activity', icon: ICONS.activity },
    ];
  }
  return [
    { to: '/my-work', label: 'My Work', icon: ICONS.work },
    { to: '/calendar', label: 'Calendar', icon: ICONS.calendar },
  ];
}

const roleLabel = (role) => (role === 'admin' ? 'Admin' : 'Worker');

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const feed = useNotifications();
  const items = navItems(user?.role);

  function openFromToast(item) {
    if (!item.isRead) feed.markRead([item.id]);
    feed.dismissToast(item.id);
    if (item.link) navigate(item.link);
  }

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="min-h-full lg:flex">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-white px-3 py-5 lg:flex">
        <div className="flex items-center justify-between gap-2 px-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-900 text-sm font-bold text-white">
              CF
            </span>
            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-semibold text-slate-900">ContractFlow</p>
              <p className="truncate text-xs text-slate-500">
                {user?.role === 'admin' ? 'Office' : 'Worker'}
              </p>
            </div>
          </div>
          <NotificationBell unread={feed.unread} onClick={() => setBellOpen(true)} />
        </div>

        <nav className="mt-6 flex flex-col gap-1">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                }`
              }
            >
              {item.icon}
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto border-t border-slate-200 px-2 pt-4">
          <p className="truncate text-sm font-semibold text-slate-900">{user?.name}</p>
          <p className="mb-3 text-xs text-slate-500">{roleLabel(user?.role)}</p>
          <button
            onClick={() => setPasswordOpen(true)}
            className="mb-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
          >
            Change password
          </button>
          <button
            onClick={handleLogout}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
          >
            Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-h-full w-full flex-col lg:pl-64">
        {/* Mobile / tablet header */}
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur lg:hidden">
          <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-900 text-sm font-bold text-white">
                CF
              </span>
              <div className="min-w-0 leading-tight">
                <p className="truncate text-sm font-semibold text-slate-900">ContractFlow</p>
                <p className="truncate text-xs text-slate-500">
                  {user?.name} · {roleLabel(user?.role)}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <NotificationBell unread={feed.unread} onClick={() => setBellOpen(true)} />
              <button
                onClick={() => setPasswordOpen(true)}
                className="rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Password
              </button>
              <button
                onClick={handleLogout}
                className="rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
              >
                Sign out
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-28 pt-4 lg:max-w-6xl lg:px-8 lg:pb-12 lg:pt-8">
          <Outlet />
        </main>

        {/* Mobile / tablet bottom tabs */}
        <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur lg:hidden">
          <div className="mx-auto flex w-full max-w-3xl items-stretch justify-around px-2 py-1.5">
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex min-w-0 flex-1 flex-col items-center gap-1 rounded-lg px-1 py-2.5 text-[11px] font-medium whitespace-nowrap ${
                    isActive ? 'text-slate-900' : 'text-slate-400 hover:text-slate-600'
                  }`
                }
              >
                {item.icon}
                {item.label}
              </NavLink>
            ))}
          </div>
        </nav>
      </div>

      <NotificationToasts
        toasts={feed.toasts}
        onOpen={openFromToast}
        onClose={feed.dismissToast}
      />

      <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      <NotificationPanel
        open={bellOpen}
        onClose={() => setBellOpen(false)}
        items={feed.items}
        unread={feed.unread}
        loading={feed.loading}
        markRead={feed.markRead}
      />
    </div>
  );
}
