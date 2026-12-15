import { config } from './config.js';
import { store } from './store.js';
import { bus } from './util.js';
import { countries } from './geo/countries.js';
import { bestTitle, titleState, ensureTitles } from './titles.js';
import { assignAdmin1, cityPoints, getAdmin1Prepared, pointInFeature } from './boundaries.js';

/**
 * Story ranking — "the biggest story in this region".
 *
 * GDELT emits one record per article, so the same wire story can appear on
 * dozens of sites. We group records by story fingerprint (see stories.js) and
 * score the *story*, not the single loudest URL:
 *
 *   coverage  = distinct outlets running the story in this region
 *   recency   = exp(-ageHours / 8) on the newest record in the cluster
 *   mentions  = location mentions in the region (mild, logarithmic boost)
 *   spread    = distinct countries the story touches
 *   focus     = share of an article's location mentions that belong to the
 *               region — a passing mention of France in a global gift guide is
 *               not France's top story
 *   damping   = soft-news / listicle heuristic + location-farm penalty
 *
 *   score = (1 + ln(1 + coverage))
 *         × recency
 *         × (1 + 0.10 ln(1 + mentions))
 *         × (1 + 0.08 ln(1 + spread))
 *         × focusFactor × softFactor × farmFactor × specificFactor
 *
 * GDELT geocodes country adjectives too ("French" → France), so location type
 * matters: state/city mentions count fully, landmarks/water 0.6, country-level
 * adjectives only 0.35. Clusters with no state/city mention in the region are
 * damped (specificFactor).
 *
 * Top lists stay source-diverse (max 2 stories per outlet).
 */

const MIN_FOCUS = 0.15;
// GDELT location types: 1=country, 2=ADM1, 3=city, 4=landmark, 5=water.
// Type 1 catches demonyms ("French" → France); type 4/5 often catches a
// person/company named after a place ("Paris" in a Canadian health story).
const locationWeight = (l) => (l.t === 2 || l.t === 3 ? l.n : l.t === 4 || l.t === 5 ? l.n * 0.6 : l.n * 0.35);

const respCache = new Map();
bus.on('feed', () => respCache.clear());

function cached(key, fn) {
  const hit = respCache.get(key);
  if (hit) return hit;
  const p = Promise.resolve().then(fn).catch((err) => {
    respCache.delete(key);
    throw err;
  });
  respCache.set(key, p);
  return p;
}

export function clusterScore(m, now = Date.now()) {
  const ageHours = Math.max(0, (now - m.newest) / 3600e3);
  const recency = Math.exp(-ageHours / 8);
  const coverageFactor = 1 + Math.log(1 + Math.max(1, m.coverage));
  const mentionsFactor = 1 + 0.10 * Math.log(1 + Math.max(0, m.mentions || 0));
  const spreadFactor = 1 + 0.08 * Math.log(1 + Math.max(0, m.countries || 0));
  const focus = Math.max(0, Math.min(1, m.focus ?? 1));
  const focusFactor = 0.4 + 0.6 * focus;
  const softFactor = m.soft ? 0.6 : 1;
  const farmFactor = 1 / (1 + 0.12 * Math.log(1 + Math.max(0, (m.maxLocs || 0) - 12)));
  const specificFactor = m.specific === false ? 0.45 : 1;
  return coverageFactor * recency * mentionsFactor * spreadFactor * focusFactor * softFactor * farmFactor * specificFactor;
}

function fipsCodesOf(meta) {
  return meta.fipsCodes?.length ? meta.fipsCodes : (meta.fips ? [meta.fips] : []);
}

function urlsForIso3(meta) {
  const codes = fipsCodesOf(meta);
  if (codes.length === 1) return [...(store.byCountry.get(codes[0]) || [])];
  const set = new Set();
  for (const code of codes) for (const url of store.byCountry.get(code) || []) set.add(url);
  return [...set];
}

function entriesForUrls(urls, codes) {
  const codeSet = codes.length === 1 ? null : new Set(codes);
  const single = codes[0];
  const entries = [];
  for (const url of urls) {
    const a = store.articles.get(url);
    if (!a) continue;
    let mentions = 0;
    let specific = false;
    let totalWeight = 0;
    for (const l of a.locs) {
      const w = locationWeight(l);
      totalWeight += w;
      const inRegion = codeSet ? codeSet.has(l.cc) : l.cc === single;
      if (!inRegion) continue;
      mentions += w;
      if (l.t === 2 || l.t === 3) specific = true;
    }
    if (mentions > 0) {
      entries.push({
        a, mentions, specific,
        focus: mentions / Math.max(1e-6, totalWeight),
      });
    }
  }
  return entries;
}

