export type Level = 'global' | 'country' | 'admin1';

export type BBox = [number, number, number, number];

export interface Article {
  url: string;
  title: string | null;
  titleState: 'resolved' | 'slug' | 'pending';
  domain: string;
  image: string | null;
  tone: number;
  date: number;
  ageHours: number;
  lang: string;
  /** Independent newsrooms covering this story (syndication networks collapsed). */
  sources: number;
  /** Distinct domains, including syndicated reprints. */
  outlets?: number;
  /** Newsrooms based in the region itself. */
  domestic?: number;
  /** "Also reported by" — one link per other newsroom (lead stories only). */
  related?: RelatedLink[];
  /** Location mentions in the region across the cluster. */
  mentions: number;
  totalLocations: number;
  countries: number;
  score: number;
  themes: string[];
}

export interface RelatedLink {
  url: string;
  domain: string;
  title: string | null;
  lang: string;
  date: number;
}

/** Coverage over the rolling window in equal buckets, oldest first. */
export interface TrendFields {
  trend?: number[] | null;
  /** Recent share of coverage vs its usual share (1 = normal). */
  surge?: number | null;
  trendStep?: number;
  trendEnd?: number;
}

export interface ChildRegion extends TrendFields {
  id: string;
  name: string;
  count: number;
  centroid: [number, number];
  bounds: BBox;
  top?: Article | null;
  iso2?: string | null;
  continent?: string;
}

export interface CityPoint {
  name: string;
  lat: number;
  lon: number;
  count: number;
  top: { url: string; title?: string | null; domain: string } | null;
}

interface RegionBase {
  level: Level;
  name: string;
  count: number;
  articles: Article[];
  windowHours?: number;
  updatedAt?: number;
}

export interface GlobalResponse extends RegionBase, TrendFields {
  level: 'global';
  regions: ChildRegion[];
  countriesCovered?: number;
}

export interface CountryResponse extends RegionBase, TrendFields {
  level: 'country';
  id: string;
  iso2: string | null;
  continent: string;
  admin1Available: boolean;
  children: ChildRegion[];
  points: CityPoint[];
  bounds: BBox;
  centroid: [number, number];
}

export interface Admin1Response extends RegionBase {
  level: 'admin1';
  id: string;
  country: string;
  countryName: string;
  points: CityPoint[];
  bounds: BBox;
  centroid: [number, number];
}

export type RegionResponse = GlobalResponse | CountryResponse | Admin1Response;

export type View =
  | { level: 'global' }
  | { level: 'country'; id: string; name: string; iso2?: string | null; continent?: string }
  | { level: 'admin1'; id: string; name: string; country: string; countryName: string };

export interface CountryIndexItem {
  id: string;
  name: string;
  iso2: string | null;
  continent: string;
  count: number;
  centroid: [number, number];
}

export interface CountriesIndex {
  countries: CountryIndexItem[];
  total: number;
  windowHours: number;
}

export type MapMetric = 'volume' | 'surge';

export interface Status {
  ready: boolean;
  /** Static (GitHub Pages) snapshot: when it was exported. */
  snapshot?: boolean;
  exportedAt?: number;
  articles: number;
  countries: number;
  lastFileTs: string | null;
  lastTranslatedFileTs: string | null;
  filesLoaded: number;
  translationFilesLoaded: number;
  windowHours: number;
  backfill: { done: number; total: number; active: boolean };
  generation: number;
  sources: { gdelt: boolean; usgs: boolean; eonet: boolean };
  serverTime: number;
}

export interface NaturalEvent {
  id: string;
  title: string;
  category: string;
  date: string;
  lon: number;
  lat: number;
  magnitude: number | null;
  magnitudeUnit: string | null;
  source: string | null;
  link: string | null;
}

/* Minimal GeoJSON shapes (avoids an extra types dependency) */
export interface GeoFeature {
  type: 'Feature';
  properties: Record<string, any>;
  geometry: { type: string; coordinates: any };
}
export interface FeatureCollection {
  type: 'FeatureCollection';
  features: GeoFeature[];
}
