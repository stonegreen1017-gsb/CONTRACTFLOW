import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Input,
  Modal,
  ProgressBar,
  Spinner,
  StatusBadge,
  Textarea,
} from '../../components/ui.jsx';
import { formatDate, isOverdue } from '../../lib/format.js';
import { ScheduleConflicts } from '../../components/ScheduleConflicts.jsx';

const emptyTask = { title: '', description: '', dueDate: '', assigneeIds: [] };

export default function ContractDetail() {
  const { id } = useParams();

  const [detail, setDetail] = useState(null);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [taskModal, setTaskModal] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [taskForm, setTaskForm] = useState(emptyTask);
  const [taskError, setTaskError] = useState('');
  const [saving, setSaving] = useState(false);

  const [assignModal, setAssignModal] = useState(false);
  const [assignForm, setAssignForm] = useState([]);
  const [assignError, setAssignError] = useState('');
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignDate, setAssignDate] = useState('');
  const [assignDateOriginal, setAssignDateOriginal] = useState('');
  const [closing, setClosing] = useState(false);

  // A deleted work item can be put back with one tap.
  const [undoTaskId, setUndoTaskId] = useState(null);

  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [noteVisible, setNoteVisible] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState('');

  async function load() {
    setLoading(true);
    try {
      const data = await api(`/contracts/${id}`);
      setDetail(data);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    api('/users?role=worker')
      .then((d) => setWorkers(d.users))
      .catch(() => setWorkers([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  function openCreateTask() {
    setEditingTask(null);
    setTaskForm(emptyTask);
    setTaskError('');
    setTaskModal(true);
  }

  function openEditTask(task) {
    setEditingTask(task);
    setTaskForm({
      title: task.title,
      description: task.description || '',
      dueDate: task.dueDate || '',
      assigneeIds: task.assignees.map((a) => a.userId),
    });
    setTaskError('');
    setTaskModal(true);
  }

  function toggleAssignee(userId) {
    setTaskForm((f) => ({
      ...f,
      assigneeIds: f.assigneeIds.includes(userId)
        ? f.assigneeIds.filter((x) => x !== userId)
        : [...f.assigneeIds, userId],
    }));
  }

  async function handleSaveTask(e) {
    e.preventDefault();
    setSaving(true);
    setTaskError('');
    try {
      // A task may not fall due after the client deadline.
      const contract = detail?.contract;
      if (taskForm.dueDate && contract?.dueDate && taskForm.dueDate > contract.dueDate) {
        setTaskError(`The task due date cannot be after the contract due date (${contract.dueDate}).`);
        return;
      }
      if (taskForm.dueDate && contract?.startDate && taskForm.dueDate < contract.startDate) {
        setTaskError(`The task due date cannot be before the contract start date (${contract.startDate}).`);
        return;
      }
      const payload = {
        title: taskForm.title,
        description: taskForm.description || null,
        dueDate: taskForm.dueDate || null,
      };
      if (editingTask) {
        await api(`/tasks/${editingTask.id}`, { method: 'PATCH', body: payload });
        const res = await api(`/tasks/${editingTask.id}/assignments`, {
          method: 'PUT',
          body: { userIds: taskForm.assigneeIds },
        });
        setDetail(res);
      } else {
        const res = await api(`/contracts/${id}/tasks`, {
          method: 'POST',
          body: { ...payload, assigneeIds: taskForm.assigneeIds },
        });
        setDetail(res);
      }
      setTaskModal(false);
    } catch (err) {
      setTaskError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTask(task) {
    if (!window.confirm(`Move task "${task.title}" to the undo bin?`)) return;
    try {
      const res = await api(`/tasks/${task.id}`, { method: 'DELETE' });
      setDetail(res);
      setUndoTaskId(res.deletedTaskId || null);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }

  async function restoreTask() {
    if (!undoTaskId) return;
    try {
      const res = await api(`/tasks/${undoTaskId}/restore`, { method: 'POST' });
      setDetail(res);
      setUndoTaskId(null);
    } catch (err) {
      setError(err.message);
    }
  }

  async function submitOfficeNote(e) {
    e.preventDefault();
    setNoteSaving(true);
    setNoteError('');
    try {
      const res = await api(`/contracts/${id}/notes`, {
        method: 'POST',
        body: { message: noteText, visibleToCrew: noteVisible },
      });
      setDetail(res);
      setNoteOpen(false);
      setNoteText('');
    } catch (err) {
      setNoteError(err.message);
    } finally {
      setNoteSaving(false);
    }
  }

  function openAssignEdit() {
    setAssignForm(detail.assignees.map((a) => a.userId));
    const firstDay = detail.assignees[0]?.scheduledDate || '';
    setAssignDate(firstDay);
    setAssignDateOriginal(firstDay);
    setAssignError('');
    setAssignSaving(false);
    setAssignModal(true);
  }

  function toggleAssign(userId) {
    setAssignForm((ids) =>
      ids.includes(userId) ? ids.filter((x) => x !== userId) : [...ids, userId]
    );
  }

  async function setClosed(closed) {
    const verb = closed ? 'close' : 'reopen';
    const question = closed
      ? 'Close this contract? The assigned workers will be told it is closed.'
      : 'Reopen this contract? Its status will follow the tasks again.';
    if (!window.confirm(question)) return;
    setClosing(true);
    setError('');
    try {
      const res = await api(`/contracts/${id}/${verb}`, { method: 'POST' });
      setDetail(res);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setClosing(false);
    }
  }

  async function saveAssignments(e) {
    e.preventDefault();
    setAssignSaving(true);
    setAssignError('');
    try {
      // These checks sit inside the try, so a bad date still turns the button
      // back on through the finally block below.
      const contract = detail?.contract;
      if (assignDate && contract?.dueDate && assignDate > contract.dueDate) {
        setAssignError(`The work date cannot be after the contract due date (${contract.dueDate}).`);
        return;
      }
      if (assignDate && contract?.startDate && assignDate < contract.startDate) {
        setAssignError(
          `The work date cannot be before the contract start date (${contract.startDate}).`
        );
        return;
      }
      // Only send a planned day when the boss actually changed it. Otherwise
      // workers keep their own planned days (set from the calendar) instead of
      // being collapsed onto the first worker's day.
      const body = { userIds: assignForm };
      if (assignDate !== assignDateOriginal) {
        body.scheduledDate = assignDate || null;
      }
      const res = await api(`/contracts/${id}/assignments`, {
        method: 'PUT',
        body,
      });
      setDetail(res);
      setAssignModal(false);
    } catch (err) {
      setAssignError(err.message);
    } finally {
      setAssignSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center py-10 text-slate-400">
        <Spinner className="h-7 w-7" />
      </div>
    );
  }
  if (!detail && error) return <ErrorText>{error}</ErrorText>;
  if (!detail) return null;

  const { contract, tasks, feedback, assignees } = detail;
  const activeWorkers = workers.filter((w) => w.isActive !== false);

  return (
    <div className="space-y-4">
      <Link to="/admin/contracts" className="text-sm font-medium text-slate-500 hover:text-slate-900">
        ← All contracts
      </Link>

      {/* A failed action shows here; the page itself stays on screen. */}
      <ErrorText>{error}</ErrorText>

      <Card className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-slate-900">{contract.title}</h1>
            <p className="text-sm text-slate-500">{contract.clientName}</p>
          </div>
          <StatusBadge status={contract.status} />
        </div>

        {contract.description && <p className="text-sm text-slate-600">{contract.description}</p>}

        {detail.client && (detail.client.address || detail.client.phone) && (
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700 ring-1 ring-slate-200">
            <p className="text-xs font-medium text-slate-500">Site</p>
            {detail.client.address && <p>{detail.client.address}</p>}
            {detail.client.phone && (
              <a href={`tel:${detail.client.phone}`} className="font-medium text-slate-900 underline">
                {detail.client.phone}
              </a>
            )}
          </div>
        )}

        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>
            {formatDate(contract.startDate)} → {formatDate(contract.dueDate)}
          </span>
          <span>
            {contract.progress.completed}/{contract.progress.total} tasks · {contract.progress.percent}%
          </span>
        </div>
        <ProgressBar percent={contract.progress.percent} />

        <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <span className="text-xs text-slate-500">
            {contract.manuallyClosed
              ? 'Closed by the office'
              : 'Status follows the tasks automatically'}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setClosed(!contract.manuallyClosed)}
            disabled={closing}
          >
            {closing ? (
              <Spinner className="h-4 w-4" />
            ) : contract.manuallyClosed ? (
              'Reopen contract'
            ) : (
              'Close contract'
            )}
          </Button>
        </div>

        <div className="space-y-2 border-t border-slate-100 pt-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Assigned workers</span>
            <Button variant="ghost" size="sm" onClick={openAssignEdit}>
              Edit assignment
            </Button>
          </div>
          {assignees.length === 0 ? (
            <p className="text-xs italic text-slate-400">No workers assigned yet</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {assignees.map((a) => (
                <span
                  key={a.userId}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ring-1 ${
                    a.isAccepted
                      ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                      : 'bg-amber-50 text-amber-700 ring-amber-200'
                  }`}
                >
                  {a.isAccepted ? '✓' : '○'} {a.name}
                  <span className="text-[10px] font-normal opacity-80">
                    {a.isAccepted ? 'accepted' : 'pending'}
                  </span>
                  {a.scheduledDate && (
                    <span className="text-[10px] font-semibold opacity-80">
                      · {formatDate(a.scheduledDate)}
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      </Card>

      {undoTaskId && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white">
          <span className="truncate">Work item moved to the undo bin</span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              onClick={restoreTask}
              className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100"
            >
              Undo
            </button>
            <button
              onClick={() => setUndoTaskId(null)}
              className="rounded-lg px-2 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-900">Tasks ({tasks.length})</h2>
        <Button size="sm" onClick={openCreateTask}>
          + Add task
        </Button>
      </div>

      {tasks.length === 0 ? (
        <EmptyState
          title="No tasks yet"
          description="Break this contract into checklist tasks and assign them to workers."
          action={<Button onClick={openCreateTask}>+ Add task</Button>}
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {tasks.map((task) => {
            const overdue = isOverdue(task.dueDate, task.status === 'completed');
            return (
              <Card key={task.id} className={`space-y-2 ${overdue ? 'ring-red-300' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-semibold text-slate-900">{task.title}</p>
                  <StatusBadge status={task.status} />
                </div>
                {task.description && <p className="text-sm text-slate-600">{task.description}</p>}
                <p className={`text-xs ${overdue ? 'font-medium text-red-600' : 'text-slate-500'}`}>
                  Due {formatDate(task.dueDate)}
                </p>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {task.assignees.length === 0 ? (
                    <span className="text-xs italic text-slate-400">Unassigned</span>
                  ) : (
                    task.assignees.map((a) => (
                      <span
                        key={a.assignmentId}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ring-1 ${
                          a.isCompleted
                            ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                            : 'bg-slate-50 text-slate-600 ring-slate-200'
                        }`}
                      >
                        {a.isCompleted ? '✓' : '○'} {a.name}
                      </span>
                    ))
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button variant="ghost" size="sm" onClick={() => openEditTask(task)}>
                    Edit / assign
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-600 hover:bg-red-50"
                    onClick={() => handleDeleteTask(task)}
                  >
                    Delete
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between pt-2">
        <h2 className="text-base font-semibold text-slate-900">Feedback & notes</h2>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setNoteOpen(true);
            setNoteText('');
            setNoteError('');
            setNoteVisible(false);
          }}
        >
          + Office note
        </Button>
      </div>
      {feedback.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white/50 px-4 py-6 text-center text-sm text-slate-500">
          No feedback submitted yet. Worker notes will appear here.
        </p>
      ) : (
        <div className="grid gap-2 lg:grid-cols-2">
          {feedback.map((f) => (
            <Card key={f.id} className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-medium text-slate-700">
                  {f.authorName}
                  {f.authorRole === 'admin' ? ' (office)' : ''}
                </span>
                <span>{formatDate(f.createdAt)}</span>
              </div>
              <p className="text-sm text-slate-700">{f.message}</p>
              <p className="text-xs text-slate-400">
                {f.visibility === 'all' ? 'Visible to the crew' : 'Office only'}
                {f.taskId ? ' · on a task' : ''}
              </p>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={taskModal}
        title={editingTask ? 'Edit task' : 'New task'}
        onClose={() => setTaskModal(false)}
      >
        <form onSubmit={handleSaveTask} className="space-y-4">
          <Field label="Task title">
            <Input
              value={taskForm.title}
              onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
              placeholder="e.g. Measure and order materials"
              required
            />
          </Field>
          <Field label="Description">
            <Textarea
              value={taskForm.description}
              onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
              placeholder="Details, instructions..."
            />
          </Field>
          <Field
            label="Due date"
            hint={
              contract.dueDate
                ? `Must be on or before the contract due date (${contract.dueDate})`
                : undefined
            }
          >
            <Input
              type="date"
              value={taskForm.dueDate}
              min={contract.startDate || undefined}
              max={contract.dueDate || undefined}
              onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })}
            />
          </Field>

          <div>
            <span className="mb-2 block text-sm font-medium text-slate-700">Assign to workers</span>
            {activeWorkers.length === 0 ? (
              <p className="text-sm text-slate-500">No workers yet. Add workers first.</p>
            ) : (
              <div className="space-y-2">
                {activeWorkers.map((w) => (
                  <label
                    key={w.id}
                    className="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      className="h-5 w-5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                      checked={taskForm.assigneeIds.includes(w.id)}
                      onChange={() => toggleAssignee(w.id)}
                    />
                    <span className="text-sm text-slate-800">{w.name}</span>
                    <span className="ml-auto text-xs text-slate-400">{w.phone}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <ErrorText>{taskError}</ErrorText>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setTaskModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Spinner className="h-4 w-4" /> : editingTask ? 'Save task' : 'Add task'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={noteOpen} title="Note from the office" onClose={() => setNoteOpen(false)}>
        <form onSubmit={submitOfficeNote} className="space-y-4">
          <Textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="e.g. The client changed the gate code to 4411."
            autoFocus
            required
          />
          <label className="flex items-start gap-3 rounded-lg border border-slate-200 px-3 py-2.5">
            <input
              type="checkbox"
              className="mt-0.5 h-5 w-5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              checked={noteVisible}
              onChange={(e) => setNoteVisible(e.target.checked)}
            />
            <span className="text-sm text-slate-700">
              Show this note to the crew
              <span className="block text-xs text-slate-500">
                Without this, only the office can read it.
              </span>
            </span>
          </label>
          <ErrorText>{noteError}</ErrorText>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setNoteOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={noteSaving || !noteText.trim()}>
              {noteSaving ? <Spinner className="h-4 w-4" /> : 'Add note'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={assignModal} title="Plan & assign workers" onClose={() => setAssignModal(false)}>
        <form onSubmit={saveAssignments} className="space-y-4">
          <p className="text-sm text-slate-500">
            Pick the crew and the day they should do this job. The day shows on their calendar, and
            new workers get a notification in the app.
          </p>

          <Field
            label="Work date"
            hint={
              contract.dueDate
                ? `This day appears on the worker's calendar. Must be on or before ${contract.dueDate}`
                : "This day appears on the worker's calendar"
            }
          >
            <Input
              type="date"
              value={assignDate}
              min={contract.startDate || undefined}
              max={contract.dueDate || undefined}
              onChange={(e) => setAssignDate(e.target.value)}
            />
          </Field>
          {activeWorkers.length === 0 ? (
            <p className="text-sm text-slate-500">No workers yet. Add workers first.</p>
          ) : (
            <div className="space-y-2">
              {activeWorkers.map((w) => (
                <label
                  key={w.id}
                  className="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    className="h-5 w-5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                    checked={assignForm.includes(w.id)}
                    onChange={() => toggleAssign(w.id)}
                  />
                  <span className="text-sm text-slate-800">{w.name}</span>
                  <span className="ml-auto text-xs text-slate-400">{w.phone}</span>
                </label>
              ))}
            </div>
          )}

          <ScheduleConflicts
            date={assignDate}
            userIds={assignForm}
            excludeContractId={detail?.contract?.id}
            onChanged={load}
          />

          <ErrorText>{assignError}</ErrorText>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setAssignModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={assignSaving}>
              {assignSaving ? <Spinner className="h-4 w-4" /> : 'Save workers'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
