/* Thin client for the local server's IMSLP endpoints.
 *
 * The browser never talks to imslp.org directly: IMSLP does not send CORS
 * headers, so server.js proxies the MediaWiki API, parses work pages and
 * streams score PDFs.
 */

async function json(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.json()).error || '';
    } catch { /* response was not JSON */ }
    throw new Error(detail || `Request failed (${res.status})`);
  }
  return res.json();
}

export function searchWorks(query, limit = 20) {
  return json(`/api/search?q=${encodeURIComponent(query)}&limit=${limit}`);
}

export function loadWork(title) {
  return json(`/api/work?title=${encodeURIComponent(title)}`);
}

/** Throws an Error with `.code === 'blocked'` when IMSLP serves its bot check. */
export async function fetchScoreById(index) {
  const res = await fetch(`/api/score?id=${encodeURIComponent(index)}`);
  if (res.ok) return res.arrayBuffer();
  let payload = {};
  try {
    payload = await res.json();
  } catch { /* not JSON */ }
  const error = new Error(payload.error || 'Score download failed');
  error.code = payload.code || 'failed';
  throw error;
}
