// Offline ticks.
//
// A worker on a site often has no signal. When a tick cannot reach the server,
// the intended state is kept in the phone and sent later, so the checklist is
// not lost and the worker does not have to remember what was done.
//
// Every saved tick carries the id of the worker who made it. If another worker
// signs in on the same phone, their page only sees their own ticks; the first
// worker's work is not sent under the wrong account.
import { api } from '../api/client.js';

const KEY = 'cf_pending_ticks';

function readRaw() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // A full storage area must not break the page.
  }
  window.dispatchEvent(new Event('cf:queue'));
}

// `taskId` is the task the worker ticked; one pending state per task is enough.
export function queueTick(taskId, completed, userId) {
  const list = readRaw().filter((t) => !(t.taskId === taskId && t.userId === userId));
  list.push({ taskId, completed, at: Date.now(), userId: userId ?? null });
  write(list);
}

export function readQueue(userId) {
  const all = readRaw();
  if (userId === undefined || userId === null) return all;
  return all.filter((t) => t.userId === userId);
}

export function queueCount(userId) {
  return readQueue(userId).length;
}

export function queuedFor(taskId, userId) {
  return readQueue(userId).find((t) => t.taskId === taskId) || null;
}

// A network failure has no HTTP status; a refusal from the server does.
export function isNetworkError(err) {
  return !err || err.status === undefined;
}

// Sends every saved tick that belongs to this worker. A tick the server
// refuses (the contract was closed, the task was deleted) is dropped: it can
// never succeed.
export async function flushQueue(userId) {
  const list = readQueue(userId);
  let sent = 0;
  let dropped = 0;
  for (const item of list) {
    try {
      await api(`/me/tasks/${item.taskId}`, {
        method: 'PATCH',
        body: { completed: item.completed },
      });
      sent += 1;
      write(
        readRaw().filter(
          (t) => !(t.taskId === item.taskId && t.at === item.at && t.userId === item.userId)
        )
      );
    } catch (err) {
      if (isNetworkError(err)) break; // still offline: keep the rest
      dropped += 1;
      write(
        readRaw().filter(
          (t) => !(t.taskId === item.taskId && t.at === item.at && t.userId === item.userId)
        )
      );
    }
  }
  return { sent, dropped };
}
