/* ScoreFlow local server.
 *
 * Serves the static app and bridges IMSLP. The bridge exists because:
 *   • imslp.org sends no CORS headers, so the browser cannot read its API;
 *   • score PDFs are served behind IMSLP's own browser check, so the proxy
 *     reports that clearly instead of pretending the download worked.
 *
 * Run with:  bun server.js     (or: npm start)
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.SCOREFLOW_PORT || 4173);
const IMSLP = 'https://imslp.org';
const USER_AGENT =
  'ScoreFlow/1.0 (local orchestra practice app; contact: local user)';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

/* ------------------------------- Caching ------------------------------- */

const cache = new Map();
const CACHE_TTL = 10 * 60 * 1000;

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value) {
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 120) cache.delete(cache.keys().next().value);
  return value;
}

/* ------------------------------ Utilities ------------------------------ */

const decodeEntities = (text = '') =>
  text
    .replace(/&nbsp;/g, ' ')
    .replace(/&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#8211;/g, '–')
    .replace(/&#8212;/g, '—')
    .replace(/&[a-z]+;/gi, ' ');

const stripTags = (html = '') =>
  decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    },
  });

async function imslpFetch(url, options = {}) {
  return fetch(url, {
    ...options,
    headers: {
      'user-agent': USER_AGENT,
      accept: '*/*',
      ...(options.headers || {}),
    },
    redirect: 'follow',
  });
}

/* ------------------------------ IMSLP API ------------------------------ */

const deaccent = (text = '') =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * IMSLP's search requires every token, and its titles write numbers as
 * "No.5" — so "Beethoven Symphony No. 5" finds nothing while "Beethoven
 * Symphony" finds it. Build progressively looser variants of the query.
 */
