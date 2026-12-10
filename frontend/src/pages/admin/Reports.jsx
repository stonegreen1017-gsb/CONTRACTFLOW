import { useEffect, useMemo, useState } from 'react';
import { api, downloadFile } from '../../api/client.js';
import { Button, Card, ErrorText, Field, Select, Spinner } from '../../components/ui.jsx';
import { formatDate, formatDateTime, todayISO, parseDate } from '../../lib/format.js';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// The last 12 months, newest first, so older months can be reported on too.
function recentMonths(count = 12) {
  const now = parseDate(todayISO()) || new Date();
  const list = [];
  for (let i = 0; i < count; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    list.push({
      value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
    });
  }
  return list;
}

function statusLabel(status) {
  return { pending: 'Pending', in_progress: 'In Progress', completed: 'Completed', overdue: 'Overdue' }[status] || status;
}

const STATUS_TONE = {
  completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  in_progress: 'bg-blue-50 text-blue-700 ring-blue-200',
  pending: 'bg-slate-100 text-slate-600 ring-slate-200',
  overdue: 'bg-red-50 text-red-700 ring-red-200',
};

const TONES = {
  slate: 'text-slate-900',
  blue: 'text-blue-600',
  emerald: 'text-emerald-600',
  red: 'text-red-600',
};

function kpiItems(group) {
  return [
    { label: 'Contracts in period', value: group.contracts.total },
    { label: 'New contracts', value: group.contracts.created },
    { label: 'Contracts completed', value: group.contracts.completed, tone: 'emerald' },
    { label: 'Still open', value: group.contracts.open, tone: 'blue' },
    { label: 'Overdue', value: group.contracts.overdue, tone: group.contracts.overdue > 0 ? 'red' : 'slate' },
    { label: 'Work items completed', value: group.tasks.completed, tone: 'emerald' },
    { label: 'Completed on time', value: group.tasks.onTime },
    { label: 'On-time rate', value: `${group.tasks.onTimeRate}%` },
    { label: 'Active workers', value: group.workers.active },
    { label: 'Planned workdays', value: group.workers.plannedDays },
    { label: 'Work items due this month', value: group.tasks.due },
  ];
}

