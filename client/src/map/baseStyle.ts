import type { StyleSpecification } from 'maplibre-gl';

/**
 * Atlas Wire basemap: OpenFreeMap's "dark" vector style (OpenStreetMap data,
 * no API key, free for anyone). We fetch the style JSON and tune it for the
 * chartroom palette, then drop built-in country/state labels because the app
 * renders its own live region labels.
 */
const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';

const removedLabelIds = new Set([
  'place_country_major', 'place_country_minor', 'place_country_other', 'place_state',
]);

let stylePromise: Promise<StyleSpecification | string> | null = null;

export function loadBaseStyle(): Promise<StyleSpecification | string> {
  if (!stylePromise) {
    stylePromise = fetch(STYLE_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<StyleSpecification>;
      })
      .then((style) => {
        style.layers = (style.layers || []).filter((l) => !removedLabelIds.has(l.id));
        for (const layer of style.layers) {
          if (layer.id === 'background' && layer.type === 'background') {
            layer.paint = { ...(layer.paint || {}), 'background-color': '#07101c' };
          }
          if (layer.id === 'water' && layer.type === 'fill') {
            layer.paint = { ...(layer.paint || {}), 'fill-color': '#0c1c30' };
          }
          if (layer.id === 'landcover_wood' && layer.type === 'fill') {
            layer.paint = { ...(layer.paint || {}), 'fill-color': '#0d1d31' };
          }
        }
        return style;
      })
      .catch(() => STYLE_URL); // MapLibre can load the remote style directly as a fallback
  }
  return stylePromise;
}

export const HEAT_EXPONENT = 0.3;

export const HEAT_STOPS: [number, string][] = [
  [0, '#13253f'],
  [0.2, '#173552'],
  [0.4, '#1d5f7b'],
  [0.56, '#2b8795'],
  [0.64, '#4cb3a6'],
  [0.72, '#f5b841'],
  [0.86, '#f59b3b'],
  [1, '#f2603c'],
];

export const heatColor: any = [
  'interpolate',
  ['linear'],
  ['coalesce', ['get', 'heat'], 0],
  ...HEAT_STOPS.flat(),
];

export const EMPTY_FC: any = { type: 'FeatureCollection', features: [] };

export const MAP_ATTRIBUTION = {
  news: { label: 'GDELT', href: 'https://www.gdeltproject.org/' },
  map: [
    { label: 'OpenFreeMap', href: 'https://openfreemap.org/' },
    { label: 'OpenStreetMap', href: 'https://www.openstreetmap.org/copyright' },
  ],
  boundaries: { label: 'geoBoundaries', href: 'https://www.geoboundaries.org/' },
};
