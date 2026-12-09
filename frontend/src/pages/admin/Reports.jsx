import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { Button, Card, ErrorText, Field, Select, Spinner } from '../../components/ui.jsx';
import { formatDate } from '../../lib/format.js';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// The last 12 months, newest first, so older months can be reported on too.
function recentMonths(count = 12) {
  const now = new Date();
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

function kpis(group) {
  const items = [
    { label: 'Contracts in period', value: group.contracts.total },
    { label: 'New contracts', value: group.contracts.created },
    { label: 'Contracts completed', value: group.contracts.completed },
    { label: 'Still open', value: group.contracts.open },
    { label: 'Overdue', value: group.contracts.overdue },
    { label: 'Work items completed', value: group.tasks.completed },
    { label: 'Completed on time', value: group.tasks.onTime },
    { label: 'On-time rate', value: `${group.tasks.onTimeRate}%` },
    { label: 'Active workers', value: group.workers.active },
    { label: 'Planned workdays', value: group.workers.plannedDays },
    { label: 'Work items due this month', value: group.tasks.due },
  ];
  return items.map((item, i) => (
    <dl key={i} className="grid gap-0.5 sm:grid-cols-5">
      <dt>{item.label}</dt>
      <dd className="text-xl font-semibold text-slate-900">{item.value}</dd>
    </dl>
  ));
}

export default function Reports() {
  const todayBadge = new Date().toISOString().slice(0, 7);
  const monthOptions = useMemo(() => recentMonths(12), []);
  const [month, setMonth] = useState(todayBadge);
  const [reload, setReload] = useState(0);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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

  const workersRows = report
    ? report.workers
        .slice()
        .sort((a, b) => b.tasksCompleted - a.tasksCompleted || a.name.localeCompare(b.name))
        .map(
          (w) =>
            ['Worker', w.name, 'Planned days', w.plannedDays, 'Contracts planned', w.plannedContracts, 'Work items completed', w.tasksCompleted, 'Still open at month end', w.tasksPending],
        )
    : [];

  const contractsRows = report
    ? report.contracts.map((c) =>
        ['Client', c.clientName, 'Contract', c.title, 'Status', statusLabel(c.status), 'Start', formatDate(c.startDate), 'Due', formatDate(c.dueDate), 'Completed', formatDate(c.completedAt), 'Work done', `${c.tasks.completed}/${c.tasks.total}`, 'This month', c.tasks.completedThisMonth, 'Progress', `${c.tasks.percent}%`, 'Workers', c.workers.join(', ') || '—'],
      )
    : [];

  const workRows = report
    ? report.completedWork
        .slice()
        .sort((a, b) => b.completedAt?.localeCompare(a.completedAt) || a.title.localeCompare(b.title))
        .map((w) => ['Completed on', formatDate(w.completedAt), 'Work item', w.title, 'Contract', w.contractTitle, 'Client', w.clientName, 'Due', formatDate(w.dueDate), 'On time', w.onTime ? 'Yes' : 'No', 'Workers', w.workers.join(', ') || '—'])
    : [];

  const notesRows = report
    ? report.notes
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((n) => ['Date', formatDate(n.createdAt), 'Worker', n.authorName, 'Contract', n.contractTitle, 'Note', n.message])
    : [];

  async function download(format, label) {
    const a = document.createElement('a');
    a.href = `/api/reports/monthly/export?month=${encodeURIComponent(month)}&format=${format}`;
    a.download = `ContractFlow-Monthly-Report-${month}.${label}`;
    a.click();
  }

  function tableFrom(rows) {
    if (rows.length === 0) return <p className="text-sm text-slate-500">-</p>;
    const headers = rows[0].filter((_, i) => i % 2 === 0);
    return (
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr>
              {headers.map((h, i) => (
                <th key={i} className="rounded-tl-lg px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td key={i} className={`px-3 py-2 border-b border-slate-100 text-left ${(i % 2 === 0) ? 'bg-slate-50/40 font-medium text-slate-900' : ''}`}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Monthly report</h1>
        <p className="text-sm text-slate-500">Contracts, completed work and workforce activity for any month.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Field label="Month" hint="Pick a month to report on">
          <Select
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="w-48 sm:w-56"
          >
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
        <Button variant="secondary" disabled={loading} onClick={() => download('pdf', 'pdf')}>
          Export PDF
        </Button>
        <Button variant="secondary" disabled={loading} onClick={() => download('docx', 'docx')}>
          Export Word
        </Button>
        <Button variant="secondary" disabled={loading} onClick={() => download('xlsx', 'xlsx')}>
          Export Excel
        </Button>
      </div>

      <ErrorText>{error}</ErrorText>

      {loading ? (
        <div className="flex justify-center py-10 text-slate-400">
          <Spinner className="h-7 w-7" />
        </div>
      ) : report === null ? (
        <p className="text-sm text-slate-500">-</p>
      ) : (
        <>
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Summary</h2>
              <span className="text-xs text-slate-500">{relativeLabel}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">{kpis(report.summary)}</div>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900">Contracts</h2>
            <p className="text-xs text-slate-500">Contracts with activity in {relativeLabel}.</p>
            {tableFrom(contractsRows)}
          </Card>

          <Card className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900">Completed work</h2>
            <p className="text-xs text-slate-500">{report.completedWork.length} work item{report.completedWork.length === 1 ? '' : 's'} completed in {relativeLabel}.</p>
            {tableFrom(workRows)}
          </Card>

          <Card className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900">Worker activity</h2>
            <p className="text-xs text-slate-500">{report.workers.length} worker{report.workers.length === 1 ? '' : 's'} with planned or completed work in {relativeLabel}.</p>
            {tableFrom(workersRows)}
          </Card>

          {report.notes.length > 0 && (
            <Card className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900">Notes from the team</h2>
              <p className="text-xs text-slate-500">{report.notes.length} note{report.notes.length === 1 ? '' : 's'} written in {relativeLabel}.</p>
              {tableFrom(notesRows)}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