function entriesFromMentions(mentionsMap) {
  const entries = [];
  for (const [url, mentions] of mentionsMap) {
    const a = store.articles.get(url);
    // Admin1 regions only receive city/ADM1/landmark points, so they are specific.
    if (a) entries.push({ a, mentions, focus: mentions / Math.max(1, a.nMentions), specific: true });
  }
  return entries;
}

export function rankStories(entries, n, { now = Date.now(), ensure = true, diversity = 2 } = {}) {
  const clusters = new Map();
  for (const entry of entries) {
    const { a, mentions } = entry;
    if (!a || !(mentions > 0)) continue;
    const focus = Math.max(0, Math.min(1, entry.focus ?? 1));
    if (focus < MIN_FOCUS) continue; // passing mention, not this region's news
    const key = a.storyKey || `u:${a.url}`;
    let c = clusters.get(key);
    if (!c) {
      c = {
        key,
        members: [],
        domains: new Set(),
        countries: new Set(),
        mentions: 0,
        newest: 0,
        maxLocs: 0,
        image: '',
        soft: true,
        specific: false,
        focusWeighted: 0,
        mentionWeight: 0,
        rep: null,
        repScore: -1,
        repDate: -1,
      };
      clusters.set(key, c);
    }
    const repScore = mentions * (0.4 + 0.6 * focus);
    c.members.push(a);
    c.domains.add(a.domain);
    for (const cc of a.ccs) c.countries.add(cc);
    c.mentions += mentions;
    c.focusWeighted += focus * mentions;
    c.mentionWeight += mentions;
    if (a.date > c.newest) c.newest = a.date;
    if (a.nLocs > c.maxLocs) c.maxLocs = a.nLocs;
    if (!c.image && a.image) c.image = a.image;
    if (!a.soft) c.soft = false;
    if (entry.specific !== false) c.specific = true;
    if (repScore > c.repScore || (repScore === c.repScore && a.date > c.repDate)) {
      c.rep = a;
      c.repScore = repScore;
      c.repDate = a.date;
    }
  }

  const scored = [];
  for (const c of clusters.values()) {
    const coverage = c.domains.size;
    const focus = c.mentionWeight ? c.focusWeighted / c.mentionWeight : 1;
    c.score = clusterScore({
      coverage, mentions: c.mentions, countries: c.countries.size,
      newest: c.newest, maxLocs: c.maxLocs, soft: c.soft, focus, specific: c.specific,
    }, now);
    scored.push(c);
  }
  scored.sort((x, y) => y.score - x.score || y.newest - x.newest);

  const perDomain = new Map();
  const out = [];
  for (const c of scored) {
    if (out.length >= n) break;
    const domain = c.rep.domain;
    const used = perDomain.get(domain) || 0;
    if (used >= diversity) continue;
    perDomain.set(domain, used + 1);
    out.push(summarizeCluster(c, now));
  }
  if (ensure && out.length) ensureTitles(out.map((o) => o.url));
  return out;
}

function summarizeCluster(c, now) {
  const rep = c.rep;
  let title = bestTitle(rep.url);
  let state = titleState(rep.url);
  if (state !== 'resolved') {
    for (const m of c.members) {
      if (titleState(m.url) === 'resolved') {
        title = bestTitle(m.url);
        state = 'resolved';
        break;
      }
    }
  }
  if (!title) {
    for (const m of c.members) {
      const t = bestTitle(m.url);
      if (t) { title = t; state = titleState(m.url); break; }
    }
  }
  const ageHours = Math.max(0, (now - c.newest) / 3600e3);
  return {
    url: rep.url,
    title,
    titleState: state,
    domain: rep.domain,
    image: c.image || null,
    tone: Math.round(rep.tone * 100) / 100,
    date: c.newest,
    ageHours: Math.round(ageHours * 10) / 10,
    lang: rep.lang,
    sources: c.domains.size,
    mentions: Math.max(1, Math.round(c.mentions)),
    totalLocations: rep.nLocs,
    countries: c.countries.size,
    score: Math.round(c.score * 1000) / 1000,
    themes: rep.themes.slice(0, 6),
  };
}

