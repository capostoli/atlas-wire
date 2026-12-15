import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { fetchText, log, boundsOfGeometry } from './util.js';
import { countries } from './geo/countries.js';
import { simplifyGeometry } from './geo/simplify.js';
import { store } from './store.js';
import { bestTitle } from './titles.js';

/**
 * ADM1 (state/province) boundaries from geoBoundaries, fetched on demand and
 * cached on disk. Articles are assigned to ADM1 regions by point-in-polygon on
 * the lat/lon of every location they mention.
 *
 * Performance notes:
 *  - boundaries are simplified once for shipping to the browser (the client
 *    never needs 120k coordinate pairs to draw a country)
 *  - a 2° spatial grid narrows point-in-polygon candidates
 *  - location → region results are memoized across feed generations
 */

const fullCache = new Map(); // iso3 -> { gj|null, ts }
const preparedCache = new Map(); // iso3 -> { feats, index, clientFC, generation }
const assignCache = new Map(); // iso3 -> { generation, available, regions }
const locRegionCache = new Map(); // iso3 -> Map("lat,lon" -> regionId|null)

const ADMIN1_SIMPLIFY_DEG = 0.005;
const GRID_STEP = 2;

export async function loadAdmin1Full(iso3) {
  const hit = fullCache.get(iso3);
  if (hit && (hit.gj || Date.now() - hit.ts < 3600e3)) return hit.gj;
  const disk = path.join(config.boundariesDir, `${iso3}.geojson`);
  if (fs.existsSync(disk)) {
    try {
      const j = JSON.parse(fs.readFileSync(disk, 'utf8'));
      fullCache.set(iso3, { gj: j, ts: Date.now() });
      return j;
    } catch { /* refetch */ }
  }
  try {
    const text = await fetchText(config.geoBoundaries(iso3), {}, 90000);
    const j = JSON.parse(text);
    if (!j.features?.length) throw new Error('empty feature collection');
    fs.mkdirSync(config.boundariesDir, { recursive: true });
    fs.writeFileSync(disk, text);
    fullCache.set(iso3, { gj: j, ts: Date.now() });
    log(`ADM1 boundaries loaded for ${iso3}: ${j.features.length} regions`);
    return j;
  } catch (e) {
    log(`ADM1 unavailable for ${iso3}: ${e.message}`);
    fullCache.set(iso3, { gj: null, ts: Date.now() });
    return null;
  }
}

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInFeature(x, y, f) {
  const b = f.bbox;
  if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false;
  const g = f.geom;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  for (const poly of polys) {
    // even-odd across all rings handles holes
    let inside = false;
    for (const ring of poly) if (pointInRing(x, y, ring)) inside = !inside;
    if (inside) return true;
  }
  return false;
}

export function prepareFeatures(gj) {
  const feats = [];
  const seen = new Set();
  let autoId = 0;
  for (const f of gj.features || []) {
    if (!f.geometry) continue;
    const props = f.properties || {};
    let id = props.shapeISO || props.shapeID;
    if (id && seen.has(id)) id = props.shapeID && !seen.has(props.shapeID) ? props.shapeID : `${id}-${autoId++}`;
    if (!id) id = `region-${autoId++}`;
    seen.add(id);
    const geom = f.geometry;
    feats.push({
      id,
      name: props.shapeName || props.shapeID || id,
      geom,
      bbox: boundsOfGeometry(geom),
    });
  }
  return feats;
}

function buildIndex(feats) {
  const cells = new Map();
  const add = (key, idx) => {
    const arr = cells.get(key);
    if (arr) arr.push(idx);
    else cells.set(key, [idx]);
  };
  feats.forEach((f, idx) => {
    const x0 = Math.floor(f.bbox[0] / GRID_STEP), x1 = Math.floor(f.bbox[2] / GRID_STEP);
    const y0 = Math.floor(f.bbox[1] / GRID_STEP), y1 = Math.floor(f.bbox[3] / GRID_STEP);
    // Extremely wide features (e.g. antimeridian-spanning Alaska) fall back to a global list.
    if (x1 - x0 > 90 || y1 - y0 > 80) { add('*', idx); return; }
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) add(`${x}:${y}`, idx);
  });
  return cells;
}

/** Returns { feats, clientFC } or null when ADM1 boundaries are unavailable. */
export async function getAdmin1Prepared(iso3) {
  const hit = preparedCache.get(iso3);
  if (hit && (hit.clientFC || Date.now() - hit.generation < 3600e3)) return hit.clientFC ? hit : null;
  const gj = await loadAdmin1Full(iso3);
  if (!gj) {
    preparedCache.set(iso3, { feats: [], index: null, clientFC: null, generation: Date.now() });
    return null;
  }
  const feats = prepareFeatures(gj);
  const clientFC = {
    type: 'FeatureCollection',
    features: feats.map((f) => ({
      type: 'Feature',
      properties: { id: f.id, name: f.name },
      geometry: simplifyGeometry(f.geom, ADMIN1_SIMPLIFY_DEG),
    })),
  };
  const prepared = { feats, index: buildIndex(feats), clientFC, generation: 0 };
  preparedCache.set(iso3, prepared);
  return prepared;
}

