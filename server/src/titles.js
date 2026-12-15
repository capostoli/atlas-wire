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
      fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
      fs.writeFileSync(CACHE_FILE, JSON.stringify(Object.fromEntries(cache)));
    } catch (e) {
      warn('title cache save failed:', e.message);
    }
  }, 60000).unref();
}

const SLUG_SUFFIX = /\.(html?|php|aspx?|jsp|ece|cms|amp|story|shtml)$/i;
const OPAQUE_HEX = /^[0-9a-f]{8,}([-_][0-9a-f]+)*$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

// Fallback headline polish: keep sentence case, but restore acronyms and the
// proper nouns readers expect to see capitalized when a site blocks og:title.
const ACRONYMS = new Set((
  'ai bp bbc ceo cia cnn covid eu fbi g20 g7 gdp gbp usd eur inr aud cad jpy cny rub hiv imf irs isis nato ' +
  'nba nfl nhs opec pga phd uae uk unesco unicef usa ussr wbc wto'
).split(' '));

const PROPER = new Set((
  'donald elon melania ivanka jared kamala bernie hillary obama biden ' +
  'trump putin biden harris walz vance musk zelensky zelenskyy macron starmer burnham johnson farage modi xi jinping ' +
  'netanyahu erdogan merz scholz meloni orban lukashenko khamenei rubio hegseth powell mamdani newsom hochul obama ' +
  'clinton sanders hawley carney poilievre trudeau milei lula bolsonaro sheinbaum ramaphosa tinubu khan shehbaz ' +
  'sharif gandhi rahul kaur pretti kirk jesus christ bible quran ' +
  'america american americans britain british england english scotland scottish wales welsh ireland irish france french ' +
  'germany german italy italian spain spanish portugal portuguese netherlands dutch belgium belgian switzerland swiss ' +
  'sweden swedish norway norwegian denmark danish finland finnish iceland poland polish ukraine ukrainian russia russian ' +
  'belarus belarusian china chinese taiwan taiwanese japan japanese korea korean india indian pakistan pakistani ' +
  'bangladesh bangladeshi nepal bhutan afghanistan afghan iran iranian iraq iraqi syria syrian israel israeli palestine ' +
  'palestinian gaza lebanon lebanese jordan jordanian egypt egyptian libya libyan tunisia algeria morocco sudan ethiopia ' +
  'somalia kenya nigeria nigerian ghana africa african canada canadian mexico mexican brazil brazilian argentina ' +
  'argentine chile chilean colombia colombian peru peruvian venezuela venezuelan cuba cuban haiti haitian australia ' +
  'australian zealand indonesia indonesian philippines filipino vietnam vietnamese thailand thai malaysia malaysian ' +
  'singapore singaporean myanmar burma burmese cambodia laos mongolia kazakhstan uzbekistan turkey turkish türkiye ' +
  'greece greek austria austrian hungary hungarian czech czechia romania romanian bulgaria bulgarian serbia serbian ' +
  'croatia croatian bosnia albania albanian europe european asia asian oceania antarctica arctic atlantic pacific ' +
  'mediterranean kremlin pentagon congress senate parliament downing westminster brussels washington moscow beijing ' +
  'kyiv kiev paris berlin london rome madrid tehran jerusalem tokyo seoul pyongyang delhi york california texas ' +
  'florida ohio michigan georgia arizona nevada pennsylvania virginia carolina alabama alaska hawaii louisiana ' +
  'missouri kansas kentucky tennessee oklahoma oregon colorado utah iowa indiana illinois wisconsin minnesota ' +
  'maryland massachusetts connecticut delaware vermont maine montana idaho wyoming dakota nebraska arkansas ' +
  'mississippi rhode jersey hampshire republican republicans democrat democrats labour tory tories conservative ' +
  'monday tuesday wednesday thursday friday saturday sunday january february april june july september october november december'
).split(' '));

