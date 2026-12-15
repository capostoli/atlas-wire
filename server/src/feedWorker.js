import { parentPort } from 'node:worker_threads';
import { unzipSync } from 'fflate';
import { parseGkg } from './gdelt/gkg.js';

/**
 * Download + unzip + GKG parse run off the main thread so API requests and SSE
 * stay responsive while multi-megabyte feeds are processed during backfill.
 */
parentPort.on('message', async ({ id, url }) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'AtlasWire/0.3 (+https://github.com/capostoli/atlas-wire)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    const files = unzipSync(buf);
    const name = Object.keys(files).find((n) => /\.csv$/i.test(n)) || Object.keys(files)[0];
    if (!name) throw new Error('empty zip');
    const text = new TextDecoder('utf-8').decode(files[name]);
    const articles = parseGkg(text);
    parentPort.postMessage({ id, ok: true, articles });
  } catch (e) {
    const error = e?.name === 'AbortError' ? 'timeout' : String(e?.message || e);
    parentPort.postMessage({ id, ok: false, error });
  } finally {
    clearTimeout(timer);
  }
});
