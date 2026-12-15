import { useEffect, useState } from 'react';

export interface Crumb {
  key: string;
  label: string;
  current: boolean;
  onClick?: () => void;
}

interface Props {
  crumbs: Crumb[];
  canGoUp: boolean;
  onUp: () => void;
  onHome: () => void;
  onSearch: () => void;
  connection: 'live' | 'connecting' | 'offline' | 'snapshot';
  /** Export time of a static snapshot (GitHub Pages build). */
  snapshotAt?: number | null;
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 5000);
    return () => window.clearInterval(t);
  }, []);
  const hhmm = now.toISOString().slice(11, 16);
  return (
    <time className="clock mono" dateTime={now.toISOString()} title={now.toUTCString()}>
      {hhmm} <span>UTC</span>
    </time>
  );
}

function BrandMark() {
  return (
    <svg className="brand-svg" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="12.5" />
      <ellipse cx="16" cy="16" rx="5.4" ry="12.5" />
      <path d="M3.5 16h25M5.8 9.4h20.4M5.8 22.6h20.4" />
      <circle className="brand-ping" cx="23.6" cy="8.8" r="3.1" />
    </svg>
  );
}

function snapshotLabel(ts: number | null | undefined) {
  if (!ts) return 'Snapshot';
  return `Updated ${new Date(ts).toISOString().slice(11, 16)} UTC`;
}

export default function Topbar({ crumbs, canGoUp, onUp, onHome, onSearch, connection, snapshotAt }: Props) {
  const pillText = connection === 'live' ? 'Live'
    : connection === 'snapshot' ? snapshotLabel(snapshotAt)
      : connection === 'connecting' ? 'Connecting' : 'Reconnecting';
  return (
    <header className="topbar">
      <button type="button" className="brand" onClick={onHome} aria-label="Atlas Wire — go to world view">
        <BrandMark />
        <span className="brand-mark">Atlas Wire</span>
        <span
          className={`live-pill ${connection === 'snapshot' ? 'live snapshot' : connection}`}
          title={connection === 'snapshot' ? 'Static snapshot, re-exported from GDELT about every 30 minutes' : undefined}
        >
          <span className="live-dot" aria-hidden />
          {pillText}
        </span>
      </button>

      <nav className="breadcrumb" aria-label="Region path">
        {crumbs.map((c, i) => (
          <span className="crumb-wrap" key={c.key}>
            {i > 0 && <span className="crumb-sep" aria-hidden>/</span>}
            {c.current ? (
              <span className="crumb current" aria-current="page">{c.label}</span>
            ) : (
              <button type="button" className="crumb" onClick={c.onClick}>{c.label}</button>
            )}
          </span>
        ))}
        {canGoUp && (
          <button type="button" className="crumb-up" onClick={onUp} title="Up one level (Esc)">
            <svg viewBox="0 0 16 16" aria-hidden><path d="M8 12.5v-9M4.4 7.1 8 3.5l3.6 3.6" /></svg>
            Up
          </button>
        )}
      </nav>

      <div className="topbar-actions">
        <button type="button" className="search-trigger" onClick={onSearch} aria-label="Search countries">
          <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="5.2" />
            <path d="m12.6 12.6 4 4" />
          </svg>
          <span className="search-trigger-text">Search countries</span>
          <kbd className="kbd search-kbd">/</kbd>
        </button>
        <Clock />
      </div>
    </header>
  );
}
