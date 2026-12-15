import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { fetchBuffer, log, boundsOfGeometry } from '../util.js';
import { simplifyGeometry } from './simplify.js';

/** iso3 -> country metadata */
export const countries = new Map();
/** GDELT FIPS country code -> iso3 */
export const fipsToIso3 = new Map();

let countriesGeoJSON = null; // client-ready world countries (50m, simplified for world zoom)

const WORLD_SIMPLIFY_DEG = 0.05;

// Known GDELT FIPS codes that Natural Earth leaves as -99
const FIPS_OVERRIDES = {
  KV: 'KOS', // Kosovo
  SL: 'SOL', // Somaliland
  SX: 'SOL',
};

// Short, reader-friendly country names (Natural Earth's NAME field uses
// abbreviations, NAME_EN uses formal names).
const SHORT_NAMES = {
  USA: 'United States', GBR: 'United Kingdom', COD: 'DR Congo', CAF: 'Central African Republic',
  DOM: 'Dominican Republic', GNQ: 'Equatorial Guinea', SSD: 'South Sudan', BIH: 'Bosnia and Herzegovina',
  SLB: 'Solomon Islands', CZE: 'Czechia', TZA: 'Tanzania', BOL: 'Bolivia', VEN: 'Venezuela',
  IRN: 'Iran', LAO: 'Laos', SYR: 'Syria', VNM: 'Vietnam', MDA: 'Moldova', TUR: 'Türkiye',
  BRN: 'Brunei', SWZ: 'Eswatini', MKD: 'North Macedonia', CIV: 'Côte d’Ivoire', CPV: 'Cabo Verde',
  STP: 'São Tomé and Príncipe', TLS: 'Timor-Leste', FSM: 'Micronesia', VAT: 'Vatican City',
  RUS: 'Russia', KOR: 'South Korea', PRK: 'North Korea', ARE: 'United Arab Emirates',
};

export async function ensureDataFiles() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.boundariesDir, { recursive: true });
  const p = path.join(config.dataDir, 'ne_50m_admin_0_countries.geojson');
  if (!fs.existsSync(p) || fs.statSync(p).size < 10000) {
    log('downloading Natural Earth countries ...');
    const buf = await fetchBuffer(config.ne.countries50m, {}, 120000);
    fs.writeFileSync(p, buf);
  }
}

export function loadCountries() {
  const raw50 = JSON.parse(
    fs.readFileSync(path.join(config.dataDir, 'ne_50m_admin_0_countries.geojson'), 'utf8'),
  );

  const clientFeatures = [];
  for (const f of raw50.features) {
    const p = f.properties;
    const iso3 = p.ADM0_A3 && p.ADM0_A3 !== '-99' ? p.ADM0_A3 : p.ISO_A3_EH;
    if (!iso3 || iso3 === '-99') continue;
    const fips = p.FIPS_10 && p.FIPS_10 !== '-99' ? String(p.FIPS_10) : null;
    const name = SHORT_NAMES[iso3] || p.NAME || p.NAME_EN || p.ADMIN;
    let continent = p.CONTINENT || 'Other';
    // Natural Earth puts some island nations in "Seven seas (open ocean)" —
    // fold them into their UN region so every country belongs to a continent.
    if (continent === 'Seven seas (open ocean)') continent = p.REGION_UN || 'Oceania';
    const bounds = boundsOfGeometry(f.geometry);
    const centroid =
      Number.isFinite(p.LABEL_X) && Number.isFinite(p.LABEL_Y)
        ? [p.LABEL_X, p.LABEL_Y]
        : [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
    const iso2 =
      p.ISO_A2_EH && p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH
        : p.ISO_A2 && p.ISO_A2 !== '-99' ? p.ISO_A2 : null;
    const meta = {
      iso3, name, fips, iso2, continent,
      pop: p.POP_EST || 0,
      centroid, bounds,
    };
    countries.set(iso3, meta);
    if (fips) fipsToIso3.set(fips, iso3);
    clientFeatures.push({
      type: 'Feature',
      properties: { id: iso3, name },
      geometry: simplifyGeometry(f.geometry, WORLD_SIMPLIFY_DEG),
    });
  }
  for (const [fips, iso3] of Object.entries(FIPS_OVERRIDES)) {
    if (!fipsToIso3.has(fips) && countries.has(iso3)) fipsToIso3.set(fips, iso3);
  }
  // A country can own several GDELT FIPS codes (e.g. Kosovo: KV, Somaliland: SL + SX).
  for (const m of countries.values()) m.fipsCodes = [];
  for (const [fips, iso3] of fipsToIso3) {
    const m = countries.get(iso3);
    if (m) m.fipsCodes.push(fips);
  }

  countriesGeoJSON = { type: 'FeatureCollection', features: clientFeatures };
  log(`geo: ${countries.size} countries, ${fipsToIso3.size} FIPS mappings`);
}

export function getCountriesGeoJSON() { return countriesGeoJSON; }

export function countryByFips(fips) {
  const iso3 = fipsToIso3.get(fips);
  return iso3 ? countries.get(iso3) : undefined;
}
