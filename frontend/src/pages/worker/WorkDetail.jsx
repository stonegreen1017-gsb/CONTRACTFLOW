import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorText,
  Modal,
  ProgressBar,
  Spinner,
  StatusBadge,
  Textarea,
} from '../../components/ui.jsx';
import { formatDate, isOverdue } from '../../lib/format.js';

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
      <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// A worker's interactive checklist for one contract: tick tasks, leave notes,
// and mark the whole contract done.
export default function WorkDetail() {
  const { id } = useParams();

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyTaskId, setBusyTaskId] = useState(null);
  const [markingDone, setMarkingDone] = useState(false);
  const [accepting, setAccepting] = useState(false);

  const [noteTarget, setNoteTarget] = useState(null); // { taskId, label }
  const [noteText, setNoteText] = useState('');
  const [noteError, setNoteError] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api(`/me/work/${id}`)
      .then((data) => {
        if (active) setDetail(data);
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
  }, [id]);

  async function toggleTask(task) {
    setBusyTaskId(task.id);
    setError('');
    try {
      const data = await api(`/me/tasks/${task.id}`, {
        method: 'PATCH',
        body: { completed: !task.completed },
      });
      setDetail(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyTaskId(null);
    }
  }

  function openNote(taskId, label) {
    setNoteTarget({ taskId, label });
    setNoteText('');
    setNoteError('');
  }

  async function submitNote(e) {
    e.preventDefault();
    setSavingNote(true);
    setNoteError('');
    try {
      const data = await api(`/me/contracts/${id}/feedback`, {
        method: 'POST',
        body: { message: noteText, taskId: noteTarget.taskId },
      });
      setDetail(data);
      setNoteTarget(null);
    } catch (err) {
      setNoteError(err.message);
    } finally {
      setSavingNote(false);
    }
  }

  async function acceptWork() {
    setAccepting(true);
    setError('');
    try {
      const data = await api(`/me/contracts/${id}/accept`, { method: 'POST' });
      setDetail(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setAccepting(false);
    }
  }

  async function markDone() {
    if (!window.confirm('Mark the whole contract as done? This ticks off all your remaining tasks.')) {
      return;
    }
    setMarkingDone(true);
    setError('');
    try {
      const data = await api(`/me/contracts/${id}/complete`, { method: 'POST' });
      setDetail(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setMarkingDone(false);
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center py-10 text-slate-400">
        <Spinner className="h-7 w-7" />
      </div>
    );
  }
  if (error && !detail) return <ErrorText>{error}</ErrorText>;
  if (!detail) return null;

  const { contract, tasks, feedback, progress } = detail;
  const contractNotes = feedback.filter((f) => !f.taskId);
  const notesFor = (taskId) => feedback.filter((f) => f.taskId === taskId);

  return (
    <div className="space-y-4">
      <Link to="/my-work" className="text-sm font-medium text-slate-500 hover:text-slate-900">
        ← My Work
      </Link>

      <Card className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-slate-900">{contract.title}</h1>
            <p className="text-sm text-slate-500">{contract.clientName}</p>
          </div>
          <StatusBadge status={contract.status} />
        </div>

        {contract.description && <p className="text-sm text-slate-600">{contract.description}</p>}

        {contract.scheduledDate && (
          <p className="rounded-lg bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200">
            Planned for {formatDate(contract.scheduledDate)}
          </p>
        )}

        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>
            {formatDate(contract.startDate)} → {formatDate(contract.dueDate)}
          </span>
          <span>
            {progress.completed}/{progress.total} of my tasks · {progress.percent}%
          </span>
        </div>
        <ProgressBar percent={progress.percent} />
      </Card>

      <ErrorText>{error}</ErrorText>

      {contract.manuallyClosed && (
        <p className="rounded-xl bg-slate-100 px-4 py-3 text-center text-sm font-medium text-slate-700 ring-1 ring-slate-200">
          This contract was closed by the office. There is nothing left for you to do on it.
        </p>
      )}

      {contract.contractAssigned && !contract.accepted && !contract.manuallyClosed && (
        <div className="space-y-3 rounded-xl bg-amber-50 px-4 py-3 ring-1 ring-amber-200">
          <p className="text-sm font-medium text-amber-800">
            You have been assigned to this contract. Please accept it to confirm you have seen the
            details.
          </p>
          <Button size="lg" className="w-full" onClick={acceptWork} disabled={accepting}>
            {accepting ? <Spinner className="h-5 w-5" /> : 'Accept work'}
          </Button>
        </div>
      )}

      {contract.contractAssigned && contract.accepted && (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-center text-sm font-medium text-emerald-700 ring-1 ring-emerald-200">
          ✓ You accepted this contract
        </p>
      )}

      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-900">My checklist</h2>
        <span className="text-xs text-slate-500">
          {progress.completed}/{progress.total} done
        </span>
      </div>

      {tasks.length === 0 ? (
        <EmptyState title="No tasks assigned to you here" />
      ) : (
        <div className="space-y-3">
          {tasks.map((task) => {
            const overdue = isOverdue(task.dueDate, task.completed);
            const taskNotes = notesFor(task.id);
            return (
              <Card key={task.id} className={`space-y-2 ${overdue ? 'ring-red-300' : ''}`}>
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => toggleTask(task)}
                    disabled={busyTaskId === task.id}
                    aria-pressed={task.completed}
                    aria-label={task.completed ? 'Mark as not done' : 'Mark as done'}
                    className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border-2 transition ${
                      task.completed
                        ? 'border-emerald-500 bg-emerald-500 text-white'
                        : 'border-slate-300 bg-white text-transparent hover:border-slate-400'
                    } ${busyTaskId === task.id ? 'opacity-60' : ''}`}
                  >
                    <CheckIcon />
                  </button>

                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-semibold ${
                        task.completed ? 'text-slate-400 line-through' : 'text-slate-900'
                      }`}
                    >
                      {task.title}
                    </p>
                    {task.description && <p className="text-sm text-slate-600">{task.description}</p>}
                    <p className={`mt-0.5 text-xs ${overdue ? 'font-medium text-red-600' : 'text-slate-500'}`}>
                      {overdue ? 'Overdue · due ' : 'Due '}
                      {formatDate(task.dueDate)}
                    </p>
                  </div>
                </div>

                {taskNotes.length > 0 && (
                  <div className="ml-11 space-y-1.5">
                    {taskNotes.map((f) => (
                      <div key={f.id} className="rounded-lg bg-slate-50 px-3 py-2">
                        <p className="text-xs font-medium text-slate-500">
                          {f.authorName} · {formatDate(f.createdAt)}
                        </p>
                        <p className="text-sm text-slate-700">{f.message}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end">
                  <Button variant="ghost" size="sm" onClick={() => openNote(task.id, task.title)}>
                    + Note
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {progress.percent < 100 ? (
        <Button
          size="lg"
          className="w-full"
          onClick={markDone}
          disabled={markingDone || tasks.length === 0}
        >
          {markingDone ? <Spinner className="h-5 w-5" /> : 'Mark contract done'}
        </Button>
      ) : (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-center text-sm font-medium text-emerald-700 ring-1 ring-emerald-200">
          All your tasks are done. Nice work!
        </p>
      )}

      <div className="flex items-center justify-between pt-2">
        <h2 className="text-base font-semibold text-slate-900">Contract notes</h2>
        <Button variant="secondary" size="sm" onClick={() => openNote(null, 'the whole contract')}>
          + Add note
        </Button>
      </div>

      {contractNotes.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white/50 px-4 py-6 text-center text-sm text-slate-500">
          No notes yet. Leave a note to tell the boss how things are going.
        </p>
      ) : (
        <div className="space-y-2">
          {contractNotes.map((f) => (
            <Card key={f.id} className="space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-medium text-slate-700">{f.authorName}</span>
                <span>{formatDate(f.createdAt)}</span>
              </div>
              <p className="text-sm text-slate-700">{f.message}</p>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={!!noteTarget}
        title={noteTarget?.taskId ? 'Note on task' : 'Note on contract'}
        onClose={() => setNoteTarget(null)}
      >
        <form onSubmit={submitNote} className="space-y-4">
          <p className="text-sm text-slate-500">About: {noteTarget?.label}</p>
          <Textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Add details, blockers, or progress…"
            autoFocus
            required
          />
          <ErrorText>{noteError}</ErrorText>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setNoteTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingNote || !noteText.trim()}>
              {savingNote ? <Spinner className="h-4 w-4" /> : 'Send note'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
