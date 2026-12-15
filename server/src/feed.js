import { Worker } from 'node:worker_threads';
import { config } from './config.js';
import { fetchText, bus, log, warn, sleep } from './util.js';
import { ingest, store } from './store.js';

/**
 * GDELT GKG 2.0 ingestion — English + translingual feeds.
 *  - newest English 15-minute slot loads first (app usable within seconds)
 *  - newest available translingual slot loads next (adds local-language outlets)
 *  - older slots backfill in parallel in the background up to the rolling window
 *  - lastupdate.txt is polled every 60s; new files load as they appear
 *
 * Download/unzip/parse run in a worker thread; only the fast index merge runs
 * on the main thread, keeping the HTTP API responsive during backfill.
 */

let worker = null;
let seq = 0;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./feedWorker.js', import.meta.url));
  worker.on('message', (msg) => {
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.articles);
    else p.reject(new Error(msg.error));
  });
  const failAll = (err) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    worker = null;
  };
  worker.on('error', (e) => failAll(new Error(`feed worker: ${e.message}`)));
  worker.on('exit', (code) => { if (code !== 0 && worker) failAll(new Error(`feed worker exited (${code})`)); });
  worker.unref();
  return worker;
}

function parseRemote(url) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, url });
  });
}

async function loadFile(ts, kind = 'eng') {
  const articles = await parseRemote(config.gdelt.fileUrl(ts, kind));
  ingest(articles, ts, kind);
  return articles.length;
}

const inflightSlots = new Set();

/** Load a slot at most once even if backfill and the live poller race. */
async function loadSlot(ts, kind) {
  const key = `${ts}:${kind}`;
  if (store.loadedSlots.has(key) || inflightSlots.has(key)) return false;
  inflightSlots.add(key);
  try {
    await loadFile(ts, kind);
    return true;
  } finally {
    inflightSlots.delete(key);
  }
}

export function tsMinus(ts, minutes) {
  const y = +ts.slice(0, 4), mo = +ts.slice(4, 6) - 1, d = +ts.slice(6, 8);
  const h = +ts.slice(8, 10), mi = +ts.slice(10, 12), s = +ts.slice(12, 14);
  const t = new Date(Date.UTC(y, mo, d, h, mi, s) - minutes * 60000);
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}`;
}

async function latestTs() {
  const txt = await fetchText(config.gdelt.lastUpdate, {}, 20000);
  const line = txt.trim().split('\n').find((l) => l.includes('.gkg.csv.zip'));
  if (!line) throw new Error('no gkg line in lastupdate.txt');
  const url = line.trim().split(/\s+/)[2];
  const m = url.match(/(\d{14})\.gkg\.csv\.zip/);
  if (!m) throw new Error('cannot parse gkg timestamp');
  return m[1];
}

const is404 = (e) => /404/.test(String(e?.message || e));

/**
 * Start ingestion. Resolves once the rolling-window backfill has finished.
 * Options (used by the static exporter): watch=false skips the live poller,
 * retry=false throws instead of retrying the initial load, slotDelayMs paces backfill.
 */
export async function startFeed({ watch = true, retry = true, slotDelayMs = 900 } = {}) {
  const totalSlots = Math.max(1, Math.floor(config.windowHours * 4));
  let tsEng;
  try {
    tsEng = await latestTs();
    let loaded = false;
    for (let i = 0; i < 16 && !loaded; i++) {
      try {
        await loadSlot(tsEng, 'eng');
        loaded = true;
      } catch (e) {
        if (!is404(e)) throw e;
        tsEng = tsMinus(tsEng, 15);
      }
    }
    if (!loaded) throw new Error('no recent GKG file available');
  } catch (e) {
    if (!retry) throw e;
    warn(`initial GDELT load failed: ${e.message} — retrying in 30s`);
    setTimeout(() => startFeed({ watch, retry, slotDelayMs }), 30000);
    return;
  }

  // Find the newest translingual slot (GDELT publishes it with a delay).
  let transOffset = -1;
  if (config.includeTranslated) {
    for (let i = 0; i < 12; i++) {
      const t = tsMinus(tsEng, i * 15);
      try {
        if (await loadSlot(t, 'trans')) { transOffset = i; break; }
      } catch (e) {
        if (!is404(e)) warn(`translingual slot ${t} failed: ${e.message}`);
      }
    }
  }

  // Backfill older slots in parallel: English + translingual.
  const engSlots = totalSlots - 1;
  const transSlots = transOffset >= 0 ? Math.max(0, totalSlots - 1 - transOffset) : 0;
  store.backfill = { done: 0, total: engSlots + transSlots, active: engSlots + transSlots > 0 };
  bus.emit('status');

  const advance = () => {
    store.backfill.done++;
    bus.emit('status');
  };

  const backfillEnglish = (async () => {
    for (let i = 1; i <= engSlots; i++) {
      try { await loadSlot(tsMinus(tsEng, i * 15), 'eng'); }
      catch (e) { if (!is404(e)) warn(`backfill eng ${i}: ${e.message}`); }
      advance();
      await sleep(slotDelayMs);
    }
  })();

  const backfillTranslated = (async () => {
    for (let i = transOffset + 1; transOffset >= 0 && i <= transSlots + transOffset; i++) {
      try { await loadSlot(tsMinus(tsEng, i * 15), 'trans'); }
      catch (e) { if (!is404(e)) warn(`backfill trans ${i}: ${e.message}`); }
      advance();
      await sleep(slotDelayMs);
    }
  })();

  const backfillDone = Promise.all([backfillEnglish, backfillTranslated]).then(() => {
    store.backfill.active = false;
    bus.emit('status');
    log('backfill complete');
  });
  if (!watch) return backfillDone;

  // Watch for new files (and fill recently-missed slots).
  let polling = false;
  setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const latest = await latestTs();
      let t = latest;
      for (let i = 0; i < 16; i++) {
        if (store.loadedSlots.has(`${t}:eng`)) break;
        try { await loadSlot(t, 'eng'); }
        catch (e) { if (!is404(e)) warn(`feed poll eng: ${e.message}`); }
        t = tsMinus(t, 15);
      }
      if (config.includeTranslated) {
        for (let i = 0; i < 8; i++) {
          const tt = tsMinus(latest, i * 15);
          if (store.loadedSlots.has(`${tt}:trans`)) break;
          try { await loadSlot(tt, 'trans'); }
          catch (e) { if (!is404(e)) warn(`feed poll trans: ${e.message}`); }
        }
      }
    } catch (e) {
      warn(`feed poll failed: ${e.message}`);
    } finally {
      polling = false;
    }
  }, 60000).unref();
  return backfillDone;
}

/** Stop the parse worker so a one-shot process (the static exporter) can exit. */
export async function stopFeed() {
  if (worker) await worker.terminate();
  worker = null;
}
