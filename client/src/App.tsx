import {
  lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import Topbar, { type Crumb } from './components/Topbar';
import Dossier from './components/Dossier';
import Legend from './components/Legend';
import CountrySearch from './components/CountrySearch';
import {
  ApiError, boundariesUrlFor, endpoints, fetchBoundaries, fetchJson, formatCount, regionUrl, ROOT, STATIC,
} from './api';
import type {
  BBox, ChildRegion, CityPoint, CountriesIndex, CountryIndexItem, FeatureCollection,
  GlobalResponse, MapMetric, NaturalEvent, RegionResponse, Status, View,
} from './types';

import { HEAT_EXPONENT } from './map/baseStyle';

const MapView = lazy(() => import('./map/MapView'));

const WORLD_BOUNDS: BBox = [-175, -56, 185, 78];
const MAX_ZOOM: Record<View['level'], number> = { global: 4.2, country: 8, admin1: 10.5 };
const LIVE_REFRESH_MS = 20000;

function viewKeyOf(view: View): string {
  if (view.level === 'global') return 'global';
  if (view.level === 'country') return `country:${view.id}`;
  return `admin1:${view.country}:${view.id}`;
}

function pathForView(view: View): string {
  if (view.level === 'global') return `${ROOT}/`;
  if (view.level === 'country') return `${ROOT}/country/${view.id}`;
  return `${ROOT}/country/${view.country}/region/${encodeURIComponent(view.id)}`;
}

function parseViewFromPath(rawPath: string): View {
  const pathname = ROOT && rawPath.startsWith(ROOT) ? rawPath.slice(ROOT.length) : rawPath;
  const segs = pathname.split('/').filter(Boolean).map((s) => {
    try { return decodeURIComponent(s); } catch { return s; }
  });
  if (segs[0] === 'country' && /^[A-Za-z]{3}$/.test(segs[1] || '')) {
    const id = segs[1].toUpperCase();
    if (segs[2] === 'region' && segs[3]) {
      return { level: 'admin1', id: segs[3], name: '', country: id, countryName: '' };
    }
    return { level: 'country', id, name: '' };
  }
  return { level: 'global' };
}

function stackForView(view: View): View[] {
  if (view.level === 'global') return [{ level: 'global' }];
  if (view.level === 'country') return [{ level: 'global' }, view];
  return [
    { level: 'global' },
    { level: 'country', id: view.country, name: view.countryName || '' },
    view,
  ];
}

function BrandGlyph() {
  return (
    <svg className="warming-glyph" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="19" />
      <ellipse cx="24" cy="24" rx="8.2" ry="19" />
      <path d="M5 24h38M8.5 14h31M8.5 34h31" />
      <circle className="glyph-ping" cx="35.5" cy="13.5" r="4.4" />
    </svg>
  );
}

export default function App() {
  const [stack, setStack] = useState<View[]>(() => stackForView(parseViewFromPath(window.location.pathname)));
  const view = stack[stack.length - 1];
  const viewKey = viewKeyOf(view);

  const [region, setRegion] = useState<RegionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [status, setStatus] = useState<Status | null>(null);
  const [connError, setConnError] = useState(false);
  const [selected, setSelected] = useState(0);
  const [titleMap, setTitleMap] = useState<Record<string, string>>({});
  const [boundaries, setBoundaries] = useState<FeatureCollection | null>(null);
  const [countriesIndex, setCountriesIndex] = useState<CountryIndexItem[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [quakes, setQuakes] = useState<any | null>(null);
  const [events, setEvents] = useState<NaturalEvent[]>([]);
  const [showQuakes, setShowQuakes] = useState(false);
  const [showEvents, setShowEvents] = useState(false);
  const [slowStart, setSlowStart] = useState(false);
  const [metric, setMetric] = useState<MapMetric>(() => (
    window.localStorage?.getItem('aw:metric') === 'surge' ? 'surge' : 'volume'
  ));
  useEffect(() => { try { window.localStorage.setItem('aw:metric', metric); } catch { /* private mode */ } }, [metric]);

  const titleMapRef = useRef<Record<string, string>>({});
  titleMapRef.current = titleMap;
  const regionCache = useRef(new Map<string, RegionResponse>());
  const boundaryResults = useRef(new Map<string, FeatureCollection | null>());
  const lastRefreshRef = useRef(0);
  const requestSeqRef = useRef(0);
  const showQuakesRef = useRef(showQuakes);
  showQuakesRef.current = showQuakes;
  const showEventsRef = useRef(showEvents);
  showEventsRef.current = showEvents;

  /* ---- seed history state once ---- */
  useEffect(() => {
    window.history.replaceState({ stack }, '', pathForView(view));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- browser back / forward ---- */
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const next = (e.state as { stack?: View[] } | null)?.stack;
      if (Array.isArray(next) && next.length) {
        setStack(next);
      } else {
        setStack(stackForView(parseViewFromPath(window.location.pathname)));
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const commitStack = useCallback((next: View[], replace = false) => {
    setStack(next);
    const target = next[next.length - 1];
    const state = { stack: next };
    if (replace) window.history.replaceState(state, '', pathForView(target));
    else window.history.pushState(state, '', pathForView(target));
  }, []);

  /* ---- fetch the region for the current view (SWR from session cache) ---- */
  useEffect(() => {
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    const url = regionUrl(view);
    const cached = regionCache.current.get(url);

    setLoadError(null);
    setSelected(0);
    if (cached) {
      setRegion(cached);
      setLoading(false);
    } else {
      setRegion(null);
      setLoading(true);
    }

    fetchJson<RegionResponse>(url, controller.signal)
      .then((data) => {
        if (controller.signal.aborted || seq !== requestSeqRef.current) return;
        regionCache.current.set(url, data);
        setRegion(data);
        setLoading(false);
        lastRefreshRef.current = Date.now();
      })
      .catch((err) => {
        if (controller.signal.aborted || seq !== requestSeqRef.current) return;
        if (cached) { setLoading(false); return; } // keep showing cached data if revalidation fails
        setLoading(false);
        if (err instanceof ApiError && err.status === 404) {
          setLoadError(view.level === 'country'
            ? 'We don’t have coverage for that country code.'
            : 'That region isn’t in the current window.');
        } else {
          setLoadError('The live wire didn’t answer. Check the server connection and try again.');
        }
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, reloadTick]);

  /* ---- resolve placeholder names in the breadcrumb once data arrives ---- */
  useEffect(() => {
    if (!region) return;
    setStack((prev) => {
      const cur = prev[prev.length - 1];
      let next = prev;
      if (region.level === 'country' && cur.level === 'country' && cur.id === region.id) {
        if (cur.name !== region.name || cur.iso2 !== region.iso2 || cur.continent !== region.continent) {
          next = [...prev.slice(0, -1), { ...cur, name: region.name, iso2: region.iso2, continent: region.continent }];
        }
      } else if (region.level === 'admin1' && cur.level === 'admin1' && cur.country === region.country && cur.id === region.id) {
        const parentIdx = prev.length - 2;
        const parent = prev[parentIdx];
        const newCur = (cur.name !== region.name || cur.countryName !== region.countryName)
          ? { ...cur, name: region.name, countryName: region.countryName }
          : cur;
        const newParent = parent?.level === 'country' && parent.name !== region.countryName
          ? { ...parent, name: region.countryName }
          : parent;
        if (newCur !== cur || newParent !== parent) {
          next = [...prev.slice(0, -2), ...(newParent ? [newParent] : []), newCur];
        }
      }
      if (next !== prev) {
        window.history.replaceState({ stack: next }, '', window.location.pathname + window.location.search);
      }
      return next;
    });
  }, [region]);

  /* ---- document title ---- */
  useEffect(() => {
    const name = region?.name || (view.level === 'global' ? 'World' : '');
    document.title = name && view.level !== 'global'
      ? `${name} · Atlas Wire`
      : 'Atlas Wire — top news for every country';
  }, [region?.name, view.level]);

  /* ---- country index for search + placeholder labels ---- */
  useEffect(() => {
    let cancel = false;
    const load = () => {
      fetchJson<CountriesIndex>(endpoints.countries())
        .then((d) => { if (!cancel) setCountriesIndex(d.countries); })
        .catch(() => {});
    };
    load();
    const t = window.setInterval(load, 120000);
    return () => { cancel = true; window.clearInterval(t); };
  }, []);

  /* ---- boundaries for the current view ---- */
  useEffect(() => {
    let cancel = false;
    const url = boundariesUrlFor(view);
    if (boundaryResults.current.has(url)) {
      setBoundaries(boundaryResults.current.get(url) ?? null);
      return;
    }
    setBoundaries(null);
    fetchBoundaries(url).then((fc) => {
      boundaryResults.current.set(url, fc);
      if (!cancel) setBoundaries(fc);
    });
    return () => { cancel = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);

  /* ---- silent live refresh when new feed data lands (throttled) ---- */
  useEffect(() => {
    if (!status?.generation) return;
    const seq = requestSeqRef.current;
    const url = regionUrl(view);
    const wait = Math.max(0, LIVE_REFRESH_MS - (Date.now() - lastRefreshRef.current));
    const t = window.setTimeout(() => {
      fetchJson<RegionResponse>(url)
        .then((data) => {
          regionCache.current.set(url, data);
          lastRefreshRef.current = Date.now();
          if (seq === requestSeqRef.current) setRegion(data);
        })
        .catch(() => {});
    }, wait);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.generation, viewKey]);

  /* ---- static snapshot: poll status.json; a new export bumps `generation` ---- */
  useEffect(() => {
    if (!STATIC) return;
    let cancel = false;
    const load = () => {
      fetchJson<Status>(`${endpoints.status()}?t=${Date.now()}`)
        .then((s) => { if (!cancel) { setStatus(s); setConnError(false); } })
        .catch(() => { if (!cancel) setConnError(true); });
    };
    load();
    const t = window.setInterval(load, 5 * 60000);
    return () => { cancel = true; window.clearInterval(t); };
  }, []);

  /* ---- live event stream (status + batched headline patches) ---- */
  useEffect(() => {
    if (STATIC) return undefined;
    const es = new EventSource('/api/stream');
    let pendingTitles: Record<string, string> = {};
    let titleTimer: number | null = null;

    const flushTitles = () => {
      titleTimer = null;
      const batch = pendingTitles;
      pendingTitles = {};
      const keys = Object.keys(batch);
      if (!keys.length) return;
      titleMapRef.current = { ...titleMapRef.current, ...batch };
      setTitleMap((prev) => ({ ...prev, ...batch }));
    };

    es.addEventListener('status', (e) => {
      setStatus(JSON.parse((e as MessageEvent).data) as Status);
      setConnError(false);
    });
    es.addEventListener('title', (e) => {
      const { url, title } = JSON.parse((e as MessageEvent).data) as { url: string; title: string };
      if (!url || !title) return;
      pendingTitles[url] = title;
      if (titleTimer == null) titleTimer = window.setTimeout(flushTitles, 250);
    });
    es.addEventListener('quakes', () => {
      if (showQuakesRef.current) fetchJson<any>(endpoints.quakes()).then(setQuakes).catch(() => {});
    });
    es.addEventListener('events', () => {
      if (showEventsRef.current) fetchJson<NaturalEvent[]>(endpoints.events()).then(setEvents).catch(() => {});
    });
    es.onerror = () => setConnError(true);
    es.onopen = () => setConnError(false);
    return () => {
      es.close();
      if (titleTimer != null) window.clearTimeout(titleTimer);
    };
  }, []);

  /* ---- startup patience timer ---- */
  useEffect(() => {
    if (status?.ready) { setSlowStart(false); return; }
    const t = window.setTimeout(() => setSlowStart(true), 12000);
    return () => window.clearTimeout(t);
  }, [status?.ready]);

  const goUp = useCallback(() => {
    setStack((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.slice(0, -1);
      window.history.pushState({ stack: next }, '', pathForView(next[next.length - 1]));
      return next;
    });
  }, []);

  /* ---- keyboard: / or ⌘K search, Esc up ---- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if ((e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (e.key === 'Escape' && !searchOpen && !typing) {
        goUp();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goUp, searchOpen]);

  const countryName = useCallback((id: string) => {
    return countriesIndex.find((c) => c.id === id)?.name || id;
  }, [countriesIndex]);

  const drill = useCallback((id: string) => {
    if (view.level === 'global') {
      const hit = region?.level === 'global'
        ? (region as GlobalResponse).regions.find((r) => r.id === id)
        : undefined;
      const name = hit?.name || countryName(id);
      commitStack([
        { level: 'global' },
        { level: 'country', id, name, iso2: hit?.iso2 ?? null, continent: hit?.continent },
      ]);
    } else if (view.level === 'country' && region?.level === 'country') {
      const child = region.children.find((c) => c.id === id);
      if (!child) return;
      commitStack([
        { level: 'global' },
        { level: 'country', id: view.id, name: region.name, iso2: region.iso2, continent: region.continent },
        { level: 'admin1', id: child.id, name: child.name, country: view.id, countryName: region.name },
      ]);
    }
  }, [view, region, countryName, commitStack]);

  const gotoCrumb = useCallback((index: number) => {
    setStack((prev) => {
      const next = prev.slice(0, index + 1);
      window.history.pushState({ stack: next }, '', pathForView(next[next.length - 1]));
      return next;
    });
  }, []);

  const goHome = useCallback(() => {
    if (view.level === 'global') return;
    commitStack([{ level: 'global' }]);
  }, [view.level, commitStack]);

  const openCountry = useCallback((id: string) => {
    if (view.level === 'country' && view.id === id) return;
    const known = countriesIndex.find((c) => c.id === id);
    commitStack([
      { level: 'global' },
      { level: 'country', id, name: known?.name || id, iso2: known?.iso2 ?? null, continent: known?.continent },
    ]);
  }, [view, countriesIndex, commitStack]);

  const crumbs = useMemo<Crumb[]>(() => stack.map((v, i) => {
    const current = i === stack.length - 1;
    let label: string;
    if (v.level === 'global') label = 'World';
    else if (v.level === 'country') label = (current && region?.level === 'country' ? region.name : v.name) || countryName(v.id);
    else label = (current && region?.level === 'admin1' && region.id === v.id ? region.name : v.name) || 'Region';
    return {
      key: `${v.level}-${v.level === 'global' ? 'world' : v.level === 'country' ? v.id : `${v.country}-${v.id}`}`,
      label,
      current,
      onClick: current ? undefined : () => gotoCrumb(i),
    };
  }), [stack, region, countryName, gotoCrumb]);

  /* ---- join boundaries + live counts for MapLibre ---- */
  const viewLevel = view.level;
  const admin1Id = view.level === 'admin1' ? view.id : null;
  const joined = useMemo<FeatureCollection | null>(() => {
    if (!boundaries) return null;
    if (viewLevel === 'admin1') {
      if (!region || region.level !== 'admin1') return null;
      const f = boundaries.features.find((x) => String(x.properties?.id) === admin1Id);
      if (!f) return null;
      return {
        type: 'FeatureCollection',
        features: [{
          ...f,
          properties: {
            id: region.id, name: region.name, count: region.count, heat: 1, centroid: region.centroid, drill: false,
            topUrl: region.articles[0]?.url ?? '', topTitle: region.articles[0]?.title ?? '',
          },
        }],
      };
    }
    let active: ChildRegion[] = [];
    if (viewLevel === 'global' && region?.level === 'global') active = region.regions;
    if (viewLevel === 'country' && region?.level === 'country') active = region.children;
    const byId = new Map(active.map((c) => [c.id, c]));
    const max = Math.max(1, ...active.map((c) => c.count));
    // Surge: log2 scale so 0.7× ≈ cold, 1× ≈ a third, 2× ≈ full heat.
    const surgeHeat = (v: number | null | undefined) => (
      v == null ? 0 : Math.max(0.02, Math.min(1, (Math.log2(v) + 0.5) / 1.5))
    );
    const useSurge = metric === 'surge' && viewLevel === 'global';
    const features = boundaries.features.map((f) => {
      const id = String(f.properties?.id ?? '');
      const c = byId.get(id);
      const count = c?.count ?? 0;
      return {
        ...f,
        properties: {
          id,
          name: c?.name ?? f.properties?.name ?? id,
          count,
          heat: count > 0 ? (useSurge ? surgeHeat(c?.surge) : Math.pow(count / max, HEAT_EXPONENT)) : 0,
          surge: c?.surge ?? null,
          centroid: c?.centroid,
          drill: viewLevel === 'global' ? true : count > 0,
          topUrl: c?.top?.url ?? '',
          topTitle: c?.top?.title ?? '',
          topDomain: c?.top?.domain ?? '',
        },
      };
    });
    return { type: 'FeatureCollection', features };
  }, [boundaries, region, viewLevel, admin1Id, metric]);

  const points = useMemo<CityPoint[]>(
    () => (region && (region.level === 'country' || region.level === 'admin1') ? region.points : []),
    [region],
  );

  const fitBounds: BBox | null = viewLevel === 'global'
    ? WORLD_BOUNDS
    : region && ((viewLevel === 'country' && region.level === 'country') || (viewLevel === 'admin1' && region.level === 'admin1'))
      ? region.bounds
      : null;

  const toggleQuakes = () => {
    setShowQuakes((v) => {
      const nv = !v;
      if (nv && !quakes) fetchJson<any>(endpoints.quakes()).then(setQuakes).catch(() => {});
      return nv;
    });
  };
  const toggleEvents = () => {
    setShowEvents((v) => {
      const nv = !v;
      if (nv && !events.length) fetchJson<NaturalEvent[]>(endpoints.events()).then(setEvents).catch(() => {});
      return nv;
    });
  };

  const connection: 'live' | 'connecting' | 'offline' | 'snapshot' = connError
    ? 'offline'
    : !status?.ready ? 'connecting' : STATIC ? 'snapshot' : 'live';

  const backfillPct = status?.backfill.total
    ? Math.round((status.backfill.done / status.backfill.total) * 100)
    : 0;

  return (
    <div className="app">
      <Suspense fallback={<div className="map-wrap"><div className="map-boot" aria-hidden><div className="spinner" /></div></div>}>
        <MapView
          level={viewLevel}
          regionsFC={joined}
          points={points}
          fitBounds={fitBounds}
          maxZoom={MAX_ZOOM[viewLevel]}
          onDrill={drill}
          titleMapRef={titleMapRef}
          quakes={quakes}
          events={events}
          showQuakes={showQuakes}
          showEvents={showEvents}
        />
      </Suspense>

      <Topbar
        crumbs={crumbs}
        canGoUp={stack.length > 1}
        onUp={goUp}
        onHome={goHome}
        onSearch={() => setSearchOpen(true)}
        connection={connection}
        snapshotAt={status?.exportedAt ?? null}
      />

      <Dossier
        view={view}
        region={region}
        loading={loading}
        error={loadError}
        selected={selected}
        onSelect={setSelected}
        onDrill={drill}
        titleMap={titleMap}
        onOpenSearch={() => setSearchOpen(true)}
        onRetry={() => setReloadTick((n) => n + 1)}
        onHome={goHome}
        windowHours={status?.windowHours ?? 6}
      />

      <Legend
        status={status}
        showQuakes={showQuakes}
        showEvents={showEvents}
        onToggleQuakes={toggleQuakes}
        onToggleEvents={toggleEvents}
        metric={metric}
        onMetric={setMetric}
        metricAvailable={viewLevel === 'global'}
      />

      <CountrySearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        countries={countriesIndex}
        onSelect={openCountry}
      />

      {!status?.ready && (
        <div className="warming" role="status" aria-live="polite">
          <div className="warming-card">
            <BrandGlyph />
            <div className="warming-brand">Atlas Wire</div>
            <h2>{slowStart ? 'Still connecting to the wire' : 'Mapping the world’s front pages'}</h2>
            <p>
              {slowStart
                ? 'This is taking longer than usual. Make sure the server is running, then try again.'
                : 'Loading the newest 15-minute GDELT files — English and 65-language editions — and placing every story on the map.'}
            </p>
            <div className={`warming-progress${status?.backfill.active ? '' : ' indeterminate'}`} aria-hidden>
              <span style={status?.backfill.active ? { width: `${backfillPct}%` } : undefined} />
            </div>
            <div className="warming-meta mono">
              {status
                ? status.backfill.active
                  ? `${formatCount(status.articles)} stories indexed · history ${status.backfill.done}/${status.backfill.total}`
                  : `${formatCount(status.articles)} stories indexed · opening the map`
                : 'contacting the server…'}
            </div>
            {slowStart && (
              <button type="button" className="btn-primary" onClick={() => window.location.reload()}>Reload</button>
            )}
          </div>
        </div>
      )}

      {connError && status?.ready && (
        <div className="conn-error" role="alert">Live connection lost — reconnecting…</div>
      )}
    </div>
  );
}
