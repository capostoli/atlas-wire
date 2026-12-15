import { useEffect, useMemo, useRef } from 'react';
import type { Article, RegionResponse, View } from '../types';
import { exactCount, formatAge, formatCount, headline, langLabel, toneLabel } from '../api';

interface Props {
  view: View;
  region: RegionResponse | null;
  loading: boolean;
  error: string | null;
  selected: number;
  onSelect: (i: number) => void;
  onDrill: (id: string) => void;
  titleMap: Record<string, string>;
  onOpenSearch: () => void;
  onRetry: () => void;
  onHome: () => void;
  windowHours: number;
}

function plural(n: number, one: string, many = `${one}s`) {
  return n === 1 ? one : many;
}

function LeadCard({ a, rank, titleMap }: { a: Article; rank: number; titleMap: Record<string, string> }) {
  const tone = toneLabel(a.tone);
  const display = headline(a, titleMap);
  const language = langLabel(a.lang);
  return (
    <article className="lead-card" aria-label="Lead story">
      <div className="lead-kicker">
        <span className="lead-rank">
          {rank === 0 ? 'Top story' : `Story #${rank + 1}`}
        </span>
        <span className={`tone-chip ${tone.cls}`}>{tone.label}</span>
      </div>

      {a.image && (
        <div className="lead-media">
          <img
            key={a.url}
            className="lead-image"
            src={a.image}
            alt=""
            loading="eager"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={(e) => { (e.currentTarget.parentElement as HTMLElement).style.display = 'none'; }}
          />
        </div>
      )}

      <h2 className="lead-title">
        <a href={a.url} target="_blank" rel="noopener noreferrer">{display}</a>
      </h2>

      <div className="lead-meta">
        <span className="lead-domain">{a.domain}</span>
        <span className="meta-sep" aria-hidden>·</span>
        <span>{formatAge(a.ageHours)}</span>
        {language && (<><span className="meta-sep" aria-hidden>·</span><span className="lang-tag">{language}</span></>)}
      </div>

      <p className="lead-why">
        Covered by <strong>{a.sources}</strong> {plural(a.sources, 'outlet')}
        <span className="meta-sep" aria-hidden>·</span>
        <strong>{exactCount(a.mentions)}</strong> {plural(a.mentions, 'mention')} here
        <span className="meta-sep" aria-hidden>·</span>
        spans <strong>{a.countries}</strong> {plural(a.countries, 'country', 'countries')}
      </p>

      <a className="read-btn" href={a.url} target="_blank" rel="noopener noreferrer">
        Read story
        <svg viewBox="0 0 16 16" aria-hidden><path d="M4 12 12 4M5.5 4H12v6.5" /></svg>
      </a>
    </article>
  );
}