function KpiTile({ label, value, tone = 'slate' }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-0.5 text-2xl font-bold tabular-nums ${TONES[tone]}`}>{value}</p>
    </div>
  );
}

// Plain column table: a header row plus one row per record, numbers right-aligned.
function DataTable({ columns, rows }) {
  if (rows.length === 0) {
    return <p className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-sm text-slate-500">No records for this month.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200">
            {columns.map((c) => (
              <th
                key={c.key}
                className={`whitespace-nowrap px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 ${
                  c.align === 'right' ? 'text-right' : 'text-left'
                }`}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={`px-3 py-2 align-top ${
                    c.align === 'right' ? 'text-right tabular-nums whitespace-nowrap' : 'text-left'
                  } ${c.wrap ? 'whitespace-normal' : 'whitespace-nowrap'} ${
                    c.strong ? 'font-medium text-slate-900' : 'text-slate-700'
                  }`}
                >
                  {c.render ? c.render(row) : row[c.key] ?? '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CONTRACT_COLUMNS = [
  { key: 'clientName', label: 'Client', strong: true, wrap: true },
  { key: 'title', label: 'Contract', wrap: true },
  {
    key: 'status',
    label: 'Status',
    render: (r) => (
      <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${STATUS_TONE[r.status] || STATUS_TONE.pending}`}>
        {statusLabel(r.status)}
      </span>
    ),
  },
  { key: 'startDate', label: 'Start', render: (r) => formatDate(r.startDate) },
  { key: 'dueDate', label: 'Due', render: (r) => formatDate(r.dueDate) },
  { key: 'completedAt', label: 'Completed', render: (r) => formatDate(r.completedAt) },
  { key: 'tasksCompleted', label: 'Work done', align: 'right', render: (r) => `${r.tasks.completed}/${r.tasks.total}` },
  { key: 'tasksThisMonth', label: 'This month', align: 'right', render: (r) => r.tasks.completedThisMonth },
  {
    key: 'progress',
    label: 'Progress',
    align: 'right',
    render: (r) => (
      <span className="inline-flex items-center gap-2">
        <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-slate-200 sm:inline-block">
          <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${r.tasks.percent}%` }} />
        </span>
        <span>{r.tasks.percent}%</span>
      </span>
    ),
  },
  { key: 'workers', label: 'Workers', wrap: true, render: (r) => r.workers.join(', ') || '—' },
];

const WORK_COLUMNS = [
  { key: 'completedAt', label: 'Completed on', strong: true, render: (r) => formatDate(r.completedAt) },
  { key: 'title', label: 'Work item', wrap: true },
  { key: 'contractTitle', label: 'Contract', wrap: true },
  { key: 'clientName', label: 'Client', wrap: true },
  { key: 'dueDate', label: 'Due', render: (r) => formatDate(r.dueDate) },
  {
    key: 'onTime',
    label: 'On time',
    render: (r) => (
      <span className={`text-xs font-medium ${r.onTime ? 'text-emerald-600' : 'text-red-600'}`}>{r.onTime ? 'Yes' : 'No'}</span>
    ),
  },
  { key: 'workers', label: 'Workers', wrap: true, render: (r) => r.workers.join(', ') || '—' },
];

const WORKER_COLUMNS = [
  { key: 'name', label: 'Worker', strong: true, wrap: true },
  { key: 'plannedDays', label: 'Planned days', align: 'right' },
  { key: 'plannedContracts', label: 'Contracts planned', align: 'right' },
  { key: 'tasksCompleted', label: 'Work items completed', align: 'right' },
  { key: 'tasksPending', label: 'Still open at month end', align: 'right' },
];

const NOTE_COLUMNS = [
  { key: 'createdAt', label: 'Date', strong: true, render: (n) => formatDate(n.createdAt) },
  { key: 'authorName', label: 'Worker' },
  { key: 'contractTitle', label: 'Contract', wrap: true },
  { key: 'message', label: 'Note', wrap: true },
];

export default function Reports() {
  const todayBadge = todayISO().slice(0, 7);
  const monthOptions = useMemo(() => recentMonths(12), []);
  const [month, setMonth] = useState(todayBadge);
  const [reload, setReload] = useState(0);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [downloading, setDownloading] = useState('');
  const [backupStatus, setBackupStatus] = useState(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMessage, setBackupMessage] = useState('');

  async function loadBackupStatus() {
    try {
      setBackupStatus(await api('/backups/status'));
    } catch {
      setBackupStatus(null);
    }
  }

  useEffect(() => {
    loadBackupStatus();
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api(`/reports/monthly?month=${encodeURIComponent(month)}`)
      .then((data) => {
        if (active) setReport(data);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [month, reload]);

  const monthLabel = monthOptions.find((o) => o.value === month)?.label || month;
  const relativeLabel = month === todayBadge ? 'This month' : monthLabel;

  const contracts = report ? report.contracts : [];
  const completedWork = report
    ? report.completedWork.slice().sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || '') || a.title.localeCompare(b.title))
    : [];
  const workers = report
    ? report.workers.slice().sort((a, b) => b.tasksCompleted - a.tasksCompleted || a.name.localeCompare(b.name))
    : [];
  const notes = report ? report.notes.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) : [];

  // Downloads go through the API helper, so an expired session shows an error
  // instead of saving an error page as a .pdf file.
  async function download(format) {
    setDownloadError('');
    setDownloading(format);
    try {
      await downloadFile(
        `/reports/monthly/export?month=${encodeURIComponent(month)}&format=${format}`,
        `ContractFlow-Monthly-Report-${month}.${format}`
      );
    } catch (err) {
      setDownloadError(err.message || 'Could not download the report');
    } finally {
      setDownloading('');
    }
  }

  // Sends a copy off the server right now (when an upload target is set up).
  async function sendOffsite() {
    setBackupMessage('');
    setBackupBusy(true);
    try {
      const res = await api('/backups/run', { method: 'POST' });
      setBackupMessage(
        res.offsite.ok
          ? `A copy of ${res.fileName} was sent off-site.`
          : res.offsite.attempted
            ? `The copy could not be sent: ${res.offsite.error}`
            : 'The backup was made on the server. No off-site copy is set up yet.'
      );
      await loadBackupStatus();
    } catch (err) {
      setBackupMessage(err.message || 'The backup failed');
    } finally {
      setBackupBusy(false);
    }
  }

  // One click for the monthly save: all data in a single file.
  async function downloadBackup() {
    setDownloadError('');
    setDownloading('backup');
    try {
      await downloadFile('/backups/download', `ContractFlow-backup-${month}.json.gz`);
    } catch (err) {
      setDownloadError(err.message || 'Could not download the backup');
    } finally {
      setDownloading('');
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Monthly report</h1>
        <p className="text-sm text-slate-500">Contracts, completed work and workforce activity for any month.</p>
      </div>

      <div className="flex flex-col gap-3 rounded-xl bg-white p-3 ring-1 ring-slate-200 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Month" hint="Pick a month to report on">
            <Select value={month} onChange={(e) => setMonth(e.target.value)} className="w-48 sm:w-56">
              {monthOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Button disabled={loading} onClick={() => setReload((n) => n + 1)}>
            Generate
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
          <Button
            variant="secondary"
            disabled={loading || !!downloading}
            onClick={() => download('pdf')}
          >
            {downloading === 'pdf' ? 'Preparing…' : 'Export PDF'}
          </Button>
          <Button
            variant="secondary"
            disabled={loading || !!downloading}
            onClick={() => download('docx')}
          >
            {downloading === 'docx' ? 'Preparing…' : 'Export Word'}
          </Button>
          <Button
            variant="secondary"
            disabled={loading || !!downloading}
            onClick={() => download('xlsx')}
          >
            {downloading === 'xlsx' ? 'Preparing…' : 'Export Excel'}
          </Button>
        </div>
      </div>

      <div className="space-y-3 rounded-xl bg-white p-3 ring-1 ring-slate-200">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-slate-900">Data backup</p>
            <p className="text-xs text-slate-500">
              {backupStatus
                ? backupStatus.offsiteConfigured
                  ? 'A copy is sent off-site after every backup.'
                  : 'No off-site copy is set up yet. A file on the server is lost if the server is replaced.'
                : 'Checking the backup setting…'}
            </p>
            {backupStatus?.runs?.[0] && (
              <p className="mt-1 text-xs text-slate-500">
                Last run {formatDateTime(backupStatus.runs[0].createdAt)} ·{' '}
                {backupStatus.runs[0].offsite === 'sent'
                  ? 'off-site copy sent'
                  : backupStatus.runs[0].offsite === 'failed'
                    ? 'off-site copy failed'
                    : 'server copy only'}
              </p>
            )}
            {backupStatus && !backupStatus.alertsConfigured && (
              <p className="mt-1 text-xs text-amber-700">
                No alert webhook is set, so a failed backup is only visible here.
              </p>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
            <Button
              variant="secondary"
              onClick={loadBackupStatus}
              disabled={backupBusy}
            >
              Refresh
            </Button>
            <Button
              variant="secondary"
              onClick={downloadBackup}
              disabled={!!downloading || backupBusy}
            >
              {downloading === 'backup' ? 'Preparing…' : 'Download backup'}
            </Button>
            <Button onClick={sendOffsite} disabled={backupBusy}>
              {backupBusy ? 'Sending…' : 'Back up now'}
            </Button>
          </div>
        </div>
        {backupMessage && (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700 ring-1 ring-slate-200">
            {backupMessage}
          </p>
        )}
        {backupStatus?.runs?.[0]?.error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 ring-1 ring-red-200">
            Last error: {backupStatus.runs[0].error}
          </p>
        )}
      </div>

      <ErrorText>{downloadError}</ErrorText>
      <ErrorText>{error}</ErrorText>

      {loading ? (
        <div className="flex justify-center py-10 text-slate-400">
          <Spinner className="h-7 w-7" />
        </div>
      ) : report === null ? (
        <p className="text-sm text-slate-500">No report data.</p>
      ) : (
        <>
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Summary</h2>
              <span className="text-xs text-slate-500">
                {relativeLabel} · {formatDate(report.period.from)} to {formatDate(report.period.to)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {kpiItems(report.summary).map((k) => (
                <KpiTile key={k.label} {...k} />
              ))}
            </div>
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Contracts</h2>
              <span className="text-xs text-slate-500">{contracts.length} contract{contracts.length === 1 ? '' : 's'} in {relativeLabel}</span>
            </div>
            <DataTable columns={CONTRACT_COLUMNS} rows={contracts} />
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Completed work</h2>
              <span className="text-xs text-slate-500">{completedWork.length} work item{completedWork.length === 1 ? '' : 's'} completed</span>
            </div>
            <DataTable columns={WORK_COLUMNS} rows={completedWork} />
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Worker activity</h2>
              <span className="text-xs text-slate-500">{workers.length} worker{workers.length === 1 ? '' : 's'}</span>
            </div>
            <DataTable columns={WORKER_COLUMNS} rows={workers} />
          </Card>

          {notes.length > 0 && (
            <Card className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900">Notes from the team</h2>
                <span className="text-xs text-slate-500">{notes.length} note{notes.length === 1 ? '' : 's'}</span>
              </div>
              <DataTable columns={NOTE_COLUMNS} rows={notes} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}
