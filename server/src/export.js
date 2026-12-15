/**
 * Static snapshot exporter — powers the GitHub Pages deployment.
 *
 * GitHub Pages can only serve files, so a scheduled workflow runs this script:
 * it ingests the full GDELT rolling window, resolves headlines, ranks every
 * country / province exactly like the live server, and writes the API
 * responses as JSON files the static client reads (VITE_STATIC=1).
 *
 *   node server/src/export.js [outDir]      (default: client/dist/data)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { log, warn, sleep } from './util.js';
import { ensureDataFiles, loadCountries, getCountriesGeoJSON } from './geo/countries.js';
import { store } from './store.js';
import { loadTitleCache, saveTitleCache, titleBacklog } from './titles.js';
import { getAdmin1Boundary } from './boundaries.js';
import { getWorld, getCountry, getAdmin1, getCountriesIndex, clearRegionCache } from './regions.js';
import { startFeed, stopFeed } from './feed.js';
import { pollQuakes, pollEvents, extras } from './extras.js';
import { getOutletModel } from './outlets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(process.argv[2] || path.join(__dirname, '../../client/dist/data'));
const TITLE_BUDGET_MS = Number(process.env.EXPORT_TITLE_BUDGET_MS || 240000);
const N = config.defaultTopN;

/** Shared with the client (api.ts): ids become safe file names. */
const fileId = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, '_');

let files = 0;
let bytes = 0;
function write(rel, data) {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(data);
  fs.writeFileSync(file, text);
  files++;
  bytes += text.length;
}

async function pool(items, size, fn) {
  let i = 0;
  const run = async () => { while (i < items.length) { const item = items[i++]; await fn(item); } };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
}

/** Rank everything once (queues headline fetches for every top list). */
async function rankAll() {
  const world = await getWorld(N);
  const active = world.regions.map((r) => r.id);
  const countries = new Map();
  await pool(active, 6, async (iso3) => {
    try { countries.set(iso3, await getCountry(iso3, N)); }
    catch (e) { warn(`export: country ${iso3} failed: ${e.message}`); }
  });
  return { world, countries };
}

async function waitForTitles() {
  const t0 = Date.now();
  let last = -1;
  while (titleBacklog() > 0 && Date.now() - t0 < TITLE_BUDGET_MS) {
    const n = titleBacklog();
    if (n !== last && n % 50 === 0) log(`export: ${n} headlines still resolving`);
    last = n;
    await sleep(1000);
  }
  log(`export: headline pass done in ${Math.round((Date.now() - t0) / 1000)}s (${titleBacklog()} left)`);
}

async function main() {
  const t0 = Date.now();
  await ensureDataFiles();
  loadCountries();
  loadTitleCache();

  log('export: ingesting GDELT window…');
  await Promise.all([
    startFeed({ watch: false, retry: false, slotDelayMs: 150 }),
    pollQuakes().catch(() => {}),
    pollEvents().catch(() => {}),
  ]);
  log(`export: ${store.articles.size} articles in window`);
  if (!store.articles.size) throw new Error('no articles ingested — refusing to publish an empty snapshot');

  // Pass 1 queues headline fetches for every story we will publish; pass 2 uses them.
  await rankAll();
  await waitForTitles();
  saveTitleCache();
  clearRegionCache();
  const { world, countries } = await rankAll();

  fs.rmSync(OUT, { recursive: true, force: true });
  write('regions/world.json', world);
  write('countries.json', getCountriesIndex());
  write('boundaries/countries.json', getCountriesGeoJSON());
  write('quakes.json', extras.quakes || { type: 'FeatureCollection', features: [] });
  write('events.json', extras.events || []);

  let provinces = 0;
  await pool([...countries.entries()], 4, async ([iso3, data]) => {
    if (!data) return;
    write(`regions/country/${iso3}.json`, data);
    if (!data.admin1Available) return;
    const boundary = await getAdmin1Boundary(iso3);
    if (boundary) write(`boundaries/admin1/${iso3}.json`, boundary);
    for (const child of data.children) {
      const r = await getAdmin1(iso3, child.id, N);
      if (r) { write(`regions/admin1/${iso3}/${fileId(child.id)}.json`, r); provinces++; }
    }
  });

  const outlets = getOutletModel();
  const exportedAt = Date.now();
  write('status.json', {
    ready: true,
    snapshot: true,
    exportedAt,
    articles: store.articles.size,
    countries: store.byCountry.size,
    lastFileTs: store.lastFileTs,
    lastTranslatedFileTs: store.lastTranslatedFileTs,
    filesLoaded: store.filesLoaded,
    translationFilesLoaded: store.translationFilesLoaded,
    windowHours: config.windowHours,
    backfill: { done: 0, total: 0, active: false },
    // Changes every export, so open tabs refresh when a new snapshot lands.
    generation: exportedAt,
    outlets: { networks: outlets.networks.size, syndicatedDomains: outlets.networkOf.size, homes: outlets.homes.size },
    sources: { gdelt: true, usgs: !!extras.quakes, eonet: !!extras.events },
    serverTime: exportedAt,
  });

  log(`export: ${files} files, ${(bytes / 1e6).toFixed(1)} MB, ${countries.size} countries, ${provinces} provinces → ${OUT} in ${Math.round((Date.now() - t0) / 1000)}s`);
}

// The feed worker and timers are unref'd for the long-running server; hold the
// event loop open so this one-shot process waits for them.
const keepAlive = setInterval(() => {}, 1 << 30);

main()
  .finally(() => clearInterval(keepAlive))
  .then(async () => { await stopFeed(); process.exit(0); })
  .catch(async (e) => {
    warn('export failed:', e?.stack || e);
    await stopFeed().catch(() => {});
    process.exit(1);
  });
