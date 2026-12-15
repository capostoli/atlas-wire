import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { bus, fetchWithTimeout, decodeEntities, warn } from './util.js';

/**
 * Headline resolution. GKG records carry URLs but no titles, so:
 *  1. immediate fallback: humanized URL slug (most news URLs contain the headline)
 *  2. background: fetch the article page and read og:title / <title>
 * Results are cached in memory + on disk and pushed to clients over SSE.
 */

const cache = new Map(); // url -> { title, state: 'resolved'|'failed', ts }
const queue = [];
const queued = new Set();
const inflight = new Set();
const CONCURRENCY = 3;
const CACHE_FILE = path.join(config.dataDir, 'title-cache.json');
const MAX_CACHE = 60000;
let dirty = false;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function loadTitleCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const obj = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      for (const [url, v] of Object.entries(obj)) cache.set(url, v);
    }
  } catch (e) {
    warn('title cache load failed:', e.message);
  }
  setInterval(() => {
    if (!dirty) return;
    dirty = false;
    try {
      if (cache.size > MAX_CACHE) {
        const entries = [...cache.entries()].sort((a, b) => a[1].ts - b[1].ts);
        for (let i = 0; i < entries.length - MAX_CACHE; i++) cache.delete(entries[i][0]);
      }
      fs.writeFileSync(CACHE_FILE, JSON.stringify(Object.fromEntries(cache)));
    } catch (e) {
      warn('title cache save failed:', e.message);
    }
  }, 60000).unref();
}

/** Humanize the URL slug as an immediate headline fallback. */
export function slugTitle(url) {
  try {
    const u = new URL(url);
    const segs = u.pathname.split('/').filter(Boolean);
    for (let i = segs.length - 1; i >= Math.max(0, segs.length - 2); i--) {
      let seg = segs[i].replace(/\.(html?|php|aspx?|jsp|ece|cms|amp|story)$/i, '');
      seg = seg.replace(/^\d{4,}[-_]/, ''); // numeric article-id prefix
      seg = seg.replace(/^(article|story)[_-]/i, '');
      if (/^[0-9a-f]{8,}([-_][0-9a-f]+)*$/i.test(seg)) continue; // opaque hash
      if (/^\d+$/.test(seg)) continue; // numeric id
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(seg)) continue; // uuid
      seg = decodeURIComponent(seg).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (seg.length >= 15 && seg.split(' ').length >= 3) {
        return seg.charAt(0).toUpperCase() + seg.slice(1);
      }
    }
  } catch { /* ignore */ }
  return null;
}

export function bestTitle(url) {
  const c = cache.get(url);
  if (c && c.title) return c.title;
  return slugTitle(url);
}

export function titleState(url) {
  const c = cache.get(url);
  if (c && c.state === 'resolved') return 'resolved';
  if (slugTitle(url)) return 'slug';
  return 'pending';
}

export function ensureTitles(urls) {
  for (const url of urls) {
    const c = cache.get(url);
    if (c && (c.state === 'resolved' || (c.state === 'failed' && Date.now() - c.ts < 3600e3))) continue;
    if (!queued.has(url) && !inflight.has(url)) {
      queued.add(url);
      queue.push(url);
    }
  }
  pump();
}

function pump() {
  while (inflight.size < CONCURRENCY && queue.length) {
    const url = queue.shift();
    queued.delete(url);
    inflight.add(url);
    resolve(url).finally(() => {
      inflight.delete(url);
      pump();
    });
  }
}

function extractTitle(html) {
  const og =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i) ||
    html.match(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:title["']/i);
  if (og) return og[1];
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return t ? t[1] : null;
}

function isGeneric(title, url) {
  if (!title || title.length < 10) return true;
  const lower = title.toLowerCase();
  if (/^(home\s*page|homepage|news|breaking news|untitled|404|403|access denied|are you a robot|just a moment|page not found|error)/.test(lower)) return true;
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (lower === host || lower === host.split('.')[0]) return true;
  } catch { /* ignore */ }
  return false;
}

async function resolve(url) {
  try {
    const res = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
    }, 9000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('html') && !ct.includes('xml') && ct !== '') throw new Error(`content-type ${ct}`);
    // read at most 300 KB
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    while (size < 300000) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      const joined = Buffer.concat(chunks).toString('utf8');
      if (/<\/title>/i.test(joined) || /og:title/i.test(joined)) break;
    }
    reader.cancel().catch(() => {});
    const html = Buffer.concat(chunks).toString('utf8');
    let title = extractTitle(html);
    if (!title) throw new Error('no title tag');
    title = decodeEntities(title).replace(/\s+/g, ' ').trim().slice(0, 220);
    if (isGeneric(title, url)) throw new Error('generic title');
    cache.set(url, { title, state: 'resolved', ts: Date.now() });
    dirty = true;
    bus.emit('title', { url, title });
  } catch {
    cache.set(url, { title: null, state: 'failed', ts: Date.now() });
    dirty = true;
  }
}
