import type { Article, RegionResponse, View } from '../types';
import { formatAge, formatCount, toneLabel } from '../api';

interface Props {
  view: View;
  region: RegionResponse | null;
  loading: boolean;
  selected: number;
  onSelect: (i: number) => void;
  windowHours: number;
}

const LEVEL_LABEL: Record<string, string> = {
  global: 'Whole world',
  continent: 'Continent',
  country: 'Country',
  admin1: 'State / province',
};

function headline(a: Article): string {
  return a.title || a.domain;
}

function LeadCard({ a, rank, regionName }: { a: Article; rank: number; regionName: string }) {
  const tone = toneLabel(a.tone);
  return (
    <article className="lead-card">
      <div className="lead-kicker">
        <span className="lead-rank">{rank === 0 ? 'Biggest story' : `Rank ${rank + 1}`}</span>
        <span className={`tone-chip ${tone.cls}`}>{tone.label}</span>
      </div>
      {a.image && (
        <img
          className="lead-image"
          src={a.image}
          alt=""
          loading="lazy"
          onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
        />
      )}
      <h2 className="lead-title">
        <a href={a.url} target="_blank" rel="noopener noreferrer">{headline(a)}</a>
      </h2>
      <div className="lead-meta">
        <span className="lead-domain">{a.domain}</span>
        <span aria-hidden>·</span>
        <span>{formatAge(a.ageHours)}</span>
        {a.lang && a.lang !== 'eng' && (<><span aria-hidden>·</span><span>{a.lang}</span></>)}
      </div>
      <p className="lead-why">
        Mentioned <strong>{a.mentions}×</strong> in {regionName} · spans{' '}
        <strong>{a.countries}</strong> {a.countries === 1 ? 'country' : 'countries'} ·{' '}
        <strong>{a.totalLocations}</strong> locations
      </p>
      <a className="read-btn" href={a.url} target="_blank" rel="noopener noreferrer">
        Read article <span aria-hidden>↗</span>
      </a>
    </article>
  );
}

export default function Dossier({ view, region, loading, selected, onSelect, windowHours }: Props) {
  const articles = region?.articles ?? [];
  const lead = articles[Math.min(selected, Math.max(0, articles.length - 1))];
  const regionName = region?.name ?? (view.level === 'global' ? 'the world' : view.name);

  return (
    <aside className="dossier" aria-label="Region stories">
      <header className="dossier-head">
        <div className="dossier-level">{LEVEL_LABEL[view.level]}</div>
        <h1 className="dossier-name">{regionName}</h1>
        <div className="dossier-count">
          {region ? (
            <>
              <span className="mono">{formatCount(region.count)}</span> stories · last {windowHours}h
              {view.level === 'country' && 'admin1Available' in region && !region.admin1Available && (
                <span className="dossier-note">Province boundaries unavailable — showing city activity.</span>
              )}
            </>
          ) : (
            'listening…'
          )}
        </div>
      </header>

      {loading && !region ? (
        <div className="skeleton" aria-hidden>
          <div className="sk-line w60" />
          <div className="sk-block" />
          <div className="sk-line w90" />
          <div className="sk-line w75" />
          <div className="sk-line w40" />
        </div>
      ) : articles.length === 0 ? (
        <div className="empty-state">
          <p>No stories picked up here in the last {windowHours} hours.</p>
          <p className="empty-hint">Try a broader region, or check back after the next feed update.</p>
        </div>
      ) : (
        <>
          {lead && <LeadCard a={lead} rank={selected} regionName={regionName} />}
          <div className="runners">
            <div className="runners-title">Ranked by coverage in this region</div>
            <ol className="runners-list">
              {articles.map((a, i) => (
                <li key={a.url}>
                  <button
                    className={`runner${i === selected ? ' active' : ''}`}
                    onClick={() => onSelect(i)}
                    aria-pressed={i === selected}
                  >
                    <span className="runner-rank mono">{i + 1}</span>
                    <span className="runner-body">
                      <span className="runner-title">{headline(a)}</span>
                      <span className="runner-meta">
                        {a.domain} · {formatAge(a.ageHours)} · {a.mentions}× here
                      </span>
                    </span>
                    <span className="runner-bar" aria-hidden>
                      <span
                        className="runner-bar-fill"
                        style={{ width: `${Math.max(4, Math.min(100, (a.score / (articles[0]?.score || 1)) * 100))}%` }}
                      />
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        </>
      )}
    </aside>
  );
}
