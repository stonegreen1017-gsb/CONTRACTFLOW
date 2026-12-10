// Last good copy of a page's data, kept on the phone.
//
// The service worker can open the app with no signal, but it cannot answer API
// calls. This small cache lets a worker reopen the checklist offline and keep
// ticking; the server copy wins again as soon as the network returns.
const PREFIX = 'cf_data_';

export function saveCache(key, data) {
  try {
    localStorage.setItem(`${PREFIX}${key}`, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // Storage may be full or blocked; the page still works online.
  }
}

export function readCache(key) {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${PREFIX}${key}`) || 'null');
    return parsed?.data ?? null;
  } catch {
    return null;
  }
}
