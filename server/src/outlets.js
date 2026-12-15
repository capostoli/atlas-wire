import { store } from './store.js';
import { countries } from './geo/countries.js';

/**
 * Outlet intelligence — who is actually reporting.
 *
 * 1. Syndication networks. Chains such as Newsquest (100+ UK local titles),
 *    Big News Network or Postmedia republish identical copy under many
 *    domains. Counting domains made a single wire story look like it had 119
 *    independent outlets. We learn networks from the data: two domains whose
 *    story-key sets overlap heavily (relative to both of their sizes) belong to
 *    the same newsroom. Union-find over those edges yields network ids, and
 *    ranking counts *independent newsrooms*, not domains.
 *
 * 2. Home country. A story about France reported by French outlets is
 *    French news; the same place-name in a Canadian local paper usually is
 *    not. Home = ccTLD when it is a real country code, otherwise the country
 *    that dominates the domain's own coverage in the window.
 */

// ccTLDs that are sold as generic vanity domains — they say nothing about origin.
const GENERIC_CCTLD = new Set([
  'co', 'io', 'tv', 'me', 'ai', 'fm', 'ly', 'cc', 'ws', 'to', 'gg', 'am', 'eu', 'nu', 'tk', 'ml', 'ga', 'cf',
  'gq', 'vc', 'sh', 'ac',
]);
const TLD_ALIASES = { uk: 'GB' };

const MIN_SHARED = 3;
const MIN_RATIO_SMALL = 0.3; // shared / smaller key-set
const MIN_RATIO_LARGE = 0.12; // shared / larger key-set (stops AP-style chaining into a giant component)
const MAX_CLUSTER_FOR_PAIRS = 400;

class UnionFind {
  constructor() { this.parent = new Map(); }
  find(x) {
    let p = this.parent.get(x);
    if (p === undefined) { this.parent.set(x, x); return x; }
    if (p === x) return x;
    const root = this.find(p);
    this.parent.set(x, root);
    return root;
  }
  union(a, b) {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
}

/**
 * Learn syndication networks from article records.
 * @param {Iterable<{domain:string, storyKey:string|null}>} articles
 * @returns {{ networkOf: Map<string,string>, networks: Map<string,string[]> }}
 */
export function detectNetworks(articles) {
  const keyDomains = new Map();
  const domainKeys = new Map();
  for (const a of articles) {
    if (!a.storyKey || !a.domain) continue;
    let ds = keyDomains.get(a.storyKey);
    if (!ds) { ds = new Set(); keyDomains.set(a.storyKey, ds); }
    if (ds.has(a.domain)) continue;
    ds.add(a.domain);
    domainKeys.set(a.domain, (domainKeys.get(a.domain) || 0) + 1);
  }

  const shared = new Map(); // "a\tb" -> count
  for (const ds of keyDomains.values()) {
    if (ds.size < 2 || ds.size > MAX_CLUSTER_FOR_PAIRS) continue;
    const list = [...ds].sort();
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const k = `${list[i]}\t${list[j]}`;
        shared.set(k, (shared.get(k) || 0) + 1);
      }
    }
  }

  const uf = new UnionFind();
  for (const [k, n] of shared) {
    if (n < MIN_SHARED) continue;
    const [a, b] = k.split('\t');
    const ka = domainKeys.get(a), kb = domainKeys.get(b);
    const small = Math.min(ka, kb), large = Math.max(ka, kb);
    if (n / small >= MIN_RATIO_SMALL && n / large >= MIN_RATIO_LARGE) uf.union(a, b);
  }

  const groups = new Map();
  for (const d of domainKeys.keys()) {
    const root = uf.find(d);
    let g = groups.get(root);
    if (!g) { g = []; groups.set(root, g); }
    g.push(d);
  }
  const networkOf = new Map();
  const networks = new Map();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    // Label a network by its most prolific member, for readable debugging/UI.
    members.sort((x, y) => (domainKeys.get(y) - domainKeys.get(x)) || x.localeCompare(y));
    const id = members[0];
    networks.set(id, members);
    for (const d of members) networkOf.set(d, id);
  }
  return { networkOf, networks };
}

