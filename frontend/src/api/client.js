// Small fetch wrapper that always sends cookies and, for mutating requests,
// the CSRF token that the API set in the readable "cf_csrf" cookie.
const API_BASE = import.meta.env.VITE_API_BASE || '';

function readCookie(name) {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : '';
}

export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());

  const res = await fetch(`${API_BASE}/api${path}`, {
    method,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(isMutating ? { 'X-CSRF-Token': readCookie('cf_csrf') } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const hasJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = hasJson ? await res.json() : null;

  if (!res.ok) {
    // The session expired or was revoked: let the app drop back to the login
    // screen instead of leaving the page stuck on an error.
    if (res.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('cf:unauthorized'));
    }
    const error = new Error(data?.error || `Request failed (${res.status})`);
    error.status = res.status;
    error.details = data?.details;
    throw error;
  }
  return data;
}

// Downloads a file from the API. Unlike a plain link, this reports a failed
// request (for example an expired session) instead of saving the error page as
// if it were a report.
export async function downloadFile(path, fallbackName = 'download') {
  const res = await fetch(`${API_BASE}/api${path}`, { credentials: 'include' });

  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('cf:unauthorized'));
    }
    const hasJson = (res.headers.get('content-type') || '').includes('application/json');
    const data = hasJson ? await res.json().catch(() => null) : null;
    throw new Error(data?.error || `Download failed (${res.status})`);
  }

  const disposition = res.headers.get('content-disposition') || '';
  const named = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = named ? named[1] : fallbackName;

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before the URL is freed.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
