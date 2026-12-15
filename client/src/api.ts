import type { Article, FeatureCollection, RegionResponse, View } from './types';

export class ApiError extends Error {
  status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.status = status;
  }
}

/**
 * Static mode (GitHub Pages): the API is a pre-exported snapshot of JSON files
 * under `${BASE_URL}data/`, refreshed by a scheduled workflow. Live mode talks
 * to the Node server under /api.
 */
export const STATIC = import.meta.env.VITE_STATIC === '1';
/** App root without trailing slash: '' locally, '/atlas-wire' on Pages. */
export const ROOT = import.meta.env.BASE_URL.replace(/\/$/, '');
const DATA = `${ROOT}/data`;

/** Must match fileId() in server/src/export.js. */
export const fileId = (id: string) => String(id).replace(/[^A-Za-z0-9_-]/g, '_');

export const endpoints = {
  countries: () => (STATIC ? `${DATA}/countries.json` : '/api/countries'),
  status: () => (STATIC ? `${DATA}/status.json` : '/api/status'),
  quakes: () => (STATIC ? `${DATA}/quakes.json` : '/api/quakes'),
  events: () => (STATIC ? `${DATA}/events.json` : '/api/events'),
};

export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new ApiError(res.status, url);
  return res.json() as Promise<T>;
}

export function regionUrl(view: View, n = 10): string {
  if (STATIC) {
    switch (view.level) {
      case 'global': return `${DATA}/regions/world.json`;
      case 'country': return `${DATA}/regions/country/${fileId(view.id)}.json`;
      case 'admin1': return `${DATA}/regions/admin1/${fileId(view.country)}/${fileId(view.id)}.json`;
    }
  }
  switch (view.level) {
    case 'global':
      return `/api/regions/world?n=${n}`;
    case 'country':
      return `/api/regions/country/${encodeURIComponent(view.id)}?n=${n}`;
    case 'admin1':
      return `/api/regions/admin1/${encodeURIComponent(view.country)}/${encodeURIComponent(view.id)}?n=${n}`;
  }
}

/* Boundary files are static and big — cache the promises for the session. */
const boundaryCache = new Map<string, Promise<FeatureCollection | null>>();

export function fetchBoundaries(url: string): Promise<FeatureCollection | null> {
  let p = boundaryCache.get(url);
  if (!p) {
    p = fetch(url)
      .then((res) => {
        if (res.status === 404) return null; // boundaries unavailable for this country
        if (!res.ok) throw new ApiError(res.status, url);
        return res.json() as Promise<FeatureCollection>;
      })
      .catch(() => {
        boundaryCache.delete(url); // allow a retry after a transient failure
        return null;
      });
    boundaryCache.set(url, p);
  }
  return p;
}

export function boundariesUrlFor(view: View): string {
  if (STATIC) {
    switch (view.level) {
      case 'global': return `${DATA}/boundaries/countries.json`;
      case 'country': return `${DATA}/boundaries/admin1/${fileId(view.id)}.json`;
      case 'admin1': return `${DATA}/boundaries/admin1/${fileId(view.country)}.json`;
    }
  }
  switch (view.level) {
    case 'global':
      return '/api/boundaries/countries';
    case 'country':
      return `/api/boundaries/admin1/${encodeURIComponent(view.id)}`;
    case 'admin1':
      return `/api/boundaries/admin1/${encodeURIComponent(view.country)}`;
  }
}

export function formatCount(n: number): string {
  if (n >= 100000) return `${Math.round(n / 1000)}k`;
  if (n >= 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(2).replace(/\.?0+$/, '')}k`;
  return String(n);
}

export function exactCount(n: number): string {
  return new Intl.NumberFormat('en-US').format(n);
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

export function headline(a: Pick<Article, 'url' | 'title' | 'domain'>, titles?: Record<string, string>): string {
  return (titles && titles[a.url]) || a.title || a.domain;
}

export function langLabel(lang: string): string {
  if (!lang || lang === 'eng') return '';
  const names: Record<string, string> = {
    fra: 'French', deu: 'German', spa: 'Spanish', por: 'Portuguese', ita: 'Italian', nld: 'Dutch',
    ara: 'Arabic', rus: 'Russian', ukr: 'Ukrainian', zho: 'Chinese', jpn: 'Japanese', kor: 'Korean',
    hin: 'Hindi', tur: 'Turkish', pol: 'Polish', swe: 'Swedish', nor: 'Norwegian', dan: 'Danish',
    fin: 'Finnish', ces: 'Czech', ell: 'Greek', heb: 'Hebrew', ind: 'Indonesian', vie: 'Vietnamese',
    tha: 'Thai', fas: 'Persian', ron: 'Romanian', hun: 'Hungarian', hrv: 'Croatian', srp: 'Serbian',
    bul: 'Bulgarian', slk: 'Slovak', slv: 'Slovenian', lit: 'Lithuanian', lav: 'Latvian', est: 'Estonian',
    cat: 'Catalan', glg: 'Galician', eus: 'Basque', ben: 'Bengali', tam: 'Tamil', urd: 'Urdu',
    swa: 'Swahili', amh: 'Amharic', zul: 'Zulu', afr: 'Afrikaans',
  };
  return names[lang] || lang.toUpperCase();
}
