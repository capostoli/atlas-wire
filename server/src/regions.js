import { config } from './config.js';
import { store } from './store.js';
import { bus } from './util.js';
import { countries } from './geo/countries.js';
import { bestTitle, titleState, ensureTitles, hasCachedTitle } from './titles.js';
import { tokenizeHeadline } from './stories.js';
import { getOutletModel, networkIdOf } from './outlets.js';
import { trendFor, getTrends, surgeRatio } from './trends.js';
import { assignAdmin1, cityPoints, getAdmin1Prepared, pointInFeature } from './boundaries.js';

/**
 * Story ranking — "the biggest story in this region".
 *
 * GDELT emits one record per article, so the same wire story can appear on
 * dozens of sites. We group records by story fingerprint (see stories.js) and
 * score the *story*, not the single loudest URL:
 *
 *   coverage  = independent newsrooms running the story in this region
 *               (syndication networks such as Newsquest collapse to one — see outlets.js)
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
 *         × focusFactor × softFactor × farmFactor × specificFactor × localFactor
 *
 * localFactor (country/province views): home-press weighting — stories carried
 * by newsrooms based in the region rank above ones only foreign outlets ran.
 * After scoring, the top candidates are merged by headline similarity so the
 * same event under different wording counts once.
 *
 * GDELT geocodes country adjectives too ("French" → France), so location type
 * matters: state/city mentions count fully, landmarks/water 0.6, country-level
 * adjectives only 0.35. Clusters with no state/city mention in the region are
 * damped (specificFactor).
 *
 * Top lists stay source-diverse (max 2 stories per newsroom).
 */

const MIN_FOCUS = 0.15;
// GDELT location types: 1=country, 2=ADM1, 3=city, 4=landmark, 5=water.
// Type 1 catches demonyms ("French" → France); type 4/5 often catches a
// person/company named after a place ("Paris" in a Canadian health story).
const locationWeight = (l) => (l.t === 2 || l.t === 3 ? l.n : l.t === 4 || l.t === 5 ? l.n * 0.6 : l.n * 0.35);

const respCache = new Map();
bus.on('feed', () => respCache.clear());

/** Drop cached responses (e.g. after headlines resolved, before a static export). */
export function clearRegionCache() {
  respCache.clear();
}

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
  const localFactor = localPressFactor(m.domestic || 0, m.foreign || 0, m.coverage || 1, m.elsewhere || 0);
  // A story we cannot put a headline on is a poor lead; it still ranks, lower.
  const titleFactor = m.untitled ? 0.55 : 1;
  const prFactor = m.pr ? 0.5 : 1;
  // Countries with a strong home press: a story *only* foreign outlets ran is rarely
  // the country's top story (scaled by the region's domestic share of coverage).
  const foreignOnly = !m.domestic && m.foreign > 0 ? 1 - 0.55 * Math.min(1, m.regionDomesticShare || 0) : 1;
  return titleFactor * prFactor * foreignOnly * coverageFactor * recency * mentionsFactor * spreadFactor * focusFactor
    * softFactor * farmFactor * specificFactor * localFactor;
}

/**
 * Home-press weighting (country / province rankings only). Newsrooms with a
 * known home in the region lift a story; a story covered *only* by foreign
 * newsrooms is damped. Outlets with unknown home are neutral.
 */
