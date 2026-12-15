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
  /** Distinct outlets covering this story cluster in the region. */
  sources: number;
  /** Location mentions in the region across the cluster. */
  mentions: number;
  totalLocations: number;
  countries: number;
  score: number;
  themes: string[];
}

export interface ChildRegion {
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

export interface GlobalResponse extends RegionBase {
  level: 'global';
  regions: ChildRegion[];
  countriesCovered?: number;
}

export interface CountryResponse extends RegionBase {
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

export interface Status {
  ready: boolean;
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
