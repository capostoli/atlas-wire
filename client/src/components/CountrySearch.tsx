import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { CountryIndexItem } from '../types';
import { formatCount } from '../api';

interface Props {
  open: boolean;
  onClose: () => void;
  countries: CountryIndexItem[];
  onSelect: (id: string) => void;
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function SearchIcon() {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="8.5" cy="8.5" r="5.2" />
      <path d="m12.6 12.6 4 4" />
    </svg>
  );
}

export default function CountrySearch({ open, onClose, countries, onSelect }: Props) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  const results = useMemo(() => {
    const q = norm(query.trim());
    if (!q) {
      return [...countries].filter((c) => c.count > 0).sort((a, b) => b.count - a.count).slice(0, 8);
    }
    const scored: { c: CountryIndexItem; rank: number }[] = [];
    for (const c of countries) {
      const name = norm(c.name);
      const code = norm(c.iso2 || c.id);
      const iso = norm(c.id);
      let rank = -1;
      if (code === q || iso === q) rank = 0;
      else if (name === q) rank = 1;
      else if (name.startsWith(q)) rank = 2;
      else if (name.includes(q)) rank = 3;
      else if (norm(c.continent).includes(q)) rank = 5;
      else if (iso.startsWith(q)) rank = 4;
      if (rank >= 0) scored.push({ c, rank });
    }
    scored.sort((a, b) => a.rank - b.rank || b.c.count - a.c.count || a.c.name.localeCompare(b.c.name));
    return scored.slice(0, 40).map((x) => x.c);
  }, [countries, query]);

  useEffect(() => {
    setActive((i) => (i >= results.length ? 0 : i));
  }, [results]);

  useEffect(() => {
    if (!open || !results[active]) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open, results]);

  if (!open) return null;

  const choose = (id: string) => {
    onSelect(id);
    onClose();
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length) setActive((i) => (i + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) setActive((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[active]) choose(results[active].id);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search countries">
        <div className="palette-input-row">
          <SearchIcon />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={onKeyDown}
            placeholder="Search a country — try France, Brazil, Kenya…"
            role="combobox"
            aria-expanded="true"
            aria-controls="country-results"
            aria-autocomplete="list"
            aria-activedescendant={results[active] ? `country-opt-${results[active].id}` : undefined}
            spellCheck={false}
            autoComplete="off"
          />
          <kbd className="kbd">Esc</kbd>
        </div>

        <div className="palette-label">
          {query.trim() ? `${results.length} ${results.length === 1 ? 'match' : 'matches'}` : 'Most covered right now'}
        </div>

        {results.length === 0 ? (
          <div className="palette-empty">
            <p>No country matches “{query.trim()}”.</p>
            <span>Try a country name, continent, or three-letter code like GBR.</span>
          </div>
        ) : (
          <ul className="palette-list" id="country-results" role="listbox" ref={listRef}>
            {results.map((c, i) => (
              <li
                key={c.id}
                id={`country-opt-${c.id}`}
                role="option"
                aria-selected={i === active}
                data-idx={i}
                className={`palette-item${i === active ? ' active' : ''}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => { e.preventDefault(); choose(c.id); }}
              >
                <span className="code-chip" aria-hidden>{c.iso2 || c.id}</span>
                <span className="palette-item-main">
                  <span className="palette-item-name">{c.name}</span>
                  <span className="palette-item-meta">{c.continent}</span>
                </span>
                <span className="palette-item-count">
                  {c.count > 0 ? `${formatCount(c.count)} ${c.count === 1 ? 'story' : 'stories'}` : 'Quiet'}
                </span>
                <span className="palette-enter" aria-hidden>↵</span>
              </li>
            ))}
          </ul>
        )}

        <div className="palette-foot" aria-hidden="true">
          <span><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> move</span>
          <span><kbd className="kbd">↵</kbd> open country</span>
          <span><kbd className="kbd">esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}
