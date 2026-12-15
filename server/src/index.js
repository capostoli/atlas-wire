import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config } from './config.js';
import { bus, log, warn } from './util.js';
import { ensureDataFiles, loadCountries, getCountriesGeoJSON, getContinentsGeoJSON, countries, continents } from './geo/countries.js';
import { store } from './store.js';
import { loadTitleCache } from './titles.js';
import { getAdmin1GeoJSON } from './boundaries.js';
import { getGlobal, getContinent, getCountry, getAdmin1, getArticleDetail } from './regions.js';
import { startFeed } from './feed.js';
import { startExtras, extras } from './extras.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');

function statusPayload() {
  return {
    ready: store.articles.size > 0,
    articles: store.articles.size,
    countries: store.byCountry.size,
    lastFileTs: store.lastFileTs,
    filesLoaded: store.filesLoaded,
    windowHours: config.windowHours,
    backfill: store.backfill,
    generation: store.generation,
    sources: { gdelt: store.filesLoaded > 0, usgs: !!extras.quakes, eonet: !!extras.events },
    serverTime: Date.now(),
  };
}

const clampN = (q) => {
  const n = parseInt(q, 10);
  if (!Number.isFinite(n)) return config.defaultTopN;
  return Math.max(1, Math.min(config.maxTopN, n));
};

const wrap = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (e) { next(e); }
};

app.get('/api/status', (req, res) => res.json(statusPayload()));

app.get('/api/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  const send = (ev, data) => res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
  send('status', statusPayload());
  const onFeed = () => send('status', statusPayload());
  const onTitle = (t) => send('title', t);
  const onQuakes = () => send('quakes', { ts: extras.quakesTs });
  const onEvents = () => send('events', { ts: extras.eventsTs });
  bus.on('feed', onFeed);
  bus.on('title', onTitle);
  bus.on('quakes', onQuakes);
  bus.on('events', onEvents);
  const hb = setInterval(() => res.write(': hb\n\n'), 25000);
  req.on('close', () => {
    clearInterval(hb);
    bus.off('feed', onFeed);
    bus.off('title', onTitle);
    bus.off('quakes', onQuakes);
    bus.off('events', onEvents);
  });
});

app.get('/api/regions/global', wrap(async (req, res) => {
  res.json(await getGlobal(clampN(req.query.n)));
}));

app.get('/api/regions/continent/:name', wrap(async (req, res) => {
  const data = await getContinent(req.params.name, clampN(req.query.n));
  if (!data) return res.status(404).json({ error: 'unknown continent' });
  res.json(data);
}));

app.get('/api/regions/country/:iso3', wrap(async (req, res) => {
  const data = await getCountry(req.params.iso3.toUpperCase(), clampN(req.query.n));
  if (!data) return res.status(404).json({ error: 'unknown country' });
  res.json(data);
}));

app.get('/api/regions/admin1/:iso3/:shapeId', wrap(async (req, res) => {
  const data = await getAdmin1(req.params.iso3.toUpperCase(), req.params.shapeId, clampN(req.query.n));
  if (!data) return res.status(404).json({ error: 'unknown region' });
  res.json(data);
}));

let countriesStr = null;
let continentsStr = null;
app.get('/api/boundaries/countries', (req, res) => {
  if (!countriesStr) countriesStr = JSON.stringify(getCountriesGeoJSON());
  res.type('application/json').send(countriesStr);
});
app.get('/api/boundaries/continents', (req, res) => {
  if (!continentsStr) continentsStr = JSON.stringify(getContinentsGeoJSON());
  res.type('application/json').send(continentsStr);
});
app.get('/api/boundaries/admin1/:iso3', wrap(async (req, res) => {
  const gj = await getAdmin1GeoJSON(req.params.iso3.toUpperCase());
  if (!gj) return res.status(404).json({ error: 'ADM1 boundaries unavailable' });
  res.json(gj);
}));

app.get('/api/quakes', (req, res) => res.json(extras.quakes || { type: 'FeatureCollection', features: [] }));
app.get('/api/events', (req, res) => res.json(extras.events || []));

app.get('/api/article', (req, res) => {
  const data = getArticleDetail(String(req.query.url || ''));
  if (!data) return res.status(404).json({ error: 'article not in current window' });
  res.json(data);
});

// production: serve the built client
const dist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  warn(`API error on ${req.path}:`, err.message);
  res.status(500).json({ error: err.message });
});

async function main() {
  await ensureDataFiles();
  loadCountries();
  loadTitleCache();
  app.listen(config.port, config.host, () => {
    log(`Atlas Wire server on http://${config.host}:${config.port}`);
  });
  startFeed();
  startExtras();
}

main().catch((e) => {
  warn('fatal startup error:', e);
  process.exit(1);
});
