import type { FeatureCollection, RegionResponse, View } from './types';

export async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json() as Promise<T>;
}

export function regionUrl(view: View, n = 10): string {
  switch (view.level) {
    case 'global':
      return `/api/regions/global?n=${n}`;
    case 'continent':
      return `/api/regions/continent/${encodeURIComponent(view.id)}?n=${n}`;
    case 'country':
      return `/api/regions/country/${view.id}?n=${n}`;
    case 'admin1':
      return `/api/regions/admin1/${view.country}/${encodeURIComponent(view.id)}?n=${n}`;
  }
}

/* Boundary files are big and static — cache the promises for the session. */
const boundaryCache = new Map<string, Promise<FeatureCollection | null>>();

export function fetchBoundaries(url: string): Promise<FeatureCollection | null> {
  let p = boundaryCache.get(url);
  if (!p) {
    p = fetch(url)
      .then((res) => (res.ok ? (res.json() as Promise<FeatureCollection>) : null))
      .catch(() => null);
    boundaryCache.set(url, p);
  }
  return p;
}

export function boundariesUrlFor(view: View): string | null {
  switch (view.level) {
    case 'global':
      return '/api/boundaries/continents';
    case 'continent':
      return '/api/boundaries/countries';
    case 'country':
    case 'admin1':
      return `/api/boundaries/admin1/${view.level === 'country' ? view.id : view.country}`;
  }
}

export function formatCount(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function formatAge(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m ago`;
  if (hours < 24) return `${Math.round(hours)}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function toneLabel(tone: number): { label: string; cls: string } {
  if (tone <= -2) return { label: 'Negative tone', cls: 'tone-neg' };
  if (tone >= 2) return { label: 'Positive tone', cls: 'tone-pos' };
  return { label: 'Neutral tone', cls: 'tone-neutral' };
}

export function fileTsToClock(ts: string | null): string {
  if (!ts || ts.length < 12) return '—';
  return `${ts.slice(8, 10)}:${ts.slice(10, 12)} UTC`;
}

export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
