import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { fetchBuffer, log, boundsOfGeometry, unionBounds } from '../util.js';

/** iso3 -> country metadata */
export const countries = new Map();
/** GDELT FIPS country code -> iso3 */
export const fipsToIso3 = new Map();
/** continent name -> { name, countries: [iso3], bounds, centroid } */
export const continents = new Map();

let countriesGeoJSON = null; // client-ready 50m countries
let continentsGeoJSON = null; // dissolved-by-grouping continent multipolygons

// Known GDELT FIPS codes that Natural Earth leaves as -99
const FIPS_OVERRIDES = {
  KV: 'KOS', // Kosovo
  SL: 'SOL', // Somaliland
  SX: 'SOL',
};

export async function ensureDataFiles() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.boundariesDir, { recursive: true });
  const files = [
    ['ne_50m_admin_0_countries.geojson', config.ne.countries50m],
    ['ne_110m_admin_0_countries.geojson', config.ne.countries110m],
  ];
  for (const [name, url] of files) {
    const p = path.join(config.dataDir, name);
    if (!fs.existsSync(p) || fs.statSync(p).size < 10000) {
      log(`downloading ${name} ...`);
      const buf = await fetchBuffer(url, {}, 120000);
      fs.writeFileSync(p, buf);
    }
  }
}

export function loadCountries() {
  const raw50 = JSON.parse(
    fs.readFileSync(path.join(config.dataDir, 'ne_50m_admin_0_countries.geojson'), 'utf8'),
  );
  const raw110 = JSON.parse(
    fs.readFileSync(path.join(config.dataDir, 'ne_110m_admin_0_countries.geojson'), 'utf8'),
  );

  const clientFeatures = [];
  for (const f of raw50.features) {
    const p = f.properties;
    const iso3 = p.ADM0_A3 && p.ADM0_A3 !== '-99' ? p.ADM0_A3 : p.ISO_A3_EH;
    if (!iso3 || iso3 === '-99') continue;
    const fips = p.FIPS_10 && p.FIPS_10 !== '-99' ? String(p.FIPS_10) : null;
    const name = p.NAME_EN || p.NAME || p.ADMIN;
    let continent = p.CONTINENT || 'Other';
    // Natural Earth puts some island nations in "Seven seas (open ocean)" —
    // fold them into their UN region so every country belongs to a continent.
    if (continent === 'Seven seas (open ocean)') continent = p.REGION_UN || 'Oceania';
    const bounds = boundsOfGeometry(f.geometry);
    const centroid =
      Number.isFinite(p.LABEL_X) && Number.isFinite(p.LABEL_Y)
        ? [p.LABEL_X, p.LABEL_Y]
        : [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
    const meta = {
      iso3, name, fips, continent,
      iso2: p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH : null,
      pop: p.POP_EST || 0,
      centroid, bounds,
    };
    countries.set(iso3, meta);
    if (fips) fipsToIso3.set(fips, iso3);
    clientFeatures.push({
      type: 'Feature',
      properties: { id: iso3, name, continent, pop: meta.pop },
      geometry: f.geometry,
    });
  }
  for (const [fips, iso3] of Object.entries(FIPS_OVERRIDES)) {
    if (!fipsToIso3.has(fips) && countries.has(iso3)) fipsToIso3.set(fips, iso3);
  }

  countriesGeoJSON = { type: 'FeatureCollection', features: clientFeatures };

  // Continents: group low-res country polygons into one MultiPolygon per continent.
  const byContinent = new Map();
  for (const f of raw110.features) {
    let c = f.properties.CONTINENT || 'Other';
    if (c === 'Seven seas (open ocean)') c = f.properties.REGION_UN || 'Oceania';
    if (!byContinent.has(c)) byContinent.set(c, []);
    const g = f.geometry;
    if (g.type === 'Polygon') byContinent.get(c).push(g.coordinates);
    else if (g.type === 'MultiPolygon') byContinent.get(c).push(...g.coordinates);
  }
  const continentFeatures = [];
  for (const [name, polys] of byContinent) {
    const memberIso3 = [...countries.values()].filter((m) => m.continent === name).map((m) => m.iso3);
    if (!memberIso3.length) continue; // skip "Seven seas (open ocean)" etc.
    const members = memberIso3.map((i) => countries.get(i));
    const bounds = unionBounds(members.map((m) => m.bounds));
    // population-weighted label centroid
    let wx = 0, wy = 0, wsum = 0;
    for (const m of members) {
      const w = Math.sqrt(Math.max(m.pop, 1000));
      wx += m.centroid[0] * w; wy += m.centroid[1] * w; wsum += w;
    }
    const centroid = wsum ? [wx / wsum, wy / wsum] : [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
    continents.set(name, { name, countries: memberIso3, bounds, centroid });
    continentFeatures.push({
      type: 'Feature',
      properties: { id: name, name },
      geometry: { type: 'MultiPolygon', coordinates: polys },
    });
  }
  continentsGeoJSON = { type: 'FeatureCollection', features: continentFeatures };
  log(`geo: ${countries.size} countries, ${continents.size} continents, ${fipsToIso3.size} FIPS mappings`);
}

export function getCountriesGeoJSON() { return countriesGeoJSON; }
export function getContinentsGeoJSON() { return continentsGeoJSON; }

export function countryByFips(fips) {
  const iso3 = fipsToIso3.get(fips);
  return iso3 ? countries.get(iso3) : undefined;
}

export function continentOfFips(fips) {
  return countryByFips(fips)?.continent;
}