// Multi-word proper nouns restored as phrases (so "new rules" isn't title-cased).
const PROPER_PHRASES = [
  ['united states of america', 'United States of America'], ['united states', 'United States'],
  ['united kingdom', 'United Kingdom'], ['united nations', 'United Nations'], ['european union', 'European Union'],
  ['south korea', 'South Korea'], ['north korea', 'North Korea'], ['south sudan', 'South Sudan'],
  ['south africa', 'South Africa'], ['south china sea', 'South China Sea'], ['new zealand', 'New Zealand'],
  ['new york', 'New York'], ['new jersey', 'New Jersey'], ['new mexico', 'New Mexico'],
  ['new hampshire', 'New Hampshire'], ['white house', 'White House'], ['supreme court', 'Supreme Court'],
  ['middle east', 'Middle East'], ['west bank', 'West Bank'], ['sri lanka', 'Sri Lanka'],
  ['tel aviv', 'Tel Aviv'], ['wall street', 'Wall Street'], ['saudi arabia', 'Saudi Arabia'],
  ['red sea', 'Red Sea'], ['black sea', 'Black Sea'], ['downing street', 'Downing Street'],
  ['new delhi', 'New Delhi'], ['los angeles', 'Los Angeles'], ['san francisco', 'San Francisco'],
  ['hong kong', 'Hong Kong'], ['buenos aires', 'Buenos Aires'], ['cape town', 'Cape Town'],
];

