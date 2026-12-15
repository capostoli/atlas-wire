import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { baseStyle, heatColor, EMPTY_FC } from './baseStyle';
import { esc, formatCount } from '../api';
import type { BBox, CityPoint, FeatureCollection, Level, NaturalEvent } from '../types';

interface Props {
  level: Level;
  regionsFC: FeatureCollection | null;
  points: CityPoint[];
  fitBounds: BBox | null;
  maxZoom: number;
  onDrill: (id: string) => void;
  quakes: any | null;
  events: NaturalEvent[];
  showQuakes: boolean;
  showEvents: boolean;
}

const EVENT_COLORS: Record<string, string> = {
  Wildfires: '#F2603C',
  'Severe Storms': '#5AA7E8',
  Volcanoes: '#E8B23A',
  Floods: '#3FB6A8',
  'Earthquakes': '#C86DD7',
  Drought: '#D9A05B',
  'Snow/Extreme Cold': '#9FC5E8',
  'Manmade': '#8B98A5',
};

export default function MapView({
  level, regionsFC, points, fitBounds, maxZoom, onDrill,
  quakes, events, showQuakes, showEvents,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<{ marker: maplibregl.Marker; el: HTMLElement; lngLat: [number, number]; priority: number }[]>([]);
  const hoveredRef = useRef<string | null>(null);
  const drillRef = useRef(onDrill);
  drillRef.current = onDrill;
  const [ready, setReady] = useState(false);

  /* ---- init once ---- */
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: baseStyle(),
      center: [15, 24],
      zoom: 1.6,
      minZoom: 1,
      maxZoom: 14,
      attributionControl: { compact: true },
    });
    mapRef.current = map;

    map.on('load', () => {
      map.addSource('regions', { type: 'geojson', data: EMPTY_FC, promoteId: 'id' });
      map.addLayer({
        id: 'regions-fill',
        type: 'fill',
        source: 'regions',
        paint: {
          'fill-color': heatColor,
          'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.82, 0.55],
        },
      });
      map.addLayer({
        id: 'regions-line',
        type: 'line',
        source: 'regions',
        paint: {
          'line-color': ['case', ['boolean', ['feature-state', 'hover'], false], '#F5B841', '#3A506B'],
          'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 1.8, 0.8],
        },
      });

      map.addSource('points', { type: 'geojson', data: EMPTY_FC });
      map.addLayer({
        id: 'points-circles',
        type: 'circle',
        source: 'points',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 1, 3.5, 10, 6, 60, 10, 300, 15],
          'circle-color': '#F5B841',
          'circle-opacity': 0.72,
          'circle-stroke-color': '#060B14',
          'circle-stroke-width': 1,
        },
      });

      map.addSource('quakes', { type: 'geojson', data: EMPTY_FC });
      map.addLayer({
        id: 'quakes-circles',
        type: 'circle',
        source: 'quakes',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['coalesce', ['get', 'mag'], 2.5], 2.5, 3, 5, 8, 8, 18],
          'circle-color': '#F2603C',
          'circle-opacity': 0.55,
          'circle-stroke-color': '#FFB4A0',
          'circle-stroke-width': 0.8,
        },
      });

      map.addSource('events', { type: 'geojson', data: EMPTY_FC });
      map.addLayer({
        id: 'events-circles',
        type: 'circle',
        source: 'events',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': 6,
          'circle-color': ['match', ['get', 'category'],
            'Wildfires', EVENT_COLORS.Wildfires,
            'Severe Storms', EVENT_COLORS['Severe Storms'],
            'Volcanoes', EVENT_COLORS.Volcanoes,
            'Floods', EVENT_COLORS.Floods,
            'Drought', EVENT_COLORS.Drought,
            '#8B98A5'],
          'circle-opacity': 0.8,
          'circle-stroke-color': '#060B14',
          'circle-stroke-width': 1.2,
        },
      });

      /* hover: highlight + tooltip */
      map.on('mousemove', 'regions-fill', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const id = String(f.properties?.id ?? '');
        if (hoveredRef.current !== id) {
          if (hoveredRef.current) map.setFeatureState({ source: 'regions', id: hoveredRef.current }, { hover: false });
          hoveredRef.current = id;
          map.setFeatureState({ source: 'regions', id }, { hover: true });
        }
        const tt = tooltipRef.current;
        if (tt) {
          const p = f.properties || {};
          const count = p.count || 0;
          tt.innerHTML =
            `<div class="tt-name">${esc(p.name || id)}</div>` +
            `<div class="tt-count">${formatCount(count)} ${count === 1 ? 'story' : 'stories'}</div>` +
            (p.topTitle ? `<div class="tt-top">${esc(p.topTitle)}</div>` : '');
          const w = containerRef.current!.clientWidth;
          const x = Math.min(e.point.x + 16, w - 300);
          tt.style.left = `${x}px`;
          tt.style.top = `${e.point.y + 16}px`;
          tt.classList.add('show');
        }
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'regions-fill', () => {
        if (hoveredRef.current) map.setFeatureState({ source: 'regions', id: hoveredRef.current }, { hover: false });
        hoveredRef.current = null;
        tooltipRef.current?.classList.remove('show');
        map.getCanvas().style.cursor = '';
      });
      map.on('click', 'regions-fill', (e) => {
        const f = e.features?.[0];
        const id = f?.properties?.id;
        if (id != null) drillRef.current(String(id));
      });

      /* city points popup */
      map.on('click', 'points-circles', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as any;
        const top = p.topUrl
          ? `<a class="pop-link" href="${esc(p.topUrl)}" target="_blank" rel="noopener noreferrer">${esc(p.topTitle || p.topDomain || 'Read article')} ↗</a>`
          : '';
        new maplibregl.Popup({ closeButton: true, offset: 12, maxWidth: '300px' })
          .setLngLat((f.geometry as any).coordinates)
          .setHTML(`<div class="pop"><div class="pop-name">${esc(p.name)}</div><div class="pop-meta">${formatCount(p.count)} location mentions</div>${top}</div>`)
          .addTo(map);
      });

      /* quake popup */
      map.on('click', 'quakes-circles', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as any;
        const when = p.time ? new Date(p.time).toUTCString().slice(17, 25) + ' UTC' : '';
        new maplibregl.Popup({ closeButton: true, offset: 12, maxWidth: '300px' })
          .setLngLat((f.geometry as any).coordinates)
          .setHTML(`<div class="pop"><div class="pop-name">M${esc(String(p.mag ?? '?'))} — ${esc(p.place || 'Earthquake')}</div><div class="pop-meta">${when} · USGS</div>${p.url ? `<a class="pop-link" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Details ↗</a>` : ''}</div>`)
          .addTo(map);
      });

      /* natural event popup */
      map.on('click', 'events-circles', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as any;
        const link = p.source || p.link;
        new maplibregl.Popup({ closeButton: true, offset: 12, maxWidth: '300px' })
          .setLngLat((f.geometry as any).coordinates)
          .setHTML(`<div class="pop"><div class="pop-name">${esc(p.title)}</div><div class="pop-meta">${esc(p.category)} · NASA EONET</div>${link ? `<a class="pop-link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Source ↗</a>` : ''}</div>`)
          .addTo(map);
      });

      for (const layer of ['points-circles', 'quakes-circles', 'events-circles']) {
        map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
      }

      map.on('moveend', declutterLabels);
      setReady(true);
    });

    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- screen-space label decluttering ---- */
  function declutterLabels() {
    const map = mapRef.current;
    if (!map) return;
    const items = [...markersRef.current].sort((a, b) => b.priority - a.priority);
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    for (const it of items) {
      const p = map.project(it.lngLat);
      const w = it.el.offsetWidth || 60;
      const h = it.el.offsetHeight || 22;
      const rect = { x: p.x - w / 2 - 3, y: p.y - h / 2 - 2, w: w + 6, h: h + 4 };
      const collides = placed.some(
        (r) => rect.x < r.x + r.w && rect.x + rect.w > r.x && rect.y < r.y + r.h && rect.y + rect.h > r.y,
      );
      it.el.style.visibility = collides ? 'hidden' : 'visible';
      if (!collides) placed.push(rect);
    }
  }

  /* ---- regions data + labels ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource('regions') as maplibregl.GeoJSONSource)?.setData((regionsFC as any) ?? EMPTY_FC);

    for (const m of markersRef.current) m.marker.remove();
    markersRef.current = [];
    for (const f of regionsFC?.features ?? []) {
      const p = f.properties;
      const centroid = p.centroid as [number, number] | undefined;
      if (!centroid) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `map-label lvl-${level}${p.count ? '' : ' quiet'}`;
      const name = document.createElement('span');
      name.className = 'ml-name';
      name.textContent = p.name || p.id;
      el.appendChild(name);
      if (p.count) {
        const count = document.createElement('span');
        count.className = 'ml-count';
        count.textContent = formatCount(p.count);
        el.appendChild(count);
      }
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        drillRef.current(String(p.id));
      });
      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat(centroid)
        .addTo(map);
      markersRef.current.push({ marker, el, lngLat: centroid, priority: p.count || 0 });
    }
    requestAnimationFrame(declutterLabels);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, regionsFC, level]);

  /* ---- camera ---- */
  const boundsKey = fitBounds ? fitBounds.join(',') : '';
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !fitBounds) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const narrow = window.innerWidth < 900;
    map.fitBounds(fitBounds as any, {
      padding: { top: 90, bottom: narrow ? 260 : 110, left: 60, right: narrow ? 40 : 440 },
      duration: reduced ? 0 : 1400,
      maxZoom,
    });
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
    (map.getSource('points') as maplibregl.GeoJSONSource)?.setData(fc as any);
  }, [ready, points]);

  /* ---- hazard layers ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource('quakes') as maplibregl.GeoJSONSource)?.setData(quakes ?? EMPTY_FC);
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
    (map.getSource('events') as maplibregl.GeoJSONSource)?.setData(fc as any);
    map.setLayoutProperty('events-circles', 'visibility', showEvents ? 'visible' : 'none');
  }, [ready, events, showEvents]);

  return (
    <div className="map-wrap">
      <div ref={containerRef} className="map-container" />
      <div ref={tooltipRef} className="map-tooltip" />
    </div>
  );
}
