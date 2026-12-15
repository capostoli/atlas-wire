import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import { config } from './config.js';
import { bus, log, warn } from './util.js';
import { ensureDataFiles, loadCountries, getCountriesGeoJSON } from './geo/countries.js';
import { store } from './store.js';
import { loadTitleCache } from './titles.js';
import { getAdmin1Boundary } from './boundaries.js';
import { getWorld, getCountry, getAdmin1, getArticleDetail, getCountriesIndex } from './regions.js';
import { startFeed } from './feed.js';
import { startExtras, extras } from './extras.js';
import { getOutletModel } from './outlets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// gzip/brotli for JSON + boundaries, but never buffer the SSE stream.
app.use(compression({
  threshold: 1024,
  filter: (req, res) => req.path !== '/api/stream' && compression.filter(req, res),
}));

function outletStats() {
  const m = getOutletModel();
  return { networks: m.networks.size, syndicatedDomains: m.networkOf.size, homes: m.homes.size, buildMs: m.ms };
}

function statusPayload() {
  return {
    ready: store.articles.size > 0,
    articles: store.articles.size,
    countries: store.byCountry.size,
    lastFileTs: store.lastFileTs,
    lastTranslatedFileTs: store.lastTranslatedFileTs,
    filesLoaded: store.filesLoaded,
    translationFilesLoaded: store.translationFilesLoaded,
    windowHours: config.windowHours,
    backfill: store.backfill,
    generation: store.generation,
    outlets: outletStats(),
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

const iso3Param = (raw) => String(raw || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);

app.get('/api/health', (req, res) => res.json({
  ok: true, ready: store.articles.size > 0, uptime: Math.round(process.uptime()), version: '0.3.0',
}));

app.get('/api/status', (req, res) => res.json(statusPayload()));

app.get('/api/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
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

app.get('/api/countries', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json(getCountriesIndex());
});

const worldHandler = wrap(async (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json(await getWorld(clampN(req.query.n)));
});
app.get('/api/regions/world', worldHandler);
app.get('/api/regions/global', worldHandler); // v0.1 alias

app.get('/api/regions/country/:iso3', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-cache');
  const data = await getCountry(iso3Param(req.params.iso3), clampN(req.query.n));
  if (!data) return res.status(404).json({ error: 'unknown country' });
  res.json(data);
}));

app.get('/api/regions/admin1/:iso3/:shapeId', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-cache');
  const data = await getAdmin1(iso3Param(req.params.iso3), String(req.params.shapeId), clampN(req.query.n));
  if (!data) return res.status(404).json({ error: 'unknown region' });
  res.json(data);
}));

let countriesStr = null;
app.get('/api/boundaries/countries', (req, res) => {
  res.set('Cache-Control', 'public, max-age=86400');
  res.type('application/json').send(countriesStr || (countriesStr = JSON.stringify(getCountriesGeoJSON())));
});

const admin1StrCache = new Map();
app.get('/api/boundaries/admin1/:iso3', wrap(async (req, res) => {
  const iso3 = iso3Param(req.params.iso3);
  const gj = await getAdmin1Boundary(iso3);
  if (!gj) return res.status(404).json({ error: 'ADM1 boundaries unavailable' });
  let str = admin1StrCache.get(iso3);
  if (!str) {
    str = JSON.stringify(gj);
    admin1StrCache.set(iso3, str);
  }
  res.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
  res.type('application/json').send(str);
}));

app.get('/api/quakes', (req, res) => res.json(extras.quakes || { type: 'FeatureCollection', features: [] }));
app.get('/api/events', (req, res) => res.json(extras.events || []));

app.get('/api/article', (req, res) => {
  const data = getArticleDetail(String(req.query.url || ''));
  if (!data) return res.status(404).json({ error: 'article not in current window' });
  res.json(data);
});

app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));

// production: serve the built client
const dist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(dist)) {
  app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get('*', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(dist, 'index.html'));
  });
}

app.use((err, req, res, next) => {
  warn(`API error on ${req.path}:`, err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'internal server error' });
});

async function main() {
  await ensureDataFiles();
  loadCountries();
  loadTitleCache();
  countriesStr = JSON.stringify(getCountriesGeoJSON());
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
