import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { EMPTY_FC, heatColor, loadBaseStyle, MAP_ATTRIBUTION } from './baseStyle';
import { esc, formatCount } from '../api';
import type { BBox, CityPoint, FeatureCollection, Level, NaturalEvent } from '../types';

interface Props {
  level: Level;
  regionsFC: FeatureCollection | null;
  points: CityPoint[];
  fitBounds: BBox | null;
  maxZoom: number;
  onDrill: (id: string) => void;
  titleMapRef: RefObject<Record<string, string>>;
  quakes: any | null;
  events: NaturalEvent[];
  showQuakes: boolean;
  showEvents: boolean;
}

interface MarkerEntry {
  marker: maplibregl.Marker;
  el: HTMLButtonElement;
  lngLat: [number, number];
  priority: number;
}

const EVENT_COLORS: Record<string, string> = {
  Wildfires: '#F2603C',
  'Severe Storms': '#5AA7E8',
  Volcanoes: '#E8B23A',
  Floods: '#3FB6A8',
  Earthquakes: '#C86DD7',
  Drought: '#D9A05B',
  'Snow/Extreme Cold': '#9FC5E8',
  Manmade: '#8B98A5',
};

const EVENT_COLOR_EXPR: any = [
  'match', ['get', 'category'],
  'Wildfires', EVENT_COLORS.Wildfires,
  'Severe Storms', EVENT_COLORS['Severe Storms'],
  'Volcanoes', EVENT_COLORS.Volcanoes,
  'Floods', EVENT_COLORS.Floods,
  'Drought', EVENT_COLORS.Drought,
  'Earthquakes', EVENT_COLORS.Earthquakes,
  '#8B98A5',
];

const LEVEL_LABEL: Record<Level, string> = {
  global: 'world map. Countries are shaded by live story volume. Select a country or press slash to search.',
  country: 'country map. States and provinces are shaded by live story volume.',
  admin1: 'regional map with city-level news activity.',
};

