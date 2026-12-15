import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { fetchText, log, boundsOfGeometry } from './util.js';
import { countries } from './geo/countries.js';
import { store } from './store.js';
import { bestTitle } from './titles.js';

/**
 * ADM1 (state/province) boundaries from geoBoundaries, fetched on demand and
 * cached on disk. Articles are assigned to ADM1 regions by point-in-polygon
 * on the lat/lon of every location they mention (uniform across all countries,
 * no code-table mapping needed).
 */

const geoCache = new Map(); // iso3 -> { geojson|null, ts }
const assignCache = new Map(); // iso3 -> { generation, available, regions }

export async function getAdmin1GeoJSON(iso3) {
  const hit = geoCache.get(iso3);
  if (hit && (hit.geojson || Date.now() - hit.ts < 3600e3)) return hit.geojson;
  const disk = path.join(config.boundariesDir, `${iso3}.geojson`);
  if (fs.existsSync(disk)) {
    try {
      const j = JSON.parse(fs.readFileSync(disk, 'utf8'));
      geoCache.set(iso3, { geojson: j, ts: Date.now() });
      return j;
    } catch { /* refetch */ }
  }
  try {
    const text = await fetchText(config.geoBoundaries(iso3), {}, 90000);
    const j = JSON.parse(text);
    if (!j.features?.length) throw new Error('empty feature collection');
    fs.writeFileSync(disk, text);
    geoCache.set(iso3, { geojson: j, ts: Date.now() });
    log(`ADM1 boundaries loaded for ${iso3}: ${j.features.length} regions`);
    return j;
  } catch (e) {
    log(`ADM1 unavailable for ${iso3}: ${e.message}`);
    geoCache.set(iso3, { geojson: null, ts: Date.now() });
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

function pointInFeature(x, y, f) {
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

function prepareFeatures(gj) {
  const feats = [];
  for (const f of gj.features || []) {
    const id = f.properties?.shapeISO || f.properties?.shapeID;
    if (!id || !f.geometry) continue;
    feats.push({
      id,
      name: f.properties.shapeName || id,
      geom: f.geometry,
      bbox: boundsOfGeometry(f.geometry),
    });
  }
  return feats;
}

/** Assign every article mentioning this country to its ADM1 regions. */
export async function assignAdmin1(iso3) {
  const cached = assignCache.get(iso3);
  if (cached && cached.generation === store.generation) return cached;

  const meta = countries.get(iso3);
  const empty = { available: false, regions: new Map(), generation: store.generation };
  if (!meta) { assignCache.set(iso3, empty); return empty; }

  const gj = await getAdmin1GeoJSON(iso3);
  if (!gj) { assignCache.set(iso3, empty); return empty; }

  const feats = prepareFeatures(gj);
  const regions = new Map();
  for (const f of feats) {
    regions.set(f.id, {
      id: f.id,
      name: f.name,
      count: 0,
      mentions: new Map(), // url -> mention count
      centroid: [(f.bbox[0] + f.bbox[2]) / 2, (f.bbox[1] + f.bbox[3]) / 2],
      bounds: f.bbox,
    });
  }

  const urls = store.byCountry.get(meta.fips) || [];
  for (const url of urls) {
    const a = store.articles.get(url);
    if (!a) continue;
    const perRegion = new Map();
    for (const l of a.locs) {
      if (l.cc !== meta.fips) continue;
      for (const f of feats) {
        if (pointInFeature(l.lon, l.lat, f)) {
          perRegion.set(f.id, (perRegion.get(f.id) || 0) + 1);
          break;
        }
      }
    }
    for (const [id, n] of perRegion) {
      const r = regions.get(id);
      r.count++;
      r.mentions.set(url, n);
    }
  }

  const result = { available: true, regions, generation: store.generation };
  assignCache.set(iso3, result);
  return result;
}

/** Aggregate city/landmark mentions into map points for deep zoom levels. */
export function cityPoints(fips, filter = null, limit = 300) {
  const urls = store.byCountry.get(fips) || [];
  const groups = new Map();
  for (const url of urls) {
    const a = store.articles.get(url);
    if (!a) continue;
    for (const l of a.locs) {
      if (l.cc !== fips || l.t < 3) continue;
      if (filter && !filter(l)) continue;
      const key = `${l.lat.toFixed(2)},${l.lon.toFixed(2)}`;
      let g = groups.get(key);
      if (!g) {
        g = { name: (l.name.split(',')[0] || l.name).trim(), lat: 0, lon: 0, n: 0, count: 0, best: null, bestScore: -1 };
        groups.set(key, g);
      }
      g.lat += l.lat; g.lon += l.lon; g.n++;
      g.count++;
      const score = a.nLocs * Math.exp(-(Date.now() - a.date) / 3600e3 / 8);
      if (score > g.bestScore) {
        g.bestScore = score;
        g.best = { url: a.url, domain: a.domain, title: bestTitle(a.url) };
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

export { prepareFeatures, pointInFeature };