export default function Dossier({
  view, region, loading, error, selected, onSelect, onDrill, titleMap,
  onOpenSearch, onRetry, onHome, windowHours,
}: Props) {
  const panelRef = useRef<HTMLElement>(null);

  const viewKey = view.level === 'global'
    ? 'global'
    : view.level === 'country'
      ? `country:${view.id}`
      : `admin1:${view.country}:${view.id}`;

  useEffect(() => {
    panelRef.current?.scrollTo({ top: 0 });
  }, [viewKey]);

  const articles = region?.articles ?? [];
  const safeSelected = Math.min(selected, Math.max(0, articles.length - 1));
  const lead = articles[safeSelected];
  const others = useMemo(
    () => articles.map((a, i) => ({ a, i })).filter((x) => x.i !== safeSelected),
    [articles, safeSelected],
  );

  const regionName = region?.name ?? (view.level === 'global' ? 'World' : view.name || '…');
  const windowLabel = region?.windowHours ?? windowHours;

  let levelLabel = 'Worldwide';
  let levelNote: string | null = null;
  if (view.level === 'country') {
    levelLabel = region?.level === 'country' && region.continent ? `Country · ${region.continent}` : 'Country';
    if (region?.level === 'country' && region.children.length > 0) {
      levelNote = `${region.children.length} ${plural(region.children.length, 'region')} with coverage`;
    }
  } else if (view.level === 'admin1') {
    levelLabel = region?.level === 'admin1' ? region.countryName : view.countryName || view.country || 'Region';
  }

  const chooseStory = (i: number) => {
    onSelect(i);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    panelRef.current?.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  };

  const maxScore = articles[0]?.score || 1;
  const showRail = region?.level === 'country' && region.children.length > 0;
  const emptyTitle = view.level === 'global'
    ? 'Nothing on the wire yet'
    : `No stories from ${regionName} in the last ${windowLabel}h`;
  const emptyHint = view.level === 'global'
    ? 'Coverage refreshes every 15 minutes. Check back after the next feed update.'
    : 'Quiet countries stay on the map. Search for another country or head back to the world view.';

  return (
    <aside className="dossier" aria-label="Top stories" aria-busy={loading} ref={panelRef}>
      <header className="dossier-head">
        <div className="dossier-level">{levelLabel}</div>
        <div className="dossier-title-row">
          <h1 className="dossier-name">{regionName}</h1>
          {region?.level === 'country' && region.iso2 && (
            <span className="code-chip" aria-label={`Country code ${region.iso2}`}>{region.iso2}</span>
          )}
        </div>
        <div className="dossier-count">
          {region ? (
            <>
              <strong className="mono">{formatCount(region.count)}</strong> {plural(region.count, 'story', 'stories')}
              <span className="meta-sep" aria-hidden>·</span>
              last {windowLabel}h
              {view.level === 'global' && region.level === 'global' && region.countriesCovered != null && (
                <>
                  <span className="meta-sep" aria-hidden>·</span>
                  {region.countriesCovered} countries
                </>
              )}
            </>
          ) : (
            'Listening to the wire…'
          )}
        </div>
        {levelNote && <div className="dossier-note">{levelNote}</div>}
        {region?.level === 'country' && !region.admin1Available && (
          <div className="dossier-note">
            Province boundaries unavailable here — showing city activity instead.
          </div>
        )}
      </header>

      {error ? (
        <div className="dossier-state" role="alert">
          <div className="state-icon" aria-hidden>!</div>
          <h2>Couldn’t load this view</h2>
          <p>{error}</p>
          <div className="state-actions">
            <button type="button" className="btn-primary" onClick={onRetry}>Try again</button>
            {view.level !== 'global' && (
              <button type="button" className="btn-ghost" onClick={onHome}>Back to world</button>
            )}
          </div>
        </div>
      ) : (loading && !region) || !region ? (
        <div className="skeleton" aria-hidden="true">
          <div className="sk-kicker sk-line w30" />
          <div className="sk-block" />
          <div className="sk-line w90" />
          <div className="sk-line w70" />
          <div className="sk-line w45" />
          <div className="sk-divider" />
          <div className="sk-row"><div className="sk-dot" /><div className="sk-line w75" /></div>
          <div className="sk-row"><div className="sk-dot" /><div className="sk-line w60" /></div>
          <div className="sk-row"><div className="sk-dot" /><div className="sk-line w80" /></div>
        </div>
      ) : articles.length === 0 ? (
        <div className="dossier-state">
          <div className="state-icon quiet" aria-hidden>◌</div>
          <h2>{emptyTitle}</h2>
          <p>{emptyHint}</p>
          <div className="state-actions">
            <button type="button" className="btn-primary" onClick={onOpenSearch}>Find a country</button>
            {view.level !== 'global' && (
              <button type="button" className="btn-ghost" onClick={onHome}>Back to world</button>
            )}
          </div>
        </div>
      ) : (
        <>
          {showRail && region.level === 'country' && (
            <section className="region-rail" aria-label="Top regions in this country">
              <div className="rail-head">
                <span className="rail-title">Top regions</span>
                <span className="rail-count">{region.children.length} active</span>
              </div>
              <div className="rail-chips">
                {region.children.slice(0, 7).map((c, i) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`rail-chip${i === 0 ? ' lead' : ''}`}
                    onClick={() => onDrill(c.id)}
                    title={c.top ? `${c.name}: ${headline(c.top, titleMap)}` : c.name}
                  >
                    <span className="rail-name">{c.name}</span>
                    <span className="rail-num mono">{formatCount(c.count)}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {lead && <LeadCard a={lead} rank={safeSelected} titleMap={titleMap} />}

          {others.length > 0 && (
            <section className="runners" aria-label="More top stories">
              <div className="runners-head">
                <span className="runners-title">Ranked by coverage here</span>
                <span className="runners-count mono">{articles.length}</span>
              </div>
              <ol className="runners-list">
                {others.map(({ a, i }) => (
                  <li key={a.url}>
                    <button
                      type="button"
                      className="runner"
                      onClick={() => chooseStory(i)}
                      aria-label={`Show story ranked ${i + 1}: ${headline(a, titleMap)}`}
                    >
                      <span className="runner-rank mono">{String(i + 1).padStart(2, '0')}</span>
                      <span className="runner-body">
                        <span className="runner-title">{headline(a, titleMap)}</span>
                        <span className="runner-meta">
                          {a.domain}
                          <span className="meta-sep" aria-hidden>·</span>
                          {formatAge(a.ageHours)}
                          <span className="meta-sep" aria-hidden>·</span>
                          {a.sources} {plural(a.sources, 'outlet')}
                        </span>
                      </span>
                      <span className="runner-bar" aria-hidden>
                        <span
                          className="runner-bar-fill"
                          style={{ width: `${Math.max(5, Math.min(100, (a.score / maxScore) * 100))}%` }}
                        />
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </>
      )}
    </aside>
  );
}
