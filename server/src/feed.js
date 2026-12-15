import { unzipSync } from 'fflate';
import { config } from './config.js';
import { fetchText, fetchBuffer, bus, log, warn, sleep } from './util.js';
import { parseGkg } from './gdelt/gkg.js';
import { ingest, store } from './store.js';

/**
 * GDELT GKG 2.0 ingestion.
 *  - newest 15-minute file loads first (app usable within seconds)
 *  - older slots backfill in the background up to the rolling window
 *  - lastupdate.txt is polled every 60s; new files download as they appear
 */

async function loadFile(ts) {
  const buf = await fetchBuffer(config.gdelt.fileUrl(ts), {}, 120000);
  const files = unzipSync(new Uint8Array(buf));
  const name = Object.keys(files)[0];
  if (!name) throw new Error('empty zip');
  const text = new TextDecoder('utf-8').decode(files[name]);
  const articles = parseGkg(text);
  ingest(articles, ts);
}

function tsMinus(ts, minutes) {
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

export async function startFeed() {
  let ts;
  try {
    ts = await latestTs();
    // GDELT sometimes lists slots that are not published yet (404).
    // Walk back through earlier 15-minute slots until one loads.
    let loaded = false;
    for (let i = 0; i < 16 && !loaded; i++) {
      try {
        await loadFile(ts);
        loaded = true;
      } catch (e) {
        if (!String(e.message).includes('404')) throw e;
        ts = tsMinus(ts, 15);
      }
    }
    if (!loaded) throw new Error('no recent GKG file available');
  } catch (e) {
    warn(`initial GDELT load failed: ${e.message} — retrying in 30s`);
    setTimeout(startFeed, 30000);
    return;
  }

  // backfill older slots in the background
  const slots = Math.max(0, Math.floor(config.windowHours * 4) - 1);
  store.backfill = { done: 0, total: slots, active: slots > 0 };
  bus.emit('status');
  (async () => {
    for (let i = 1; i <= slots; i++) {
      const t = tsMinus(ts, i * 15);
      try {
        await loadFile(t);
      } catch (e) {
        // missing/unpublished slots are normal; skip quietly
      }
      store.backfill.done = i;
      bus.emit('status');
      await sleep(1200);
    }
    store.backfill.active = false;
    bus.emit('status');
    log('backfill complete');
  })();

  // watch for new files (and fill recently-missed slots)
  setInterval(async () => {
    try {
      let t = await latestTs();
      for (let i = 0; i < 8; i++) {
        if (store.loadedSlots.has(t)) break; // reached already-loaded territory
        try {
          await loadFile(t);
          bus.emit('status');
        } catch (e) {
          if (!String(e.message).includes('404')) throw e;
        }
        t = tsMinus(t, 15);
      }
    } catch (e) {
      warn(`feed poll failed: ${e.message}`);
    }
  }, 60000).unref();
}
