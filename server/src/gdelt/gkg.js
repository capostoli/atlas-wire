/** Parser for GDELT GKG 2.0 tab-delimited records (27 fields).
 *  Fields used:
 *   [1] DATE (YYYYMMDDHHMMSS)      [3] SourceCommonName (domain)
 *   [4] DocumentIdentifier (URL)   [8] V2Themes
 *  [10] V2Locations                [15] V2Tone
 *  [18] SharingImage               [20] SocialImage
 *  [25] TranslationInfo
 *
 *  V2Locations entry: Type#Name#CountryCode#ADM1Code#ADM2Code#Lat#Lon#FeatureCode#CharOffset
 *  Location types: 1=country 2=ADM1 3=city 4=landmark 5=water body
 */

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
  for (const entry of field.split(';')) {
    if (!entry) continue;
    const p = entry.split('#');
    if (p.length < 7) continue;
    const lat = parseFloat(p[5]);
    const lon = parseFloat(p[6]);
    const cc = p[2];
    if (!cc || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (lat === 0 && lon === 0) continue;
    out.push({
      t: parseInt(p[0], 10) || 0,
      name: (p[1] || '').replace(/^-+/, '').trim(),
      cc,
      adm1: p[3] || '',
      lat, lon,
    });
    if (out.length >= 80) break; // bound per-article memory
  }
  return out;
}

function parseThemes(field) {
  if (!field) return [];
  const set = new Set();
  for (const entry of field.split(';')) {
    const theme = entry.split('#')[0];
    if (theme) set.add(theme);
    if (set.size >= 12) break;
  }
  return [...set];
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export function parseGkg(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    const f = line.split('\t');
    if (f.length < 21) continue;
    const url = f[4];
    if (!url || !/^https?:\/\//.test(url)) continue;
    const locs = parseLocations(f[10]);
    if (!locs.length) continue; // ungeolocated articles can't be mapped
    const ccs = new Set();
    const adm1s = new Set();
    for (const l of locs) {
      ccs.add(l.cc);
      if (l.adm1) adm1s.add(`${l.cc}:${l.adm1}`);
    }
    const tone = f[15] ? parseFloat(f[15].split(',')[0]) : 0;
    out.push({
      url,
      domain: f[3] || hostOf(url),
      date: parseDate(f[1]),
      tone: Number.isFinite(tone) ? tone : 0,
      image: f[20] || f[18] || '',
      lang: f[25] ? f[25].split('#')[0] || 'eng' : 'eng',
      locs, ccs, adm1s,
      nLocs: locs.length,
      themes: parseThemes(f[8]),
      title: null,
      titleState: 'slug',
    });
  }
  return out;
}