function MapView({
  level, regionsFC, points, fitBounds, maxZoom, onDrill, titleMapRef,
  quakes, events, showQuakes, showEvents,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<MarkerEntry[]>([]);
  const hoveredRef = useRef<string | null>(null);
  const drillRef = useRef(onDrill);
  drillRef.current = onDrill;
  const titleMap = titleMapRef;
  const declutterRef = useRef<() => void>(() => {});
  const fitRef = useRef<{ bounds: BBox | null; maxZoom: number }>({ bounds: null, maxZoom });
  fitRef.current = { bounds: fitBounds, maxZoom };
  const [ready, setReady] = useState(false);

  const showTooltip = (html: string, x: number, y: number) => {
    const tt = tooltipRef.current;
    if (!tt) return;
    tt.innerHTML = html;
    tt.classList.add('show');
    const narrow = window.innerWidth <= 900;
    const rightLimit = narrow ? window.innerWidth - 8 : Math.max(320, window.innerWidth - 448);
    const bottomLimit = narrow ? window.innerHeight * 0.54 : window.innerHeight - 8;
    const tw = tt.offsetWidth || 280;
    const th = tt.offsetHeight || 96;
    let left = x + 18;
    if (left + tw > rightLimit) left = x - tw - 18;
    left = Math.max(10, Math.min(left, rightLimit - tw));
    let top = y + 18;
    if (top + th > bottomLimit) top = y - th - 14;
    top = Math.max(narrow ? 64 : 72, top);
    tt.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  };

  const hideTooltip = () => tooltipRef.current?.classList.remove('show');

  const fitTo = (bounds: BBox, max: number, duration: number) => {
    const map = mapRef.current;
    if (!map) return;
    const narrow = window.innerWidth <= 900;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.fitBounds(bounds as any, {
      padding: narrow
        ? { top: 76, bottom: Math.round(window.innerHeight * 0.48), left: 16, right: 16 }
        : { top: 98, bottom: 92, left: 68, right: 460 },
      duration: reduced ? 0 : duration,
      maxZoom: max,
    });
  };

  /* ---- init once ---- */
  useEffect(() => {
    let cancelled = false;
    let map: maplibregl.Map | null = null;

    loadBaseStyle().then((style) => {
      if (cancelled || !containerRef.current) return;
      map = new maplibregl.Map({
        container: containerRef.current,
        style: style as any,
        center: [12, 22],
        zoom: 1.35,
        minZoom: 0.9,
        maxZoom: 13,
        attributionControl: false,
        fadeDuration: 150,
      });
      mapRef.current = map;

      map.on('load', () => {
        if (cancelled || !map) return;
        const m = map;
        // Sit our fills + borders above the basemap's land/roads but below its text labels.
        const layers = m.getStyle()?.layers || [];
        const firstSymbol = layers.find((l) => l.type === 'symbol')?.id;
        const before = firstSymbol && m.getLayer(firstSymbol) ? firstSymbol : undefined;

        m.addSource('regions', { type: 'geojson', data: EMPTY_FC, promoteId: 'id' });
        m.addLayer({
          id: 'regions-fill',
          type: 'fill',
          source: 'regions',
          paint: {
            'fill-color': heatColor,
            'fill-opacity': [
              'case',
              ['boolean', ['feature-state', 'hover'], false], 0.9,
              ['==', ['get', 'count'], 0], 0.42,
              0.64,
            ],
          } as any,
        } as any, before);
        m.addLayer({
          id: 'regions-line',
          type: 'line',
          source: 'regions',
          paint: {
            'line-color': ['case', ['boolean', ['feature-state', 'hover'], false], '#ffd36b', '#2b4a6b'] as any,
            'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 1.8, 0.7] as any,
            'line-opacity': 0.95,
          },
          layout: { 'line-join': 'round', 'line-cap': 'round' },
        } as any, before);

        m.addSource('points', { type: 'geojson', data: EMPTY_FC });
        m.addLayer({
          id: 'points-halo',
          type: 'circle',
          source: 'points',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 1, 8, 10, 12, 60, 18, 300, 26] as any,
            'circle-color': '#F5B841',
            'circle-opacity': 0.14,
          },
        } as any);
        m.addLayer({
          id: 'points-circles',
          type: 'circle',
          source: 'points',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 1, 3.2, 10, 5.2, 60, 8, 300, 12] as any,
            'circle-color': '#F5B841',
            'circle-opacity': 0.86,
            'circle-stroke-color': '#07101d',
            'circle-stroke-width': 1.2,
          },
        } as any);

        m.addSource('quakes', { type: 'geojson', data: EMPTY_FC });
        m.addLayer({
          id: 'quakes-circles',
          type: 'circle',
          source: 'quakes',
          layout: { visibility: 'none' },
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['coalesce', ['get', 'mag'], 2.5], 2.5, 3.5, 5, 8, 8, 17] as any,
            'circle-color': '#F2603C',
            'circle-opacity': 0.5,
            'circle-stroke-color': '#FFB4A0',
            'circle-stroke-width': 0.8,
          },
        } as any);

        m.addSource('events', { type: 'geojson', data: EMPTY_FC });
        m.addLayer({
          id: 'events-circles',
          type: 'circle',
          source: 'events',
          layout: { visibility: 'none' },
          paint: {
            'circle-radius': 6,
            'circle-color': EVENT_COLOR_EXPR,
            'circle-opacity': 0.85,
            'circle-stroke-color': '#07101d',
            'circle-stroke-width': 1.4,
          },
        } as any);

        /* ---- region hover + click ---- */
        m.on('mousemove', 'regions-fill', (e) => {
          const f = e.features?.[0];
          if (!f) return;
          const p = f.properties || {};
          const id = String(p.id ?? '');
          if (hoveredRef.current !== id) {
            if (hoveredRef.current) m.setFeatureState({ source: 'regions', id: hoveredRef.current }, { hover: false });
            hoveredRef.current = id;
            if (id) m.setFeatureState({ source: 'regions', id }, { hover: true });
          }
          const count = Number(p.count) || 0;
          const canDrill = Boolean(p.drill);
          const title = p.topUrl ? (titleMap.current[String(p.topUrl)] || p.topTitle || '') : '';
          const surgeV = p.surge == null || p.surge === 'null' ? null : Number(p.surge);
          const surgeText = surgeV != null && Number.isFinite(surgeV)
            ? (surgeV >= 1.15 ? ` · <span class="tt-up">↑${surgeV.toFixed(1)}× usual</span>`
              : surgeV <= 0.8 ? ` · <span class="tt-down">↓${surgeV.toFixed(1)}×</span>` : '')
            : '';
          const meta = count > 0
            ? `${formatCount(count)} ${count === 1 ? 'story' : 'stories'} here${surgeText}`
            : 'No stories in this window';
          showTooltip(
            `<div class="tt-kicker">${esc(String(p.name || id))}</div>` +
            `<div class="tt-count">${meta}</div>` +
            (title
              ? `<div class="tt-top">${esc(String(title))}</div>`
              : `<div class="tt-quiet">${canDrill ? 'Be the first to look inside' : 'Quiet for now'}</div>`) +
            `<div class="tt-hint">${canDrill ? 'Click to open' : ''}</div>`,
            e.point.x, e.point.y,
          );
          m.getCanvas().style.cursor = canDrill ? 'pointer' : '';
        });
        m.on('mouseleave', 'regions-fill', () => {
          if (hoveredRef.current) m.setFeatureState({ source: 'regions', id: hoveredRef.current }, { hover: false });
          hoveredRef.current = null;
          hideTooltip();
          m.getCanvas().style.cursor = '';
        });
        m.on('click', 'regions-fill', (e) => {
          const f = e.features?.[0];
          if (!f || !f.properties?.drill) return;
          drillRef.current(String(f.properties.id));
        });

        /* ---- city points: hover + popup ---- */
        m.on('mousemove', 'points-circles', (e) => {
          const f = e.features?.[0];
          if (!f) return;
          const p = f.properties || {};
          const title = p.topUrl ? (titleMap.current[String(p.topUrl)] || p.topTitle || '') : '';
          showTooltip(
            `<div class="tt-kicker">${esc(String(p.name || 'Place'))}</div>` +
            `<div class="tt-count">${formatCount(Number(p.count) || 0)} mentions here</div>` +
            (title ? `<div class="tt-top">${esc(String(title))}</div>` : '') +
            `<div class="tt-hint">Click for the story</div>`,
            e.point.x, e.point.y,
          );
          m.getCanvas().style.cursor = 'pointer';
        });
        m.on('mouseleave', 'points-circles', () => {
          hideTooltip();
          m.getCanvas().style.cursor = '';
        });
        m.on('click', 'points-circles', (e) => {
          const f = e.features?.[0];
          if (!f) return;
          const p = f.properties as any;
          const title = p.topUrl ? (titleMap.current[String(p.topUrl)] || p.topTitle || p.topDomain || 'Read article') : '';
          const link = p.topUrl
            ? `<a class="pop-link" href="${esc(String(p.topUrl))}" target="_blank" rel="noopener noreferrer">${esc(String(title))} ↗</a>`
            : '';
          new maplibregl.Popup({ closeButton: true, offset: 14, maxWidth: '320px' })
            .setLngLat((f.geometry as any).coordinates)
            .setHTML(`<div class="pop"><div class="pop-name">${esc(String(p.name))}</div><div class="pop-meta">${formatCount(Number(p.count) || 0)} mentions · ${esc(String(p.topDomain || 'local'))}</div>${link}</div>`)
            .addTo(m);
        });

        /* ---- hazards: popups ---- */
        m.on('click', 'quakes-circles', (e) => {
          const f = e.features?.[0];
          if (!f) return;
          const p = f.properties as any;
          const when = p.time ? `${new Date(p.time).toUTCString().slice(17, 25)} UTC` : '';
          new maplibregl.Popup({ closeButton: true, offset: 14, maxWidth: '300px' })
            .setLngLat((f.geometry as any).coordinates)
            .setHTML(`<div class="pop"><div class="pop-name">M${esc(String(p.mag ?? '?'))} — ${esc(String(p.place || 'Earthquake'))}</div><div class="pop-meta">${when} · USGS</div>${p.url ? `<a class="pop-link" href="${esc(String(p.url))}" target="_blank" rel="noopener noreferrer">Details ↗</a>` : ''}</div>`)
            .addTo(m);
        });
        m.on('click', 'events-circles', (e) => {
          const f = e.features?.[0];
          if (!f) return;
          const p = f.properties as any;
          const link = p.source || p.link;
          new maplibregl.Popup({ closeButton: true, offset: 14, maxWidth: '300px' })
            .setLngLat((f.geometry as any).coordinates)
            .setHTML(`<div class="pop"><div class="pop-name">${esc(String(p.title || p.category))}</div><div class="pop-meta">${esc(String(p.category || 'Event'))} · NASA EONET</div>${link ? `<a class="pop-link" href="${esc(String(link))}" target="_blank" rel="noopener noreferrer">Source ↗</a>` : ''}</div>`)
            .addTo(m);
        });

        for (const layer of ['points-circles', 'quakes-circles', 'events-circles']) {
          m.on('mouseenter', layer, () => { m.getCanvas().style.cursor = 'pointer'; });
          m.on('mouseleave', layer, () => { m.getCanvas().style.cursor = ''; });
        }

        m.on('moveend', () => declutterRef.current());
        setReady(true);
      });
    });

    return () => {
      cancelled = true;
      if (map) { map.remove(); mapRef.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- screen-space label decluttering ---- */
  declutterRef.current = () => {
    const map = mapRef.current;
    if (!map) return;
    const narrow = window.innerWidth <= 900;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const panelX = width - 448;
    const items = [...markersRef.current].sort((a, b) => b.priority - a.priority);
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    for (const it of items) {
      const p = map.project(it.lngLat);
      const underPanel = narrow ? p.y > height * 0.54 || p.y < 66 : p.x > panelX || p.y < 68;
      if (p.x < 24 || p.x > width - 24 || p.y > height - 12 || underPanel) {
        it.el.style.visibility = 'hidden';
        continue;
      }
      const w = it.el.offsetWidth || 80;
      const h = it.el.offsetHeight || 26;
      const rect = { x: p.x - w / 2 - 5, y: p.y - h / 2 - 4, w: w + 10, h: h + 8 };
      const collides = placed.some(
        (r) => rect.x < r.x + r.w && rect.x + rect.w > r.x && rect.y < r.y + r.h && rect.y + rect.h > r.y,
      );
      it.el.style.visibility = collides ? 'hidden' : 'visible';
      if (!collides) placed.push(rect);
    }
  };

  /* ---- regions data + labels (never rebuilt on headline updates) ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource('regions') as maplibregl.GeoJSONSource | undefined)?.setData((regionsFC as any) ?? EMPTY_FC);

    for (const m of markersRef.current) m.marker.remove();
    markersRef.current = [];

    if (level !== 'admin1' && regionsFC) {
      const labels = regionsFC.features
        .filter((f) => Number(f.properties.count) > 0 && Array.isArray(f.properties.centroid))
        .sort((a, b) => Number(b.properties.count) - Number(a.properties.count))
        .slice(0, level === 'global' ? 46 : 40);
      for (const f of labels) {
        const p = f.properties;
        const centroid = p.centroid as [number, number];
        if (!Number.isFinite(centroid?.[0]) || !Number.isFinite(centroid?.[1])) continue;
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `map-label lvl-${level}`;
        el.style.visibility = 'hidden';
        el.setAttribute('aria-label', `${p.name}, ${formatCount(Number(p.count) || 0)} stories. Open region.`);
        const nameEl = document.createElement('span');
        nameEl.className = 'ml-name';
        nameEl.textContent = String(p.name || p.id);
        const countEl = document.createElement('span');
        countEl.className = 'ml-count';
        countEl.textContent = formatCount(Number(p.count) || 0);
        el.append(nameEl, countEl);
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (p.drill) drillRef.current(String(p.id));
        });
        const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat(centroid)
          .addTo(map);
        markersRef.current.push({ marker, el, lngLat: centroid, priority: Number(p.count) || 0 });
      }
    }
    requestAnimationFrame(() => declutterRef.current());
    return () => {
      for (const m of markersRef.current) m.marker.remove();
      markersRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, regionsFC, level]);

  /* ---- camera ---- */
  const boundsKey = fitBounds ? fitBounds.join(',') : '';
  useEffect(() => {
    if (!ready || !fitBounds) return;
    fitTo(fitBounds, maxZoom, 1200);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, boundsKey, maxZoom]);

  /* ---- city points ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const fc = {
      type: 'FeatureCollection',
      features: points.map((pt) => ({
        type: 'Feature',
        properties: {
          name: pt.name, count: pt.count,
          topUrl: pt.top?.url ?? '', topTitle: pt.top?.title ?? '', topDomain: pt.top?.domain ?? '',
        },
        geometry: { type: 'Point', coordinates: [pt.lon, pt.lat] },
      })),
    };
    (map.getSource('points') as maplibregl.GeoJSONSource | undefined)?.setData(fc as any);
  }, [ready, points]);

  /* ---- hazard layers ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource('quakes') as maplibregl.GeoJSONSource | undefined)?.setData(quakes ?? EMPTY_FC);
    map.setLayoutProperty('quakes-circles', 'visibility', showQuakes ? 'visible' : 'none');
  }, [ready, quakes, showQuakes]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const fc = {
      type: 'FeatureCollection',
      features: events.map((ev) => ({
        type: 'Feature',
        properties: { title: ev.title, category: ev.category, source: ev.source, link: ev.link },
        geometry: { type: 'Point', coordinates: [ev.lon, ev.lat] },
      })),
    };
    (map.getSource('events') as maplibregl.GeoJSONSource | undefined)?.setData(fc as any);
    map.setLayoutProperty('events-circles', 'visibility', showEvents ? 'visible' : 'none');
  }, [ready, events, showEvents]);

  const resetView = () => {
    const { bounds, maxZoom: max } = fitRef.current;
    if (bounds) fitTo(bounds, max, 900);
  };

  return (
    <div className="map-wrap">
      <div
        ref={containerRef}
        className="map-container"
        role="application"
        aria-label={LEVEL_LABEL[level]}
      />
      <div ref={tooltipRef} className="map-tooltip" role="tooltip" aria-hidden="true" />
      <div className="map-controls" role="group" aria-label="Map zoom">
        <button type="button" className="map-ctl" onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in" title="Zoom in">
          <svg viewBox="0 0 20 20" aria-hidden><path d="M10 4v12M4 10h12" /></svg>
        </button>
        <button type="button" className="map-ctl" onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out" title="Zoom out">
          <svg viewBox="0 0 20 20" aria-hidden><path d="M4 10h12" /></svg>
        </button>
        <button type="button" className="map-ctl" onClick={resetView} aria-label="Reset map view" title="Reset view">
          <svg viewBox="0 0 20 20" aria-hidden><path d="M4 8.5 10 4l6 4.5V16h-4v-4H8v4H4z" /></svg>
        </button>
      </div>
      <div className="map-credit">
        News <a href={MAP_ATTRIBUTION.news.href} target="_blank" rel="noopener noreferrer">GDELT</a>
        <span aria-hidden> · </span>
        Map <a href={MAP_ATTRIBUTION.map[0].href} target="_blank" rel="noopener noreferrer">OpenFreeMap</a>
        {' '}© <a href={MAP_ATTRIBUTION.map[1].href} target="_blank" rel="noopener noreferrer">OpenStreetMap</a>
        <span aria-hidden> · </span>
        Boundaries <a href={MAP_ATTRIBUTION.boundaries.href} target="_blank" rel="noopener noreferrer">geoBoundaries</a>
      </div>
    </div>
  );
}

export default memo(MapView);