/** All countries + live article counts, sorted by name — powers the country search. */
export function getCountriesIndex() {
  const list = [];
  for (const meta of countries.values()) {
    const count = urlsForIso3(meta).length;
    list.push({
      id: meta.iso3, name: meta.name, iso2: meta.iso2, continent: meta.continent,
      count, centroid: meta.centroid,
    });
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  return { countries: list, total: store.articles.size, windowHours: config.windowHours };
}

export async function getWorld(n) {
  return cached(`world:${n}`, async () => {
    const regions = [];
    for (const meta of countries.values()) {
      const codes = fipsCodesOf(meta);
      const urls = urlsForIso3(meta);
      if (!urls.length) continue;
      const entries = entriesForUrls(urls, codes);
      const top = rankStories(entries, 1, { ensure: false })[0] || null;
      regions.push({
        id: meta.iso3, name: meta.name, iso2: meta.iso2, continent: meta.continent,
        count: urls.length, centroid: meta.centroid, bounds: meta.bounds, top,
      });
    }
    regions.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    const allEntries = [];
    for (const a of store.articles.values()) allEntries.push({ a, mentions: a.nMentions, focus: 1 });
    const articles = rankStories(allEntries, n);
    // Warm headlines for the most-covered countries so map hover tooltips feel instant.
    ensureTitles(regions.slice(0, 40).map((r) => r.top?.url).filter(Boolean));

    return {
      level: 'global', name: 'World', count: store.articles.size,
      countriesCovered: regions.length, regions, articles,
      windowHours: config.windowHours, updatedAt: Date.now(),
    };
  });
}

export async function getCountry(iso3, n) {
  return cached(`country:${iso3}:${n}`, async () => {
    const meta = countries.get(iso3);
    if (!meta) return null;
    const codes = fipsCodesOf(meta);
    const urls = urlsForIso3(meta);
    const articles = rankStories(entriesForUrls(urls, codes), n);
    const assign = await assignAdmin1(iso3);

    const children = [];
    if (assign.available) {
      for (const r of assign.regions.values()) {
        if (!r.count) continue;
        const top = rankStories(entriesFromMentions(r.mentions), 1, { ensure: false })[0] || null;
        children.push({
          id: r.id, name: r.name, count: r.count,
          centroid: r.centroid, bounds: r.bounds, top,
        });
      }
      children.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      ensureTitles(children.slice(0, 12).map((c) => c.top?.url).filter(Boolean));
    }

    const points = cityPoints(codes);
    return {
      level: 'country', id: iso3, name: meta.name, iso2: meta.iso2, continent: meta.continent,
      count: urls.length, bounds: meta.bounds, centroid: meta.centroid,
      admin1Available: assign.available, children, points, articles,
      windowHours: config.windowHours, updatedAt: Date.now(),
    };
  });
}

export async function getAdmin1(iso3, shapeId, n) {
  return cached(`admin1:${iso3}:${shapeId}:${n}`, async () => {
    const meta = countries.get(iso3);
    if (!meta) return null;
    const assign = await assignAdmin1(iso3);
    const r = assign.regions.get(shapeId);
    if (!r) return null;
    const articles = rankStories(entriesFromMentions(r.mentions), n);
    const prepared = await getAdmin1Prepared(iso3);
    const target = prepared?.feats.find((f) => f.id === shapeId);
    const points = target
      ? cityPoints(fipsCodesOf(meta), (l) => pointInFeature(l.lon, l.lat, target), 160)
      : [];
    return {
      level: 'admin1', id: shapeId, name: r.name, country: iso3, countryName: meta.name,
      count: r.count, bounds: r.bounds, centroid: r.centroid, points, articles,
      windowHours: config.windowHours, updatedAt: Date.now(),
    };
  });
}

export function getArticleDetail(url) {
  const a = store.articles.get(url);
  if (!a) return null;
  ensureTitles([url]);
  const score = clusterScore({
    coverage: 1, mentions: a.nMentions, countries: a.ccs.size, newest: a.date,
    maxLocs: a.nLocs, soft: a.soft, focus: 1, specific: true,
  });
  return {
    url: a.url, title: bestTitle(a.url), titleState: titleState(a.url), domain: a.domain,
    image: a.image || null, tone: Math.round(a.tone * 100) / 100, date: a.date,
    ageHours: Math.round(((Date.now() - a.date) / 3600e3) * 10) / 10, lang: a.lang,
    sources: 1, mentions: a.nMentions, totalLocations: a.nLocs, countries: a.ccs.size,
    score: Math.round(score * 1000) / 1000, themes: a.themes,
    locations: a.locs.map((l) => ({ name: l.name, cc: l.cc, adm1: l.adm1, lat: l.lat, lon: l.lon, type: l.t, mentions: l.n })),
  };
}