/** Client-ready, simplified ADM1 boundaries. */
export async function getAdmin1Boundary(iso3) {
  const prepared = await getAdmin1Prepared(iso3);
  return prepared?.clientFC ?? null;
}

function locateRegion(prepared, iso3, lon, lat) {
  let perCountry = locRegionCache.get(iso3);
  if (!perCountry) { perCountry = new Map(); locRegionCache.set(iso3, perCountry); }
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  if (perCountry.has(key)) return perCountry.get(key);
  const cx = Math.floor(lon / GRID_STEP), cy = Math.floor(lat / GRID_STEP);
  const cellKey = `${cx}:${cy}`;
  let candidateIdxs = prepared.index.get(cellKey) || [];
  const globalIdxs = prepared.index.get('*');
  if (globalIdxs?.length) candidateIdxs = [...candidateIdxs, ...globalIdxs];
  let found = null;
  for (const idx of candidateIdxs) {
    const f = prepared.feats[idx];
    if (pointInFeature(lon, lat, f)) { found = f.id; break; }
  }
  perCountry.set(key, found);
  return found;
}

/** Assign every article mentioning this country to its ADM1 regions. */
export async function assignAdmin1(iso3) {
  const cached = assignCache.get(iso3);
  if (cached && cached.generation === store.generation) return cached;

  const meta = countries.get(iso3);
  const empty = { available: false, regions: new Map(), generation: store.generation };
  if (!meta) { assignCache.set(iso3, empty); return empty; }
  const fipsCodes = meta.fipsCodes || (meta.fips ? [meta.fips] : []);

  const prepared = await getAdmin1Prepared(iso3);
  if (!prepared) { assignCache.set(iso3, empty); return empty; }

  const regions = new Map();
  for (const f of prepared.feats) {
    regions.set(f.id, {
      id: f.id,
      name: f.name,
      count: 0,
      mentions: new Map(), // url -> mention count in this region
      centroid: [(f.bbox[0] + f.bbox[2]) / 2, (f.bbox[1] + f.bbox[3]) / 2],
      bounds: f.bbox,
    });
  }

  const urls = new Set();
  for (const fips of fipsCodes) for (const u of store.byCountry.get(fips) || []) urls.add(u);
  for (const url of urls) {
    const a = store.articles.get(url);
    if (!a) continue;
    const perRegion = new Map();
    for (const l of a.locs) {
      if (!fipsCodes.includes(l.cc)) continue;
      // Country-level mentions ("French", "France") geocode to the national centroid;
      // they say nothing about which province the story is in.
      if (l.t === 1) continue;
      const id = locateRegion(prepared, iso3, l.lon, l.lat);
      if (!id) continue;
      perRegion.set(id, (perRegion.get(id) || 0) + l.n);
    }
    for (const [id, n] of perRegion) {
      const r = regions.get(id);
      if (!r) continue;
      r.count++;
      r.mentions.set(url, (r.mentions.get(url) || 0) + n);
    }
  }

  const result = { available: true, regions, generation: store.generation };
  assignCache.set(iso3, result);
  return result;
}

/** Aggregate city/landmark mentions into map points for deep zoom levels. */
export function cityPoints(fipsInput, filter = null, limit = 240) {
  const fipsCodes = Array.isArray(fipsInput) ? fipsInput : [fipsInput];
  const urls = new Set();
  for (const fips of fipsCodes) for (const u of store.byCountry.get(fips) || []) urls.add(u);
  const groups = new Map();
  const now = Date.now();
  for (const url of urls) {
    const a = store.articles.get(url);
    if (!a) continue;
    const ageFactor = Math.exp(-Math.max(0, now - a.date) / 3600e3 / 8) * (a.soft ? 0.6 : 1);
    for (const l of a.locs) {
      if (!fipsCodes.includes(l.cc) || l.t < 3) continue;
      if (filter && !filter(l)) continue;
      const key = `${l.lat.toFixed(2)},${l.lon.toFixed(2)}`;
      let g = groups.get(key);
      if (!g) {
        g = { name: (l.name.split(',')[0] || l.name).trim(), lat: 0, lon: 0, n: 0, count: 0, best: null, bestScore: -1 };
        groups.set(key, g);
      }
      g.lat += l.lat * l.n; g.lon += l.lon * l.n; g.n += l.n;
      g.count += l.n;
      const score = (1 + Math.log(1 + l.n)) * ageFactor;
      if (score > g.bestScore) {
        g.bestScore = score;
        g.best = { url: a.url, domain: a.domain, title: bestTitle(a.url) || a.domain };
      }
    }
  }
  const out = [];
  for (const g of groups.values()) {
    out.push({
      name: g.name,
      lat: g.lat / g.n,
      lon: g.lon / g.n,
      count: g.count,
      top: g.best,
    });
  }
  out.sort((a, b) => b.count - a.count);
  return out.slice(0, limit);
}