function queryVariants(query) {
  const variants = [query];
  const stripped = query
    .replace(/\b(no|nr|op|opus)\.?\s*\d+[a-z]?/gi, ' ')
    .replace(/\b\d+\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (stripped && deaccent(stripped) !== deaccent(query)) variants.push(stripped);

  const words = stripped.split(/\s+/).filter(Boolean);
  if (words.length > 2) variants.push(words.slice(0, 2).join(' '));
  if (words.length > 1) variants.push(words[0]);

  return [...new Set(variants.filter((variant) => variant.length >= 2))];
}

/** Rank merged hits: numbers from the query, then matching words. */
function scoreTitle(title, query) {
  const haystack = deaccent(title);
  let score = 0;

  for (const number of query.match(/\d+/g) || []) {
    // "No.9" is the strong signal; catalogue numbers (B.9, Op.9) are weaker.
    if (new RegExp(`\\bno\\.?\\s*${number}(?!\\d)`).test(haystack)) score += 8;
    else if (new RegExp(`(^|\\D)${number}(\\D|$)`).test(haystack)) score += 2;
  }

  const words = deaccent(query)
    .split(/\s+/)
    .filter((word) => word.length > 2 && !['the', 'for', 'and', 'no'].includes(word));
  for (const word of words) if (haystack.includes(word)) score += 1;

  return score;
}

/**
 * IMSLP's index is accent-sensitive, so "Dvorak" never matches
 * "Dvořák, Antonín". The wiki does have redirects for the common spellings
 * (Dvorak → Category:Dvořák, Antonín), so resolve the first word and read that
 * page's work links as a composer catalogue fallback.
 */
async function composerCatalogue(token) {
  const cacheKey = `composer:${deaccent(token)}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const lookup = new URL(`${IMSLP}/api.php`);
  lookup.search = new URLSearchParams({
    action: 'query',
    titles: token,
    redirects: '1',
    format: 'json',
    origin: '*',
  }).toString();

  const lookupRes = await imslpFetch(lookup, { headers: { accept: 'application/json' } });
  if (!lookupRes.ok) return cacheSet(cacheKey, []);

  const pages = (await lookupRes.json())?.query?.pages || {};
  const page = Object.values(pages)[0];
  if (!page || page.missing !== undefined) return cacheSet(cacheKey, []);

  const pageUrl = `${IMSLP}/wiki/${encodeURIComponent(page.title.replace(/\s+/g, '_'))}`;
  const res = await imslpFetch(pageUrl, { headers: { accept: 'text/html' } });
  if (!res.ok) return cacheSet(cacheKey, []);

  const html = await res.text();
  const seen = new Set();
  const works = [];

  for (const match of html.matchAll(/href="\/wiki\/([^"#?]+)"/g)) {
    const slug = match[1];
    if (!slug.includes('(') || slug.includes(':')) continue;
    let title;
    try {
      title = decodeURIComponent(slug).replace(/_/g, ' ');
    } catch {
      continue;
    }
    if (seen.has(title)) continue;
    seen.add(title);
    works.push(title);
    if (works.length >= 400) break;
  }

  return cacheSet(cacheKey, works);
}

/** Composer-token plus at least one other query word (or number). */
function matchesRemainder(title, query) {
  const words = deaccent(query)
    .split(/\s+/)
    .filter((word) => word.length > 2 && !['the', 'for', 'and', 'no'].includes(word))
    .slice(1);
  const numbers = query.match(/\d+/g) || [];
  const haystack = deaccent(title);

  if (!words.length && !numbers.length) return true;
  if (words.some((word) => haystack.includes(word))) return true;
  return numbers.some((number) => new RegExp(`(^|\\D)${number}(\\D|$)`).test(haystack));
}

async function searchImslp(query, limit) {
  const cacheKey = `search:${query}:${limit}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const merged = new Map();
  let usedVariant = query;
  let reportedTotal = null;

  for (const [position, variant] of queryVariants(query).entries()) {
    const url = new URL(`${IMSLP}/api.php`);
    url.search = new URLSearchParams({
      action: 'query',
      list: 'search',
      srsearch: variant,
      srlimit: String(Math.min(30, limit + 8)),
      srnamespace: '0',
      srprop: 'snippet',
      format: 'json',
      origin: '*',
    }).toString();

    const res = await imslpFetch(url, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`IMSLP search failed (${res.status})`);
    const data = await res.json();
    const hits = data?.query?.search || [];

    if (position === 0) {
      usedVariant = variant;
      reportedTotal = data?.query?.searchinfo?.totalhits ?? null;
    }

    for (const hit of hits) {
      const snippet = stripTags(hit.snippet || '');
      // Skip bare redirect stubs; the canonical work page ranks on its own.
      if (/^#redirect/i.test(snippet)) continue;
      if (!merged.has(hit.title)) {
        merged.set(hit.title, {
          title: hit.title,
          snippet: snippet.slice(0, 260),
          score: scoreTitle(hit.title, query),
        });
      }
    }

    if (merged.size >= 8) break;
  }

  const bestScore = Math.max(0, ...[...merged.values()].map((entry) => entry.score));
  let usedCatalogue = false;

  // Weak direct hits (or a misspelled composer) — ask the composer catalogue.
  if (merged.size < 6 || bestScore < 6) {
    const catalog = await composerCatalogue(query.split(/\s+/)[0]).catch(() => []);
    if (catalog.length) {
      usedCatalogue = true;
      for (const title of catalog) {
        if (merged.has(title) || !matchesRemainder(title, query)) continue;
        merged.set(title, {
          title,
          snippet: 'From this composer’s catalogue on IMSLP',
          score: scoreTitle(title, query),
        });
      }
    }
  }

  const results = [...merged.values()]
    .sort((a, b) => b.score - a.score || a.title.length - b.title.length)
    .slice(0, limit)
    .map(({ title, snippet }) => ({ title, snippet }));

  const multiVariant = queryVariants(query).length > 1 || usedCatalogue;

  return cacheSet(cacheKey, {
    query,
    searchedAs: usedVariant,
    total: multiVariant ? results.length : reportedTotal ?? results.length,
    results,
  });
}

/**
 * Parse a work page's file blocks. IMSLP renders one <div id="IMSLP<index>">
 * per file; each PDF block exposes the index, filename, size and page count.
 */
function parseWorkPage(html) {
  const editions = [];
  const seen = new Set();
  const chunks = html.split(/<div id="IMSLP(\d+)"/);

  for (let i = 1; i < chunks.length; i += 2) {
    const index = chunks[i];
    const body = (chunks[i + 1] || '').slice(0, 9000);
    if (!/\.pdf/i.test(body) || seen.has(index)) continue;

    const fileNameMatch = body.match(/File:([^"'#<>]+?\.pdf)/i);
    const labelMatch = body.match(/we_file_dlarrow[^>]*>[\s\S]{0,120}?<\/span>([^<]+)</i);
    const text = stripTags(body);
    const sizeMatch = text.match(/([\d.]+)\s*MB,\s*(\d+)\s*pp/i);
    const bareSize = sizeMatch ? Number(sizeMatch[1]) : null;
    const pages = sizeMatch ? Number(sizeMatch[2]) : null;

    seen.add(index);
    editions.push({
      index,
      label: decodeEntities((labelMatch?.[1] || 'Score').trim()),
      fileName: fileNameMatch ? decodeEntities(fileNameMatch[1]) : `IMSLP ${index}.pdf`,
      sizeMB: bareSize,
      pages,
    });
  }

  return editions;
}

async function workInfo(title) {
  const cacheKey = `work:${title}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const pageUrl = `${IMSLP}/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
  const res = await imslpFetch(pageUrl, { headers: { accept: 'text/html' } });
  if (!res.ok) throw new Error(`IMSLP work page failed (${res.status})`);

  const html = await res.text();
  const editions = parseWorkPage(html);

  const author = title.match(/\(([^()]+)\)\s*$/)?.[1] || '';
  const parts = author.split(',').map((part) => part.trim()).filter(Boolean);
  const composer = parts.length >= 2 ? `${parts.slice(1).join(' ')} ${parts[0]}` : author;
  const work = title.replace(/\s*\([^()]+\)\s*$/, '').trim();

  return cacheSet(cacheKey, {
    title,
    work,
    composer,
    pageUrl,
    editions,
  });
}

/**
 * Stream a score PDF through the proxy.
 *
 * IMSLP protects /Special:ImagefromIndex behind a browser verification page,
 * so a server-side fetch often produces HTML. We detect that and answer with a
 * structured 502 the UI can explain, rather than a broken PDF.
 */
async function proxyScore({ id, url }) {
  const target = url || `${IMSLP}/wiki/Special:ImagefromIndex/${encodeURIComponent(id)}`;

  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return json({ code: 'invalid', error: 'That is not a valid URL.' }, 400);
  }

  const host = parsed.hostname.toLowerCase();
  const allowed = host === 'imslp.org' || host.endsWith('.imslp.org') || host.endsWith('.imslp.eu') || host.endsWith('.imslp.hk');
  if (parsed.protocol !== 'https:' || !allowed) {
    return json({ code: 'invalid', error: 'Only https PDF links on IMSLP domains are proxied.' }, 400);
  }

  const res = await imslpFetch(parsed, { headers: { accept: 'application/pdf,text/html;q=0.8' } });
  const contentType = res.headers.get('content-type') || '';

  if (!res.ok || !contentType.includes('pdf')) {
    return json(
      {
        code: 'blocked',
        error: 'IMSLP served its browser verification page instead of the PDF.',
        imslpUrl: target,
      },
      502,
    );
  }

  const headers = new Headers({
    'content-type': 'application/pdf',
    'cache-control': 'private, max-age=600',
    'access-control-allow-origin': '*',
  });
  const length = res.headers.get('content-length');
  if (length) headers.set('content-length', length);

  return new Response(res.body, { status: 200, headers });
}

/* ------------------------------ Static files ------------------------------ */

async function serveStatic(pathname) {
  const relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  const filePath = path.resolve(ROOT, `.${relative}`);

  // Never serve outside the project directory.
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    return new Response('Forbidden', { status: 403 });
  }

  try {
    const stat = await fs.stat(filePath);
    if (stat.isDirectory()) return serveStatic(path.posix.join(relative, 'index.html'));

    const data = await fs.readFile(filePath);
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    return new Response(data, {
      headers: {
        'content-type': type,
        // Local development app: never cache code, so edits show up on reload.
        'cache-control': type === 'application/pdf' ? 'private, max-age=600' : 'no-store',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

/* -------------------------------- Server -------------------------------- */

const server = Bun.serve({
  port: PORT,
  hostname: '127.0.0.1',
  idleTimeout: 120,

  async fetch(request) {
    const url = new URL(request.url);

    try {
      if (url.pathname === '/api/search') {
        const query = (url.searchParams.get('q') || '').trim();
        const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 20));
        if (query.length < 2) {
          return json({ code: 'invalid', error: 'Type at least two characters.' }, 400);
        }
        return json(await searchImslp(query, limit));
      }

      if (url.pathname === '/api/work') {
        const title = (url.searchParams.get('title') || '').trim();
        if (!title) return json({ code: 'invalid', error: 'A work title is required.' }, 400);
        return json(await workInfo(title));
      }

      if (url.pathname === '/api/score') {
        const id = (url.searchParams.get('id') || '').trim();
        const direct = (url.searchParams.get('url') || '').trim();
        if (!id && !direct) return json({ code: 'invalid', error: 'Missing score id.' }, 400);
        if (id && !/^\d+$/.test(id)) return json({ code: 'invalid', error: 'Bad score id.' }, 400);
        return await proxyScore({ id, url: direct });
      }

      if (url.pathname.startsWith('/api/')) {
        return json({ code: 'not_found', error: 'Unknown endpoint.' }, 404);
      }

      return await serveStatic(url.pathname);
    } catch (error) {
      console.error('[ScoreFlow]', error);
      return json(
        { code: 'upstream', error: error?.message || 'Unexpected server error.' },
        500,
      );
    }
  },
});

console.log(`ScoreFlow running at http://127.0.0.1:${server.port}`);
