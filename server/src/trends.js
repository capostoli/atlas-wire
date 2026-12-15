import { config } from './config.js';
import { store } from './store.js';
import { fipsToIso3 } from './geo/countries.js';

/**
 * Per-country coverage over time, for sparklines and "surging now".
 *
 * The translingual feed lags the English one by up to an hour, so absolute
 * counts in the newest buckets always dip. Surge therefore compares a
 * country's *share of all coverage* recently against its share across the
 * whole window — feed lag cancels out.
 */

export const BUCKETS = 12;
export const RECENT_BUCKETS = 4;
export const MIN_SURGE_COUNT = 40;
const SURGE_PRIOR = 20;

/**
 * @param {Iterable<{date:number, ccs:Set<string>}>} articles
 * @param {{ end:number, windowHours:number, buckets?:number, toKey:(cc:string)=>string|undefined }} opts
 */
export function bucketize(articles, { end, windowHours, buckets = BUCKETS, toKey }) {
  const step = (windowHours * 3600e3) / buckets;
  const start = end - windowHours * 3600e3;
  const global = new Array(buckets).fill(0);
  const byKey = new Map();
  for (const a of articles) {
    if (a.date < start || a.date > end) continue;
    const b = Math.min(buckets - 1, Math.floor((a.date - start) / step));
    global[b]++;
    let seen = null;
    for (const cc of a.ccs) {
      const key = toKey(cc);
      if (!key) continue;
      if (a.ccs.size > 1) {
        if (!seen) seen = new Set();
        if (seen.has(key)) continue; // two FIPS codes for one country
        seen.add(key);
      }
      let s = byKey.get(key);
      if (!s) { s = new Array(buckets).fill(0); byKey.set(key, s); }
      s[b]++;
    }
  }
  return { start, step, end, global, byKey };
}

/** Recent share of coverage ÷ window share. 1 = normal, 2 = twice its usual share. */
export function surgeRatio(series, global, recent = RECENT_BUCKETS, minCount = MIN_SURGE_COUNT) {
  const total = series.reduce((s, x) => s + x, 0);
  const gTotal = global.reduce((s, x) => s + x, 0);
  if (total < minCount || !gTotal) return null;
  const r = series.slice(-recent).reduce((s, x) => s + x, 0);
  const gr = global.slice(-recent).reduce((s, x) => s + x, 0);
  if (!gr) return null;
  // Observed vs expected recent count (from the country's window share), shrunk
  // toward 1 with an additive prior so tiny, volatile countries don't top the list.
  const expected = total * (gr / gTotal);
  return Math.round(((r + SURGE_PRIOR) / (expected + SURGE_PRIOR)) * 100) / 100;
}

let cache = { generation: -1, data: null };

export function getTrends() {
  if (cache.generation === store.generation && cache.data) return cache.data;
  let end = 0;
  for (const a of store.articles.values()) if (a.date > end) end = a.date;
  if (!end) end = Date.now();
  const data = bucketize(store.articles.values(), {
    end, windowHours: config.windowHours, toKey: (cc) => fipsToIso3.get(cc),
  });
  cache = { generation: store.generation, data };
  return data;
}

export function trendFor(iso3) {
  const t = getTrends();
  const series = t.byKey.get(iso3) || new Array(BUCKETS).fill(0);
  return { trend: series, surge: surgeRatio(series, t.global), trendStep: t.step, trendEnd: t.end };
}
