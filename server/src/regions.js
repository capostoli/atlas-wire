import { store } from './store.js';
import { bus } from './util.js';
import { countries, continents, continentOfFips } from './geo/countries.js';
import { bestTitle, titleState, ensureTitles } from './titles.js';
import { assignAdmin1, cityPoints, prepareFeatures, pointInFeature, getAdmin1GeoJSON } from './boundaries.js';

/**
 * Relevance ranking — "the biggest story in this region".
 * score = (1 + ln(1 + mentionsInRegion))   how heavily the article covers the region
 *         * exp(-ageHours / 8)             recency decay (8h e-fold)
 *         * (1 + 0.15 * ln(1 + spread))    global spread: countries + locations mentioned
 * Top lists are source-diverse (max 2 articles per outlet).
 */

const respCache = new Map();
bus.on('feed', () => respCache.clear());

async function cached(key, fn) {
  const hit = respCache.get(key);
  if (hit && Date.now() - hit.ts < 60000) return hit.data;
  const data = await fn();
  respCache.set(key, { ts: Date.now(), data });
  return data;
}

const ageHours = (a) => (Date.now() - a.date) / 3600e3;
const recency = (a) => Math.exp(-ageHours(a) / 8);
const spread = (a) => 1 + 0.15 * Math.log(1 + a.ccs.size * 2 + a.nLocs * 0.25);

export function scoreFor(a, mentions) {
  if (mentions <= 0) return 0;
  return (1 + Math.log(1 + mentions)) * recency(a) * spread(a);
}

function summary(a, mentions, score) {
  return {
    url: a.url,
    title: bestTitle(a.url),
    titleState: titleState(a.url),
    domain: a.domain,
    image: a.image || null,
    tone: Math.round(a.tone * 100) / 100,
    date: a.date,
    ageHours: Math.round(ageHours(a) * 10) / 10,
    lang: a.lang,
    mentions,
    totalLocations: a.nLocs,
    countries: a.ccs.size,
    score: Math.round(score * 1000) / 1000,
    themes: a.themes.slice(0, 6),
  };
}

function rankList(entries, n, diversity = 2) {
  entries.sort((x, y) => y.score - x.score);
  const perDomain = new Map();
  const out = [];
  for (const e of entries) {
    const d = perDomain.get(e.a.domain) || 0;
    if (d >= diversity) continue;
    perDomain.set(e.a.domain, d + 1);
    out.push(summary(e.a, e.mentions, e.score));
    if (out.length >= n) break;
  }
  ensureTitles(out.map((o) => o.url));
  return out;
}

function topByPredicate(urls, pred, n) {
  const entries = [];
  for (const url of urls) {
    const a = store.articles.get(url);
    if (!a) continue;
    let m = 0;
    for (const l of a.locs) if (pred(l)) m++;
    if (m > 0) entries.push({ a, mentions: m, score: scoreFor(a, m) });
  }
  return rankList(entries, n);
}

function topByMentions(mentionsMap, n) {
  const entries = [];
  for (const [url, m] of mentionsMap) {
    const a = store.articles.get(url);
    if (!a) continue;
    entries.push({ a, mentions: m, score: scoreFor(a, m) });
  }
  return rankList(entries, n);
}

const allUrls = () => [...store.articles.keys()];

function unionCountryUrls(iso3List) {
  const set = new Set();
  for (const iso3 of iso3List) {
    const fips = countries.get(iso3)?.fips;
    if (!fips) continue;
    for (const u of store.byCountry.get(fips) || []) set.add(u);
  }
  return [...set];
}

export async function getGlobal(n) {
  return cached(`global:${n}`, async () => {
    const regions = [];
    for (const c of continents.values()) {
      const urls = unionCountryUrls(c.countries);
      const top = topByPredicate(urls, (l) => continentOfFips(l.cc) === c.name, 1)[0] || null;
      regions.push({ id: c.name, name: c.name, count: urls.length, centroid: c.centroid, bounds: c.bounds, top });
    }
    regions.sort((a, b) => b.count - a.count);
    const articles = topByPredicate(allUrls(), () => true, n);
    return { level: 'global', name: 'World', count: store.articles.size, regions, articles };
  });
}

export async function getContinent(name, n) {
  return cached(`continent:${name}:${n}`, async () => {
    const c = continents.get(name);
    if (!c) return null;
    const children = [];
    for (const iso3 of c.countries) {
      const m = countries.get(iso3);
      const urls = store.byCountry.get(m.fips) || [];
      const top = topByPredicate(urls, (l) => l.cc === m.fips, 1)[0] || null;
      children.push({ id: iso3, name: m.name, count: urls.length, centroid: m.centroid, bounds: m.bounds, top });
    }
    children.sort((a, b) => b.count - a.count);
    const articles = topByPredicate(unionCountryUrls(c.countries), (l) => continentOfFips(l.cc) === name, n);
    return { level: 'continent', id: name, name, count: unionCountryUrls(c.countries).length, bounds: c.bounds, centroid: c.centroid, children, articles };
  });
}

export async function getCountry(iso3, n) {
  return cached(`country:${iso3}:${n}`, async () => {
    const m = countries.get(iso3);
    if (!m) return null;
    const urls = store.byCountry.get(m.fips) || [];
    const articles = topByPredicate(urls, (l) => l.cc === m.fips, n);
    const assign = await assignAdmin1(iso3);
    const children = [...assign.regions.values()]
      .filter((r) => r.count > 0)
      .map((r) => ({ id: r.id, name: r.name, count: r.count, centroid: r.centroid, bounds: r.bounds }))
      .sort((a, b) => b.count - a.count);
    const points = cityPoints(m.fips);
    return {
      level: 'country', id: iso3, name: m.name, continent: m.continent,
      count: urls.length, bounds: m.bounds, centroid: m.centroid,
      admin1Available: assign.available, children, points, articles,
    };
  });
}

export async function getAdmin1(iso3, shapeId, n) {
  return cached(`admin1:${iso3}:${shapeId}:${n}`, async () => {
    const m = countries.get(iso3);
    if (!m) return null;
    const assign = await assignAdmin1(iso3);
    const r = assign.regions.get(shapeId);
    if (!r) return null;
    const articles = topByMentions(r.mentions, n);
    const gj = await getAdmin1GeoJSON(iso3);
    const feats = gj ? prepareFeatures(gj) : [];
    const target = feats.find((f) => f.id === shapeId);
    const points = target ? cityPoints(m.fips, (l) => pointInFeature(l.lon, l.lat, target), 200) : [];
    return {
      level: 'admin1', id: shapeId, name: r.name, country: iso3, countryName: m.name,
      count: r.count, bounds: r.bounds, centroid: r.centroid, points, articles,
    };
  });
}

export function getArticleDetail(url) {
  const a = store.articles.get(url);
  if (!a) return null;
  return {
    ...summary(a, a.nLocs, scoreFor(a, a.nLocs)),
    locations: a.locs.map((l) => ({ name: l.name, cc: l.cc, adm1: l.adm1, lat: l.lat, lon: l.lon, type: l.t })),
    themes: a.themes,
  };
}