export function localPressFactor(domestic, foreign, coverage, elsewhere = 0) {
  if (!domestic && !foreign) return 1;
  const cov = Math.max(1, coverage);
  const base = 1 + 0.15 * Math.min(1, domestic / cov) - 0.25 * Math.min(1, foreign / cov);
  // "Anchored elsewhere": a foreign newsroom whose article also names its own home
  // country (a B.C. health story that mentions "Paris" once is Canadian news).
  return base * (1 - 0.6 * Math.min(1, elsewhere / cov));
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

function newCluster(key) {
  return {
    key,
    members: [],
    domains: new Set(),
    networks: new Set(),
    domesticNets: new Set(),
    foreignNets: new Set(),
    elsewhereNets: new Set(),
    countries: new Set(),
    mentions: 0,
    newest: 0,
    maxLocs: 0,
    image: '',
    softN: 0,
    pr: false,
    specific: false,
    focusWeighted: 0,
    mentionWeight: 0,
    rep: null,
    repScore: -1,
    repDate: -1,
    score: 0,
  };
}

function addMember(c, a, entry, outlets, homeCodes) {
  const mentions = entry.mentions;
  const focus = Math.max(0, Math.min(1, entry.focus ?? 1));
  const repScore = mentions * (0.4 + 0.6 * focus);
  const net = networkIdOf(outlets, a.domain);
  c.members.push(a);
  c.domains.add(a.domain);
  c.networks.add(net);
  if (homeCodes) {
    const home = outlets.homes.get(a.domain);
    if (home) {
      if (homeCodes.has(home)) c.domesticNets.add(net);
      else {
        c.foreignNets.add(net);
        if (a.ccs.has(home)) c.elsewhereNets.add(net);
      }
    }
  }
  for (const cc of a.ccs) c.countries.add(cc);
  c.mentions += mentions;
  c.focusWeighted += focus * mentions;
  c.mentionWeight += mentions;
  if (a.date > c.newest) c.newest = a.date;
  if (a.nLocs > c.maxLocs) c.maxLocs = a.nLocs;
  if (!c.image && a.image) c.image = a.image;
  if (a.soft) c.softN++;
  if (a.pr) c.pr = true;
  if (entry.specific !== false) c.specific = true;
  if (repScore > c.repScore || (repScore === c.repScore && a.date > c.repDate)) {
    c.rep = a;
    c.repScore = repScore;
    c.repDate = a.date;
  }
}

function scoreCluster(c, now, regionDomesticShare = 0) {
  // A newsroom that is both "domestic" (one member) and "foreign" (another) counts as domestic.
  for (const n of c.domesticNets) { c.foreignNets.delete(n); c.elsewhereNets.delete(n); }
  const focus = c.mentionWeight ? c.focusWeighted / c.mentionWeight : 1;
  c.score = clusterScore({
    coverage: c.networks.size, mentions: c.mentions, countries: c.countries.size,
    newest: c.newest, maxLocs: c.maxLocs, soft: c.softN * 2 >= c.members.length, pr: c.pr, focus, specific: c.specific, regionDomesticShare,
    domestic: c.domesticNets.size, foreign: c.foreignNets.size, elsewhere: c.elsewhereNets.size,
    untitled: !c.members.some((m) => m.hasSlug !== false || hasCachedTitle(m.url)),
  }, now);
}

function mergeInto(target, src) {
  for (const a of src.members) target.members.push(a);
  for (const d of src.domains) target.domains.add(d);
  for (const n of src.networks) target.networks.add(n);
  for (const n of src.domesticNets) target.domesticNets.add(n);
  for (const n of src.foreignNets) target.foreignNets.add(n);
  for (const n of src.elsewhereNets) target.elsewhereNets.add(n);
  for (const cc of src.countries) target.countries.add(cc);
  target.mentions += src.mentions;
  target.focusWeighted += src.focusWeighted;
  target.mentionWeight += src.mentionWeight;
  target.newest = Math.max(target.newest, src.newest);
  target.maxLocs = Math.max(target.maxLocs, src.maxLocs);
  if (!target.image) target.image = src.image;
  target.softN += src.softN;
  target.pr = target.pr || src.pr;
  target.specific = target.specific || src.specific;
  if (src.repScore > target.repScore) {
    target.rep = src.rep;
    target.repScore = src.repScore;
    target.repDate = src.repDate;
  }
}

/** Token set used for headline-similarity merging (resolved og:title beats slug). */
function headlineTokens(c) {
  const t = bestTitle(c.rep.url) || c.key;
  return new Set(tokenizeHeadline(t));
}

export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Second-pass clustering: the URL-slug key misses the same event written up
 * with different words ("Russia, Ukraine swap prisoners" vs "largest prisoner
 * exchange of the war"). Among the top candidates, merge clusters whose
 * headlines overlap strongly. O(K²) on K ≤ 60, so it stays cheap.
 */
export function mergeSimilarClusters(sorted, { k = 60, threshold = 0.5, minShared = 3 } = {}) {
  const head = sorted.slice(0, k);
  const tokens = head.map(headlineTokens);
  const absorbed = new Set();
  let merged = 0;
  for (let i = 0; i < head.length; i++) {
    if (absorbed.has(i)) continue;
    for (let j = i + 1; j < head.length; j++) {
      if (absorbed.has(j)) continue;
      // One outlet's separate articles with templated headlines are separate stories.
      if (head[i].domains.size === 1 && head[j].domains.size === 1 && head[i].rep.domain === head[j].rep.domain) continue;
      const ti = tokens[i], tj = tokens[j];
      let inter = 0;
      for (const x of ti) if (tj.has(x)) inter++;
      if (inter < minShared) continue;
      if (inter / (ti.size + tj.size - inter) < threshold) continue;
      mergeInto(head[i], head[j]);
      for (const x of tj) ti.add(x);
      absorbed.add(j);
      merged++;
    }
  }
  if (!merged) return { list: sorted, merged: 0 };
  const list = head.filter((_, i) => !absorbed.has(i)).concat(sorted.slice(k));
  return { list, merged, touched: head.filter((_, i) => !absorbed.has(i)) };
}

/**
 * Rank story clusters for a region.
 * Options:
 *  - homeCodes: Set of FIPS codes for home-press weighting (country/province views)
 *  - detail: include "also reported by" outlets for each story
 *  - diversity: max stories per newsroom (network)
 */
export function rankStories(entries, n, {
  now = Date.now(), ensure = true, diversity = 2, homeCodes = null, detail = false, merge = true,
  outlets = getOutletModel(now),
} = {}) {
  const clusters = new Map();
  for (const entry of entries) {
    const { a, mentions } = entry;
    if (!a || !(mentions > 0)) continue;
    const focus = Math.max(0, Math.min(1, entry.focus ?? 1));
    if (focus < MIN_FOCUS) continue; // passing mention, not this region's news
    const key = a.storyKey || `u:${a.url}`;
    let c = clusters.get(key);
    if (!c) { c = newCluster(key); clusters.set(key, c); }
    addMember(c, a, entry, outlets, homeCodes);
  }

  // How much of this region's coverage comes from its own press (known homes only).
  let regionDomesticShare = 0;
  if (homeCodes) {
    let dom = 0, known = 0;
    for (const c of clusters.values()) {
      for (const a of c.members) {
        const h = outlets.homes.get(a.domain);
        if (!h) continue;
        known++;
        if (homeCodes.has(h)) dom++;
      }
    }
    regionDomesticShare = known >= 20 ? dom / known : 0;
  }

  let scored = [];
  for (const c of clusters.values()) {
    scoreCluster(c, now, regionDomesticShare);
    scored.push(c);
  }
  const byScore = (x, y) => y.score - x.score || y.newest - x.newest;
  scored.sort(byScore);

  if (merge && scored.length > 1) {
    const res = mergeSimilarClusters(scored, { k: Math.max(24, Math.min(60, n * 4)) });
    if (res.merged) {
      for (const c of res.touched) scoreCluster(c, now, regionDomesticShare);
      scored = res.list;
      scored.sort(byScore);
    }
  }

  const perNetwork = new Map();
  const out = [];
  for (const c of scored) {
    if (out.length >= n) break;
    const net = networkIdOf(outlets, c.rep.domain);
    const used = perNetwork.get(net) || 0;
    if (used >= diversity) continue;
    perNetwork.set(net, used + 1);
    out.push(summarizeCluster(c, now, outlets, detail));
  }
  if (ensure && out.length) {
    ensureTitles(out.map((o) => o.url));
    if (detail && out[0]?.related) ensureTitles(out[0].related.map((r) => r.url));
  }
  return out;
}

function summarizeCluster(c, now, outlets, detail) {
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
  const out = {
    url: rep.url,
    title,
    titleState: state,
    domain: rep.domain,
    image: c.image || null,
    tone: Math.round(rep.tone * 100) / 100,
    date: c.newest,
    ageHours: Math.round(ageHours * 10) / 10,
    lang: rep.lang,
    /** Independent newsrooms (syndication networks collapsed). */
    sources: c.networks.size,
    /** Distinct domains, including syndicated copies. */
    outlets: c.domains.size,
    domestic: c.domesticNets.size,
    mentions: Math.max(1, Math.round(c.mentions)),
    totalLocations: rep.nLocs,
    countries: c.countries.size,
    score: Math.round(c.score * 1000) / 1000,
    themes: rep.themes.slice(0, 6),
  };
  if (detail) out.related = relatedCoverage(c, outlets);
  return out;
}

/** "Also reported by": one link per other newsroom, newest first, original-language variety kept. */
function relatedCoverage(c, outlets, limit = 6) {
  const repNet = networkIdOf(outlets, c.rep.domain);
  const seen = new Set([repNet]);
  const members = [...c.members].sort((x, y) => y.date - x.date);
  const out = [];
  for (const m of members) {
    const net = networkIdOf(outlets, m.domain);
    if (seen.has(net)) continue;
    seen.add(net);
    out.push({ url: m.url, domain: m.domain, title: bestTitle(m.url), lang: m.lang, date: m.date });
    if (out.length >= limit) break;
  }
  return out;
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
    const trends = getTrends();
    for (const meta of countries.values()) {
      const codes = fipsCodesOf(meta);
      const urls = urlsForIso3(meta);
      if (!urls.length) continue;
      const entries = entriesForUrls(urls, codes);
      const top = rankStories(entries, 1, { ensure: false, homeCodes: new Set(codes) })[0] || null;
      const trend = trends.byKey.get(meta.iso3) || null;
      regions.push({
        id: meta.iso3, name: meta.name, iso2: meta.iso2, continent: meta.continent,
        count: urls.length, centroid: meta.centroid, bounds: meta.bounds, top,
        trend, surge: trend ? surgeRatio(trend, trends.global) : null,
      });
    }
    regions.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    const allEntries = [];
    for (const a of store.articles.values()) allEntries.push({ a, mentions: a.nMentions, focus: 1 });
    const articles = rankStories(allEntries, n, { detail: true });
    // Warm headlines for the most-covered countries so map hover tooltips feel instant.
    ensureTitles(regions.slice(0, 40).map((r) => r.top?.url).filter(Boolean));

    return {
      level: 'global', name: 'World', count: store.articles.size,
      countriesCovered: regions.length, regions, articles,
      trend: trends.global, trendStep: trends.step, trendEnd: trends.end,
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
    const homeCodes = new Set(codes);
    const articles = rankStories(entriesForUrls(urls, codes), n, { homeCodes, detail: true });
    const assign = await assignAdmin1(iso3);

    const children = [];
    if (assign.available) {
      for (const r of assign.regions.values()) {
        if (!r.count) continue;
        const top = rankStories(entriesFromMentions(r.mentions), 1, { ensure: false, homeCodes })[0] || null;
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
      ...trendFor(iso3),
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
    const articles = rankStories(entriesFromMentions(r.mentions), n, {
      homeCodes: new Set(fipsCodesOf(meta)), detail: true,
    });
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