export function humanizeSlug(text) {
  const sentence = text.split(' ').map((word, i) => {
    if (!word) return word;
    const lower = word.toLowerCase();
    if (ACRONYMS.has(lower)) return lower.toUpperCase();
    const m = /^([a-z]+)(\d+)$/.exec(lower);
    if (m && ACRONYMS.has(m[1])) return `${m[1].toUpperCase()}${m[2]}`;
    const bare = lower.replace(/['’]s$/, '');
    if (PROPER.has(lower) || PROPER.has(bare)) {
      return word.charAt(0).toUpperCase() + word.slice(1);
    }
    if (i === 0) return word.charAt(0).toUpperCase() + word.slice(1);
    return word;
  }).join(' ');
  let out = sentence;
  for (const [from, to] of PROPER_PHRASES) {
    out = out.replace(new RegExp(`\\b${from}\\b`, 'gi'), to);
  }
  return out;
}

/** Humanize the URL slug as an immediate headline fallback. */
export function slugTitle(url) {
  try {
    const u = new URL(url);
    const segs = u.pathname.split('/').filter(Boolean);
    for (let i = segs.length - 1; i >= Math.max(0, segs.length - 2); i--) {
      let seg = segs[i].replace(SLUG_SUFFIX, '');
      if (OPAQUE_HEX.test(seg) || /^\d+$/.test(seg) || UUID.test(seg)) continue;
      // Strip common CMS id/date prefixes: "26821426.donald-trump...", "2026-12-15-story..."
      seg = seg.replace(/^\d{4}[-_]\d{1,2}[-_]\d{1,2}[-_](?=[A-Za-z])/, '');
      seg = seg.replace(/^\d{1,2}[-_]\d{1,2}[-_](?=[A-Za-z])/, '');
      seg = seg.replace(/^\d{4,}[._-](?=[A-Za-z])/, '');
      seg = seg.replace(/^(article|story|news)[_-](?=[A-Za-z])/i, '');
      if (!seg || /^\d+$/.test(seg) || OPAQUE_HEX.test(seg) || UUID.test(seg)) continue;
      let decoded;
      try { decoded = decodeURIComponent(seg); } catch { decoded = seg; }
      decoded = decoded.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
      // Drop CMS id tails such as "… zr 94640990" or "… 12345678".
      decoded = decoded.replace(/\s+(?:zr|art|rrt|ntrc|id)\s+\d{4,}$/i, '').replace(/\s+\d{6,}$/, '');
      // Drop hash / UUID fragments: "… koenigshaus 6f188482 2743 4047 8375 194bd6e2f0a1"
      decoded = decoded.replace(/(?:\s+(?=[0-9a-f]*\d)[0-9a-f]{4,})+$/i, '');
      decoded = decoded.split(' ').filter((w) => !(/^[0-9a-f]{10,}$/i.test(w) && /\d/.test(w))).join(' ');
      // CMS junk: leading date/time runs ("2026 12 15 14 0 0 …"), ",1130153" tails, base32 ids.
      decoded = decoded.replace(/\s+id\d{5,}$/i, '').replace(/^(?:\d{1,4}\s+){3,}/, '').replace(/,\d{4,}$/, '');
      decoded = decoded.split(' ').filter((w) => !(w.length >= 12 && /\d/.test(w) && /^[A-Z0-9]+$/.test(w))).join(' ').trim();
      if (!decoded) continue;
      const words = decoded.split(' ').filter(Boolean);
      const nonLatin = /[^\u0000-\u024f]/.test(decoded);
      if ((decoded.length >= 12 && words.length >= 3) || (nonLatin && decoded.length >= 8)) {
        return humanizeSlug(decoded);
      }
    }
  } catch { /* ignore */ }
  return null;
}

const SEPARATORS = /\s+(?:\||-|–|—|::|·|»)\s+/;
const GENERIC_SUFFIX = /^(?:news|latest news|breaking news|home|world|politics|business|opinion|sport|sports|video|live|updates?)$/i;

function brandKey(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

/**
 * Strip trailing site-name segments from og:title / <title> values:
 *   "Rescuers race to reach miners | NPR & Houston Public Media" → "Rescuers race to reach miners"
 *   "El PSOE intenta cargar la sentencia… | Hoy" → "El PSOE intenta cargar la sentencia…"
 * A segment is dropped only when it names the outlet (matches the domain), is a
 * generic section label, or follows a "|" — never when it would leave a stub.
 */
export function cleanTitle(title, url) {
  if (!title) return title;
  let out = String(title).replace(/\s+/g, ' ').trim();
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
  const labels = host.split('.').slice(0, -1).filter((l) => !/^(?:co|com|org|net|ac|gov|gob|edu)$/.test(l));
  const hostKey = brandKey(labels[labels.length - 1] || host);
  for (let guard = 0; guard < 3; guard++) {
    const m = /^(.*\S)\s+(\||-|–|—|::|·|»)\s+([^|–—»]{1,60})$/.exec(out);
    if (!m) break;
    const [, head, sep, tail] = m;
    if (head.length < 18) break;
    const tailKey = brandKey(tail);
    // Brand match: "Aldergrove Star" ↔ aldergrovestar.com, "Hoy" ↔ hoy.es, "NPR & Houston Public Media" ↔ houstonpublicmedia.org
    const namesOutlet = tailKey.length >= 3 && (
      hostKey.includes(tailKey)
      || (hostKey.length >= 3 && tailKey.startsWith(hostKey))
      || (hostKey.length >= 5 && tailKey.includes(hostKey))
      || tail.split(/\s*(?:&|and|\+)\s*/i).some((p) => brandKey(p).length >= 6 && hostKey.includes(brandKey(p))));
    const tailWords = tail.trim().split(/\s+/).length;
    const pipeSuffix = sep === '|' && tailWords <= 6;
    if (namesOutlet || GENERIC_SUFFIX.test(tail.trim()) || pipeSuffix) out = head.trim();
    else break;
  }
  return out;
}

/** Pending + in-flight headline fetches (the exporter waits for this to drain). */
export function titleBacklog() {
  return queue.length + inflight.size;
}

/** Persist the headline cache now (the server does this every minute). */
export function saveTitleCache() {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(Object.fromEntries(cache)));
    dirty = false;
  } catch (e) {
    warn('title cache save failed:', e.message);
  }
}

export function hasCachedTitle(url) {
  return !!cache.get(url)?.title;
}

export function bestTitle(url) {
  const c = cache.get(url);
  if (c && c.title) return cleanTitle(c.title, url);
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
    if (!url) continue;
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
  const concurrency = config.titleConcurrency;
  while (inflight.size < concurrency && queue.length) {
    const url = queue.shift();
    queued.delete(url);
    inflight.add(url);
    resolve(url).finally(() => {
      inflight.delete(url);
      pump();
    });
  }
}

function extractMetaTitle(html, keys) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const key of keys) {
    const attrRe = new RegExp(`(?:property|name)\\s*=\\s*["']${key}["']`, 'i');
    for (const tag of tags) {
      if (!attrRe.test(tag)) continue;
      // Quote-aware content match: an apostrophe inside a double-quoted value
      // (e.g. content="Jesus' family...") must not truncate the headline.
      const m = tag.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      if (m) {
        const value = m[1] ?? m[2];
        if (value) return value;
      }
    }
  }
  return null;
}

function extractTitle(html) {
  const meta = extractMetaTitle(html, ['og:title', 'twitter:title']);
  if (meta) return meta;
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
    // read at most 300 KB, stopping as soon as a title is available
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
    title = decodeEntities(title).replace(/\s+/g, ' ').trim().slice(0, 240);
    if (isGeneric(title, url)) throw new Error('generic title');
    cache.set(url, { title, state: 'resolved', ts: Date.now() });
    dirty = true;
    bus.emit('title', { url, title: cleanTitle(title, url) });
  } catch {
    cache.set(url, { title: null, state: 'failed', ts: Date.now() });
    dirty = true;
  }
}
