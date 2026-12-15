import { EventEmitter } from 'node:events';

// Internal event bus: 'feed' (new data ingested), 'title' ({url,title}),
// 'quakes', 'events', 'status'
export const bus = new EventEmitter();
bus.setMaxListeners(200);

export const log = (...args) => console.log(`[${new Date().toISOString()}]`, ...args);
export const warn = (...args) => console.warn(`[${new Date().toISOString()}]`, ...args);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchWithTimeout(url, opts = {}, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function fetchText(url, opts = {}, timeoutMs = 30000) {
  const res = await fetchWithTimeout(url, opts, timeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

export async function fetchBuffer(url, opts = {}, timeoutMs = 30000) {
  const res = await fetchWithTimeout(url, opts, timeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '\u2013', mdash: '\u2014', lsquo: '\u2018', rsquo: '\u2019',
  ldquo: '\u201C', rdquo: '\u201D', hellip: '\u2026',middot: '\u00B7',
};

export function decodeEntities(s) {
  if (!s) return s;
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

/** Bounding box [minX, minY, maxX, maxY] of a GeoJSON geometry.
 *  Handles antimeridian-crossing geometries by normalizing width > 180. */
export function boundsOfGeometry(geom) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const walk = (coords) => {
    if (typeof coords[0] === 'number') {
      const [x, y] = coords;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    } else {
      for (const c of coords) walk(c);
    }
  };
  walk(geom.coordinates);
  if (!Number.isFinite(minX)) return [-180, -90, 180, 90];
  if (maxX - minX > 180) {
    // recompute with negative longitudes shifted east
    let nMinX = Infinity, nMaxX = -Infinity;
    const walk2 = (coords) => {
      if (typeof coords[0] === 'number') {
        const x = coords[0] < 0 ? coords[0] + 360 : coords[0];
        if (x < nMinX) nMinX = x;
        if (x > nMaxX) nMaxX = x;
      } else {
        for (const c of coords) walk2(c);
      }
    };
    walk2(geom.coordinates);
    minX = nMinX; maxX = nMaxX;
  }
  return [minX, minY, maxX, maxY];
}

export function unionBounds(list) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of list) {
    if (!b) continue;
    if (b[0] < minX) minX = b[0];
    if (b[1] < minY) minY = b[1];
    if (b[2] > maxX) maxX = b[2];
    if (b[3] > maxY) maxY = b[3];
  }
  if (!Number.isFinite(minX)) return [-180, -90, 180, 90];
  return [minX, minY, maxX, maxY];
}
