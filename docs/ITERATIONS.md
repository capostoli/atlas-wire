# Iteration log

Each iteration aims for an order-of-magnitude step up in product, performance and
engineering process — not a coat of paint.

## v0.1 — baseline prototype

- Live GDELT GKG ingestion (English feed), 6-hour rolling window.
- Four-level drill-down (world → continent → country → ADM1) on a CARTO raster basemap.
- Dossier with lead story, runners-up, og:title resolution over SSE.
- No git history, no tests, no CI.

Known problems found while auditing v0.1:

1. CARTO raster tiles render **“API key required”** watermarks.
2. World view hides countries behind a continent click; the product is “top news per country”.
3. Ranking is dominated by listicles and syndicated copy: the top US story was a burger promotion.
4. Every resolved headline replaced the region object, rebuilding all map markers and GeoJSON sources.
5. Countries boundary payload: 2.28 MB raw, 4.80 MB USA ADM1, no compression.
6. Cold world endpoint took 2.7 s; feed parsing ran on the API thread.
7. Single 1.30 MB JS bundle (363 KB gzip); one-second clock tick re-rendered the whole app.
8. English-only feed misses local-language reporting in most countries.
9. No search, no deep links, no error/offline states, no automated checks.

## v0.2 — country-first live map (this iteration)

**Product / UI**

- World view is now a country choropleth: hover any country for its top headline and
  coverage count; click to open the country immediately. Continents removed from the
  navigation stack (`world → country → state/province`).
- OpenFreeMap vector dark basemap, tuned to the chartroom palette; no tiles are
  watermarked. Custom attribution stays visible beside the dossier.
- Searchable country palette (`/`, `⌘K` / `Ctrl+K`) with keyboard navigation and
  live story counts; shareable URLs + browser back/forward; `Esc` goes up a level.
- Redesigned dossier: regional rail for top provinces, lead story with outlet /
  mention / spread metrics, ranked runners excluding the active lead, tone chips,
  language label, skeleton/empty/error states, and mobile bottom sheet.
- Map controls, hover tooltips for regions and cities, hazard layer toggles,
  warming overlay with real backfill progress, reconnecting toast, reduced-motion
  support and visible focus states.

**Data & ranking**

- Added GDELT translingual feed: ~70k unique stories in the 6-hour window vs ~26k
  English-only, with local-language outlets in France, Germany, Spain, Italy, Brazil,
  India and beyond. Language is shown on the lead card.
- Story clustering by URL-slug fingerprint; coverage = distinct outlets, capped by
  per-outlet diversity. Ranking adds region focus, GDELT location-type weights,
  soft-news damping, location-farm penalty, and specificity damping for
  country-adjective-only clusters.
- GKG parser now dedupes repeated locations into mention counts (instead of counting
  raw repeated entries up to a cap), strips theme character offsets, extracts
  `srclc` language, canonicalizes URLs, and handles apostrophes inside `og:title`.
- Deterministic sentence-case slug humanizer for sites that block bots.
- Country short names (United States, China, DR Congo, etc.) and fixed FIPS
  overrides (Kosovo, Somaliland).

**Performance**

Measured on the same machine / local server, v0.1 baseline vs v0.2:

| Metric | v0.1 | v0.2 |
| --- | --- | --- |
| Countries boundary payload | 2.28 MB raw | 762 KB raw → **282 KB gzip** |
| USA ADM1 boundary payload | 4.80 MB raw | 1.67 MB raw → **548 KB gzip** |
| Initial JS (gzip) | 363 KB (single bundle) | **80 KB** + lazy MapLibre chunk (290 KB gzip) |
| Initial CSS (gzip) | 12.8 KB | 6.5 KB + lazy Map CSS 10 KB |
| World API (full window) | 2.7 s cold (12k English stories) | **~0.3–0.9 s cold, ~0.2 s warm** (70k stories, gzip 56 KB) |
| Title update cost | rebuilt all markers + GeoJSON + React tree | batched 4 Hz, **0 marker/geometry rebuilds**, memoized map |
| Feed ingest | O(all articles) reindex per file on API thread | O(new articles) + worker thread parse |
| ADM1 assignment | point-in-polygon over every feature × loc, every generation | 2° spatial grid + memoized location→region |
| Backfill | ~50 s, blocks API | ~45 s for both feeds (~42 slots), API stays responsive |

**Process**

- Git repo initialized; baseline committed separately, then v0.2.
- GitHub repo: https://github.com/capostoli/atlas-wire
- 20 unit tests via `node:test` (no network needed) covering parser, slug/title
  humanizer, clustering, ranking, incremental store and geometry/boundary logic.
- `npm run check` = TypeScript + tests + production build; GitHub Actions CI runs it.
- README rewritten (product, ranking formula, API, config, layout, attribution);
  this iteration log added.

## Next candidate iterations

1. **Semantic story clustering** across differently-worded headlines (MinHash/LSH or
   embeddings) and dedupe of same-domain article variants; cap network-cluster
   inflation (e.g. one owner with 60 regional titles).
2. **More local sources** per country (RSS/ReliefWeb), language filter, and
   source-country weighting from domain/language.
3. **Time scrubber** over the rolling window + per-country trend sparkline.
4. **Hosted demo** (container deploy) with persistent boundary/title caches and
   Playwright smoke tests in CI.
