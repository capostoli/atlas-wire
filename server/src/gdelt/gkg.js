/** Parser for GDELT GKG 2.0 records (27 tab-delimited fields).
 *  Fields used:
 *   [1] DATE (YYYYMMDDHHMMSS)      [3] SourceCommonName (domain)
 *   [4] DocumentIdentifier (URL)   [8] V2Themes ("THEME,charOffset;...")
 *  [10] V2Locations ("Type#Name#CountryCode#ADM1Code#ADM2Code#Lat#Lon#...")
 *  [15] V2Tone (comma list, first = tone)   [18] SharingImage   [20] SocialImage
 *  [25] TranslationInfo ("srclc:hrv;eng:GT-HRV 1.0")
 *
 *  Location types: 1=country 2=ADM1 3=city 4=landmark 5=water body.
 *  GDELT lists one entry per mention, so the same place repeats many times.
 *  We collapse identical places into one location with a mention count — this
 *  keeps articles small (and stops repetition from inflating rankings).
 */

const MAX_UNIQUE_LOCATIONS = 40;
const MAX_THEMES = 16;

function parseDate(s) {
  if (!s || s.length < 14) return Date.now();
  const y = +s.slice(0, 4), mo = +s.slice(4, 6) - 1, d = +s.slice(6, 8);
  const h = +s.slice(8, 10), mi = +s.slice(10, 12), se = +s.slice(12, 14);
  const t = Date.UTC(y, mo, d, h, mi, se);
  return Number.isFinite(t) ? t : Date.now();
}

function parseLocations(field) {
  if (!field) return [];
  const out = [];
  const index = new Map();
  for (const entry of field.split(';')) {
    if (!entry) continue;
    const p = entry.split('#');
    if (p.length < 7) continue;
    const lat = parseFloat(p[5]);
    const lon = parseFloat(p[6]);
    const cc = p[2];
    if (!cc || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (lat === 0 && lon === 0) continue;
    const name = (p[1] || '').replace(/^-+/, '').replace(/\s+/g, ' ').trim();
    const adm1 = p[3] || '';
    const key = `${p[0]}|${cc}|${adm1}|${lat.toFixed(3)}|${lon.toFixed(3)}|${name.toLowerCase()}`;
    const prev = index.get(key);
    if (prev) {
      prev.n++;
      continue;
    }
    if (out.length >= MAX_UNIQUE_LOCATIONS) continue;
    const loc = {
      t: parseInt(p[0], 10) || 0,
      name, cc, adm1, lat, lon,
      n: 1,
    };
    index.set(key, loc);
    out.push(loc);
  }
  return out;
}

function parseThemes(field) {
  if (!field) return [];
  const set = new Set();
  for (const entry of field.split(';')) {
    const theme = entry.split(',')[0].trim();
    if (theme) set.add(theme);
    if (set.size >= MAX_THEMES) break;
  }
  return [...set];
}

function parseLang(field) {
  if (!field) return 'eng';
  const m = /srclc:([a-z]{2,3})/i.exec(field);
  return m ? m[1].toLowerCase() : 'eng';
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./i, '').toLowerCase(); } catch { return ''; }
}

const TRACKING_PARAM = /^(?:utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|igshid|ref|ref_src|s_cid)$/i;

/** Drop fragments + tracking params so the same article ingested twice is one record. */
export function canonicalUrl(raw) {
  try {
    const u = new URL(String(raw).trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAM.test(key)) u.searchParams.delete(key);
    }
    return u.href;
  } catch {
    return null;
  }
}

function httpImage(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

export function parseGkg(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    const f = line.split('\t');
    if (f.length < 21) continue;
    const url = canonicalUrl(f[4]);
    if (!url) continue;
    const locs = parseLocations(f[10]);
    if (!locs.length) continue; // ungeolocated articles can't be mapped
    const ccs = new Set();
    let nMentions = 0;
    for (const l of locs) {
      ccs.add(l.cc);
      nMentions += l.n;
    }
    const tone = f[15] ? parseFloat(f[15].split(',')[0]) : 0;
    const domain = (f[3] || hostOf(url)).replace(/^www\./i, '').toLowerCase();
    out.push({
      url,
      domain,
      date: parseDate(f[1]),
      tone: Number.isFinite(tone) ? tone : 0,
      image: httpImage(f[20]) || httpImage(f[18]),
      lang: parseLang(f[25]),
      locs, ccs,
      nLocs: locs.length,
      nMentions,
      themes: parseThemes(f[8]),
      title: null,
      titleState: 'slug',
    });
  }
  return out;
}
