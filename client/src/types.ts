export type Level = 'global' | 'continent' | 'country' | 'admin1';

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
  bounds?: BBox;
  centroid?: [number, number];
}

export interface GlobalResponse extends RegionBase {
  level: 'global';
  regions: ChildRegion[];
}
export interface ContinentResponse extends RegionBase {
  level: 'continent';
  id: string;
  children: ChildRegion[];
}
export interface CountryResponse extends RegionBase {
  level: 'country';
  id: string;
  continent: string;
  admin1Available: boolean;
  children: ChildRegion[];
  points: CityPoint[];
}
export interface Admin1Response extends RegionBase {
  level: 'admin1';
  id: string;
  country: string;
  countryName: string;
  points: CityPoint[];
}

export type RegionResponse =
  | GlobalResponse
  | ContinentResponse
  | CountryResponse
  | Admin1Response;

export type View =
  | { level: 'global' }
  | { level: 'continent'; id: string; name: string }
  | { level: 'country'; id: string; name: string }
  | { level: 'admin1'; id: string; name: string; country: string; countryName: string };

export interface Status {
  ready: boolean;
  articles: number;
  countries: number;
  lastFileTs: string | null;
  filesLoaded: number;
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
