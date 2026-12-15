import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MapView from './map/MapView';
import Breadcrumb from './components/Breadcrumb';
import Dossier from './components/Dossier';
import Legend from './components/Legend';
import { fetchJson, fetchBoundaries, boundariesUrlFor, regionUrl } from './api';
import type {
  Article, BBox, ChildRegion, CityPoint, FeatureCollection, Level,
  NaturalEvent, RegionResponse, Status, View,
} from './types';

const MAX_ZOOM: Record<Level, number> = { global: 3, continent: 5.5, country: 8, admin1: 11 };
const WORLD_BOUNDS: BBox = [-175, -58, 185, 78];

function patchTitle(r: RegionResponse, url: string, title: string): RegionResponse {
  const pa = (a: Article): Article => (a.url === url ? { ...a, title, titleState: 'resolved' } : a);
  const pc = (c: ChildRegion): ChildRegion => (c.top?.url === url ? { ...c, top: pa(c.top) } : c);
  const pp = (p: CityPoint): CityPoint => (p.top?.url === url ? { ...p, top: { ...p.top, title } } : p);
  const out: any = { ...r, articles: r.articles.map(pa) };
  if ('regions' in out) out.regions = out.regions.map(pc);
  if ('children' in out) out.children = out.children.map(pc);
  if ('points' in out) out.points = out.points.map(pp);
  return out as RegionResponse;
}

