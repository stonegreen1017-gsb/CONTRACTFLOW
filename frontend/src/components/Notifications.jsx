import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { Button, Modal, Spinner } from './ui.jsx';
import { formatDateTime } from '../lib/format.js';

// How often the badge and the list are refreshed. The app has no live socket,
// so a short poll keeps a worker's phone close to real time.
const POLL_MS = 20000;

const KIND_ICON = {
  contract_assigned: '📋',
  task_assigned: '✅',
  contract_accepted: '👍',
  task_completed: '🏁',
  contract_completed: '🎉',
  feedback_received: '💬',
};

// Loads the signed-in person's notifications and watches for new ones.
// `toasts` holds the ones that arrived while the app was open.
export function useNotifications() {
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [toasts, setToasts] = useState([]);
  const maxSeen = useRef(null);

  const load = useCallback(async ({ quiet = false, offset = 0, append = false } = {}) => {
    if (!quiet && !append) setLoading((v) => (items.length === 0 ? true : v));
    try {
      const data = await api(`/notifications?limit=50&offset=${offset}`);
      const list = data.notifications || [];
      setItems((prev) => (append ? [...prev, ...list] : list));
      setUnread(data.unreadCount || 0);
      setTotal(data.total ?? list.length);

      if (append) return;
      const newest = list.reduce((max, n) => Math.max(max, Number(n.id)), 0);
      if (maxSeen.current === null) {
        // First load: what was already there should not pop up again.
        maxSeen.current = newest;
      } else if (newest > maxSeen.current) {
        const fresh = list
          .filter((n) => Number(n.id) > maxSeen.current && !n.isRead)
          .slice(0, 3);
        maxSeen.current = newest;
        if (fresh.length) setToasts((prev) => [...fresh, ...prev].slice(0, 3));
      }
    } catch {
      // A failed poll is harmless; the next one tries again.
    } finally {
      setLoading(false);
    }
  }, [items.length]);

  // Older notifications are fetched on request, so the panel does not stop at
  // the newest 50 with no way back.
  const loadMore = useCallback(async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      await load({ offset: items.length, append: true });
    } finally {
      setLoadingMore(false);
    }
  }, [items.length, loadingMore, load]);

  useEffect(() => {
    load();
    const timer = setInterval(() => load({ quiet: true }), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load({ quiet: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const markRead = useCallback(async (ids) => {
    try {
      const data = await api('/notifications/read', {
        method: 'POST',
        body: ids && ids.length ? { ids } : {},
      });
      setUnread(data.unreadCount || 0);
      setItems((prev) =>
        prev.map((n) =>
          !ids || ids.includes(n.id)
            ? { ...n, isRead: true, readAt: new Date().toISOString() }
            : n
        )
      );
    } catch {
      // Leave the badge as it was.
    }
  }, []);

  return {
    items,
    unread,
    total,
    hasMore: items.length < total,
    loading,
    loadingMore,
    loadMore,
    toasts,
    load,
    markRead,
    dismissToast,
  };
}

export function NotificationBell({ unread, onClick }) {
  return (
    <button
      onClick={onClick}
      className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100"
      aria-label={unread > 0 ? `${unread} new notifications` : 'Notifications'}
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.7 21a2 2 0 01-3.4 0" />
      </svg>
      {unread > 0 && (
        <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white ring-2 ring-white">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </button>
  );
}

function NotificationRow({ item, onOpen }) {
  return (
    <button
      onClick={() => onOpen(item)}
      className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition ${
        item.isRead
          ? 'bg-white hover:bg-slate-50'
          : 'bg-blue-50 hover:bg-blue-100 ring-1 ring-blue-200'
      }`}
    >
      <span aria-hidden className="mt-0.5 text-base">
        {KIND_ICON[item.kind] || '🔔'}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-1.5">
          <span
            className={`min-w-0 flex-1 text-sm ${
              item.isRead ? 'font-medium text-slate-700' : 'font-semibold text-slate-900'
            }`}
          >
            {item.title}
          </span>
          {!item.isRead && (
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-hidden />
          )}
        </span>
        {item.body && (
          <span className="mt-0.5 block truncate text-xs text-slate-600">{item.body}</span>
        )}
        <span className="mt-1 block text-[11px] text-slate-400">
          {formatDateTime(item.createdAt)}
        </span>
      </span>
    </button>
  );
}

export function NotificationPanel({
  open,
  onClose,
  items,
  unread,
  loading,
  markRead,
  hasMore,
  loadingMore,
  onLoadMore,
}) {
  const navigate = useNavigate();

  function openItem(item) {
    if (!item.isRead) markRead([item.id]);
    onClose();
    if (item.link) navigate(item.link);
  }

  // The list scrolls on its own, so the title and the "mark all" button stay
  // in place on a small screen.
  return (
    <Modal
      open={open}
      title="Notifications"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500">
            {unread > 0 ? `${unread} new` : 'You are all caught up'}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => markRead()}
            disabled={unread === 0}
          >
            Mark all as read
          </Button>
        </div>
      }
    >
      {loading && items.length === 0 ? (
        <div className="flex justify-center py-8 text-slate-400">
          <Spinner className="h-6 w-6" />
        </div>
      ) : items.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">
          No notifications yet. New work and finished tasks will show here.
        </p>
      ) : (
        <div className="-mx-1 max-h-[55vh] space-y-1.5 overflow-y-auto px-1">
          {items.map((item) => (
            <NotificationRow key={item.id} item={item} onOpen={openItem} />
          ))}
          {hasMore && (
            <div className="pt-1">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={onLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? 'Loading…' : 'Show older'}
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// The pop-up that appears when a new notification comes in while the app is
// open. On small screens it sits just above the bottom tabs, so it never hides
// the header or the bell. On large screens it sits in the top right corner.
export function NotificationToasts({ toasts, onOpen, onClose }) {
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-20 z-40 flex flex-col gap-2 sm:inset-x-auto sm:bottom-auto sm:right-4 sm:top-4 sm:w-80">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto flex items-start gap-2 rounded-xl border border-blue-200 bg-white px-3 py-2.5 shadow-lg"
        >
          <span aria-hidden className="mt-0.5 text-base">
            {KIND_ICON[t.kind] || '🔔'}
          </span>
          <button onClick={() => onOpen(t)} className="min-w-0 flex-1 text-left">
            <p className="text-sm font-semibold text-slate-900">{t.title}</p>
            {t.body && <p className="mt-0.5 line-clamp-2 text-xs text-slate-600">{t.body}</p>}
          </button>
          <button
            onClick={() => onClose(t.id)}
            className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      ))}
    </div>
  );
}
