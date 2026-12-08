import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { Spinner } from './ui.jsx';
import { statusLabel } from '../lib/format.js';

// Shows who already has work on the day the boss is planning. Renders nothing
// until both a date and at least one worker are picked.
export function ScheduleConflicts({ date, userIds, excludeContractId }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const key = [...(userIds || [])].sort((a, b) => a - b).join(',');

  useEffect(() => {
    if (!date || !key) {
      setData(null);
      return;
    }
    let active = true;
    setLoading(true);
    const qs = new URLSearchParams({ date, userIds: key });
    if (excludeContractId) qs.set('excludeContractId', String(excludeContractId));

    api(`/calendar/conflicts?${qs}`)
      .then((d) => {
        if (active) setData(d);
      })
      .catch(() => {
        if (active) setData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [date, key, excludeContractId]);

  if (!date || !key) return null;
  if (loading && !data) {
    return (
      <p className="flex items-center gap-2 text-xs text-slate-400">
        <Spinner className="h-3.5 w-3.5" /> Checking who is busy that day…
      </p>
    );
  }

  const busy = (data?.workers || []).filter((w) => w.total > 0);

  if (!busy.length) {
    return (
      <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
        Free on that day — nobody you picked has work planned yet.
      </p>
    );
  }

  return (
    <div className="space-y-2 rounded-lg bg-amber-50 px-3 py-2.5 ring-1 ring-amber-200">
      <p className="text-xs font-semibold text-amber-800">
        Already planned on that day — check before you save:
      </p>
      {busy.map((w) => (
        <div key={w.userId} className="text-xs text-amber-900">
          <p className="font-semibold">{w.name}</p>
          <ul className="ml-4 list-disc space-y-0.5">
            {w.contracts.map((c) => (
              <li key={`c-${c.id}`}>
                {c.title} · {c.clientName} ({statusLabel(c.status)})
              </li>
            ))}
            {w.tasks.map((t) => (
              <li key={`t-${t.id}`}>
                Task: {t.title} · {t.contractTitle}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