export default function App() {
  const [stack, setStack] = useState<View[]>([{ level: 'global' }]);
  const view = stack[stack.length - 1];
  const viewKey = JSON.stringify(view);

  const [region, setRegion] = useState<RegionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<Status | null>(null);
  const [boundaries, setBoundaries] = useState<FeatureCollection | null>(null);
  const [quakes, setQuakes] = useState<any | null>(null);
  const [events, setEvents] = useState<NaturalEvent[]>([]);
  const [showQuakes, setShowQuakes] = useState(false);
  const [showEvents, setShowEvents] = useState(false);
  const [selected, setSelected] = useState(0);
  const [connError, setConnError] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const lastAutoRefresh = useRef(0);
  const showQuakesRef = useRef(showQuakes);
  showQuakesRef.current = showQuakes;
  const showEventsRef = useRef(showEvents);
  showEventsRef.current = showEvents;

  /* clock */
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  /* region data on navigation */
  useEffect(() => {
    let cancel = false;
    setLoading(true);
    setSelected(0);
    fetchJson<RegionResponse>(regionUrl(view))
      .then((data) => { if (!cancel) { setRegion(data); setLoading(false); } })
      .catch(() => { if (!cancel) { setLoading(false); setConnError(true); } });
    return () => { cancel = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);

  /* live refresh when the feed ingests new data (throttled) */
  useEffect(() => {
    if (!status?.ready) return;
    if (Date.now() - lastAutoRefresh.current < 20000) return;
    lastAutoRefresh.current = Date.now();
    let cancel = false;
    fetchJson<RegionResponse>(regionUrl(view))
      .then((data) => { if (!cancel) setRegion(data); })
      .catch(() => {});
    return () => { cancel = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.generation, viewKey]);

  /* boundaries for the current level */
  useEffect(() => {
    let cancel = false;
    const url = boundariesUrlFor(view);
    if (!url) return;
    fetchBoundaries(url).then((fc) => { if (!cancel) setBoundaries(fc); });
    return () => { cancel = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);

  /* live event stream */
  useEffect(() => {
    const es = new EventSource('/api/stream');
    es.addEventListener('status', (e) => {
      setStatus(JSON.parse((e as MessageEvent).data));
      setConnError(false);
    });
    es.addEventListener('title', (e) => {
      const { url, title } = JSON.parse((e as MessageEvent).data);
      setRegion((r) => (r ? patchTitle(r, url, title) : r));
    });
    es.addEventListener('quakes', () => {
      if (showQuakesRef.current) fetchJson<any>('/api/quakes').then(setQuakes).catch(() => {});
    });
    es.addEventListener('events', () => {
      if (showEventsRef.current) fetchJson<NaturalEvent[]>('/api/events').then(setEvents).catch(() => {});
    });
    es.onerror = () => setConnError(true);
    es.onopen = () => setConnError(false);
    return () => es.close();
  }, []);

  /* keyboard: Esc goes up one level */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const drill = useCallback((id: string) => {
    if (!region) return;
    if (view.level === 'global' && region.level === 'global') {
      const c = region.regions.find((r) => r.id === id);
      if (c) setStack((s) => [...s, { level: 'continent', id, name: c.name }]);
    } else if (view.level === 'continent' && region.level === 'continent') {
      const c = region.children.find((r) => r.id === id);
      if (c) setStack((s) => [...s, { level: 'country', id, name: c.name }]);
    } else if (view.level === 'country' && region.level === 'country') {
      const c = region.children.find((r) => r.id === id);
      if (c) setStack((s) => [...s, { level: 'admin1', id, name: c.name, country: view.id, countryName: view.name }]);
    }
  }, [region, view]);

  /* join boundary geometry with live counts */
  const joined = useMemo<FeatureCollection | null>(() => {
    if (!boundaries || !region) return null;
    if (region.level === 'admin1') {
      const f = boundaries.features.find(
        (x) => (x.properties.shapeISO || x.properties.shapeID) === region.id,
      );
      if (!f) return null;
      return {
        type: 'FeatureCollection',
        features: [{
          ...f,
          properties: {
            id: region.id, name: region.name, count: region.count, heat: 0.9,
            centroid: region.centroid, topTitle: region.articles[0]?.title ?? null,
          },
        }],
      };
    }
    const children: ChildRegion[] =
      region.level === 'global' ? region.regions : region.children;
    const byId = new Map(children.map((c) => [c.id, c]));
    const max = Math.max(1, ...children.map((c) => c.count));
    const features = [];
    for (const f of boundaries.features) {
      const id =
        region.level === 'country'
          ? (f.properties.shapeISO || f.properties.shapeID)
          : f.properties.id;
      const c = byId.get(id);
      if (!c) continue;
      features.push({
        ...f,
        properties: {
          id, name: c.name, count: c.count,
          heat: Math.sqrt(c.count / max),
          centroid: c.centroid, topTitle: c.top?.title ?? null,
        },
      });
    }
    return { type: 'FeatureCollection', features };
  }, [boundaries, region]);

  const points: CityPoint[] =
    region && (region.level === 'country' || region.level === 'admin1') ? region.points : [];

  const fitBounds: BBox | null =
    view.level === 'global' ? WORLD_BOUNDS : region?.bounds ?? null;

  const toggleQuakes = () => setShowQuakes((v) => {
    const nv = !v;
    if (nv && !quakes) fetchJson<any>('/api/quakes').then(setQuakes).catch(() => {});
    return nv;
  });
  const toggleEvents = () => setShowEvents((v) => {
    const nv = !v;
    if (nv && !events.length) fetchJson<NaturalEvent[]>('/api/events').then(setEvents).catch(() => {});
    return nv;
  });

  const utc = `${now.toUTCString().slice(17, 25)} UTC`;

  return (
    <div className="app">
      <MapView
        level={view.level}
        regionsFC={joined}
        points={points}
        fitBounds={fitBounds}
        maxZoom={MAX_ZOOM[view.level]}
        onDrill={drill}
        quakes={quakes}
        events={events}
        showQuakes={showQuakes}
        showEvents={showEvents}
      />

      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">Atlas Wire</span>
          <span className="live-pill"><span className="live-dot" aria-hidden />live</span>
        </div>
        <Breadcrumb stack={stack} onGoto={(i) => setStack((s) => s.slice(0, i + 1))} />
        <div className="clock mono">{utc}</div>
      </header>

      <Dossier
        view={view}
        region={region}
        loading={loading}
        selected={selected}
        onSelect={setSelected}
        windowHours={status?.windowHours ?? 6}
      />

      <Legend
        status={status}
        showQuakes={showQuakes}
        showEvents={showEvents}
        onToggleQuakes={toggleQuakes}
        onToggleEvents={toggleEvents}
      />

      {!status?.ready && (
        <div className="warming" role="status">
          <div className="warming-card">
            <div className="spinner" aria-hidden />
            <h2>Connecting to the live wire</h2>
            <p>
              Downloading the latest 15-minute GDELT file — every article already
              geolocated to country, province and city. The map lights up in a few seconds.
            </p>
          </div>
        </div>
      )}

      {connError && status?.ready && (
        <div className="conn-error" role="alert">Connection lost — reconnecting…</div>
      )}
    </div>
  );
}
