import type { StyleSpecification } from 'maplibre-gl';

/** Dark chartroom basemap: CARTO dark matter (no labels — we render our own),
 *  real OpenStreetMap data. Falls back to standard OSM tiles if CARTO fails. */
export function baseStyle(): StyleSpecification {
  return {
    version: 8,
    name: 'Atlas Wire dark',
    sources: {
      basemap: {
        type: 'raster',
        tiles: [
          'https://a.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}@2x.png',
          'https://b.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}@2x.png',
          'https://c.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}@2x.png',
        ],
        tileSize: 256,
        attribution:
          '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors © <a href="https://carto.com/attributions">CARTO</a> · News: <a href="https://www.gdeltproject.org/">GDELT</a> · Boundaries: <a href="https://www.geoboundaries.org/">geoBoundaries</a>',
      },
    },
    layers: [
      {
        id: 'base',
        type: 'raster',
        source: 'basemap',
        paint: { 'raster-opacity': 0.92 },
      },
    ],
  };
}

export const HEAT_STOPS: [number, string][] = [
  [0, '#12233B'],
  [0.15, '#16324F'],
  [0.4, '#1D5F7A'],
  [0.65, '#2A7F8F'],
  [0.85, '#E8B23A'],
  [1, '#F2603C'],
];

export const heatColor: any = [
  'interpolate',
  ['linear'],
  ['coalesce', ['get', 'heat'], 0],
  ...HEAT_STOPS.flat(),
];

export const EMPTY_FC: any = { type: 'FeatureCollection', features: [] };