/** Country (ISO2) implied by a domain's ccTLD, or null for generic TLDs. */
export function tldCountry(domain) {
  const labels = String(domain || '').toLowerCase().split('.');
  const tld = labels[labels.length - 1];
  if (!tld || tld.length !== 2 || GENERIC_CCTLD.has(tld)) return null;
  return TLD_ALIASES[tld] || tld.toUpperCase();
}

/**
 * Infer each domain's home country (as a GDELT FIPS code).
 * @param {Iterable<{domain:string, ccs:Set<string>}>} articles
 * @param {(iso2:string) => string|null} iso2ToFips
 */
export function inferHomes(articles, iso2ToFips, { minArticles = 6, minShare = 0.45 } = {}) {
  const tally = new Map(); // domain -> { n, by: Map<fips, count> }
  for (const a of articles) {
    let t = tally.get(a.domain);
    if (!t) { t = { n: 0, by: new Map() }; tally.set(a.domain, t); }
    t.n++;
    for (const cc of a.ccs) t.by.set(cc, (t.by.get(cc) || 0) + 1);
  }
  const homes = new Map();
  for (const [domain, t] of tally) {
    const iso2 = tldCountry(domain);
    const fromTld = iso2 ? iso2ToFips(iso2) : null;
    if (fromTld) { homes.set(domain, fromTld); continue; }
    if (t.n < minArticles) continue;
    let best = null, bestN = 0;
    for (const [cc, n] of t.by) if (n > bestN) { best = cc; bestN = n; }
    if (best && bestN / t.n >= minShare) homes.set(domain, best);
  }
  return homes;
}

/**
 * Content farms (e.g. Big News Network: laosnews.net, tennesseedaily.com…)
 * have no real home; a learned home for a member is noise. If a network's
 * non-ccTLD members disagree about home, clear the learned homes.
 */
export function reconcileNetworkHomes(networks, homes, { minAgree = 0.6 } = {}) {
  for (const members of networks.values()) {
    const learned = members.filter((d) => !tldCountry(d));
    if (learned.length < 3) continue;
    const tally = new Map();
    for (const d of learned) {
      const h = homes.get(d);
      if (h) tally.set(h, (tally.get(h) || 0) + 1);
    }
    let best = null, bestN = 0;
    for (const [h, n] of tally) if (n > bestN) { best = h; bestN = n; }
    const agreed = best && bestN / learned.length >= minAgree;
    for (const d of learned) {
      if (agreed) homes.set(d, best);
      else homes.delete(d);
    }
  }
}

/* ---------- store-bound model, recomputed at most once per minute ---------- */

let model = { networkOf: new Map(), networks: new Map(), homes: new Map(), generation: -1, builtAt: 0, ms: 0 };
let iso2Fips = null;

function iso2ToFips(iso2) {
  if (!iso2Fips) {
    iso2Fips = new Map();
    for (const m of countries.values()) {
      const code = m.fips || m.fipsCodes?.[0];
      if (m.iso2 && code) iso2Fips.set(m.iso2.toUpperCase(), code);
    }
  }
  return iso2Fips.get(iso2) || null;
}

export function getOutletModel(now = Date.now()) {
  const stale = model.generation !== store.generation;
  const due = model.generation === -1 || (stale && (now - model.builtAt > 60000 || !store.backfill.active));
  if (stale && due && store.articles.size) {
    const t0 = Date.now();
    const arts = store.articles.values();
    const { networkOf, networks } = detectNetworks(arts);
    const homes = inferHomes(store.articles.values(), iso2ToFips);
    reconcileNetworkHomes(networks, homes);
    model = { networkOf, networks, homes, generation: store.generation, builtAt: now, ms: Date.now() - t0 };
  }
  return model;
}

export const networkIdOf = (m, domain) => m.networkOf.get(domain) || domain;
