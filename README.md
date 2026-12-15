# Atlas Wire — top news for every country, live on one map

**Repo:** [github.com/capostoli/atlas-wire](https://github.com/capostoli/atlas-wire)

Atlas Wire turns the newest GDELT news firehose into a single, legible world map.
Every country is shaded by live story volume; hover any country to read its top
headline, click to open its dossier, then drill from **world → country → state/province**
with city-level activity on top.

![Atlas Wire v0.2](https://img.shields.io/badge/iteration-v0.2%20%C2%B7%20country--first-F5B841) ![CI](https://github.com/capostoli/atlas-wire/actions/workflows/ci.yml/badge.svg)

**Live demo (GitHub Pages):** https://capostoli.github.io/atlas-wire/ — a static
snapshot re-exported from GDELT every 30 minutes (see [Static deployment](#static-deployment-github-pages)).

## Quick start

Requires Node.js 20+ (tested on Node 25).

```bash
npm install
npm run dev        # server :8787 + client http://localhost:5173
```

Production-style single process:

```bash
npm start          # builds the client and serves everything on http://127.0.0.1:8787
```

No API keys are required. On startup the server loads the newest English and
translingual GDELT GKG files (the map is live in ~2 seconds), then backfills the
rolling 6-hour window in the background (~45 seconds, ~70k stories from ~235
countries at the time of writing).

## What changed in v0.3 — truthful coverage

v0.2 counted *domains*. One Newsquest wire story reprinted on 119 local UK
sites looked like the biggest story on Earth, and Big News Network press
releases topped Japan and Australia. v0.3 measures **independent newsrooms**
and **home press**:

| Area | v0.2 | v0.3 |
| --- | --- | --- |
| **Coverage metric** | Distinct domains (Newsquest = 119 "outlets") | **Independent newsrooms**: syndication networks learned from the live data and collapsed (98 networks / 1,071 domains detected in ~150 ms) |
| **Country relevance** | Any outlet mentioning a place | **Home-press weighting**: outlet home country from ccTLD or its own coverage; foreign-only stories damped by the country's domestic press share; stories "anchored elsewhere" (a B.C. paper mentioning "Paris") damped |
| **Clustering** | URL-slug fingerprint only, Latin script only | + **headline-similarity merge** of top candidates; Unicode tokenizer, so Russian/Greek/Arabic stories cluster |
| **Quality filters** | Soft-news slugs (all members) | Majority-vote soft news, **press-release detection**, untitled-story damping, more entertainment patterns |
| **Headlines** | `… \| NPR & Houston Public Media`, hash/date junk in slugs | Outlet-suffix stripping by brand match; slug hash/UUID/base32/date cleanup |
| **Trends** | None | 30-min **coverage sparkline** per country + **surge** (recent share of world coverage vs usual — robust to feed lag) |
| **Map** | Volume choropleth | **Volume / Surging** switch; tooltips show surge; world dossier gets a **Surging now** rail |
| **Lead story** | One link | **Also reported by**: one link per other newsroom (original language shown) · newsroom vs syndicated-site counts · "based here" |
| **Provinces** | National-centroid mentions inflated one province (Nouvelle-Aquitaine 3.8k) | Country-level mentions excluded from ADM1 assignment |
| **Keyboard** | `/`, `⌘K`, `Esc` | + `j` / `k` to step through ranked stories |
| **Tests** | 20 | **35** (networks, homes, surge, home-press, merge, titles, press releases) |

## What changed in v0.2 (the 100× iteration)

| Area | v0.1 baseline | v0.2 |
| --- | --- | --- |
| **Map entry** | Continents first; countries only inside a continent | **World map of countries** — hover for the top story, click straight into a country |
| **Basemap** | CARTO raster (now returns “API key required” tiles) | OpenFreeMap vector dark style, re-tinted for Atlas Wire — no key, crisp at every zoom |
| **News coverage** | English feed only (~26k stories) | **English + GDELT translingual feed** (~70k stories, local-language outlets worldwide, language shown on the lead card) |
| **Ranking** | One URL per record; listicles with 80 place tags dominated | **Story clustering by slug fingerprint**, coverage = distinct outlets, focus + specificity weights, soft-news damping, source diversity |
| **Titles** | Raw lowercase slugs when sites block scrapers | Sentence-case humanizer with acronyms/proper nouns; fixed apostrophe-truncating `og:title` parser; worker concurrency 10 |
| **Live updates** | Every resolved headline rebuilt all map markers and GeoJSON | Headlines are batched over SSE and patched into React state; **map geometry, markers and camera never rerender on a title update** |
| **Ingest** | Rebuilt country indexes on every file, parsed on the API thread | Incremental O(new) indexing; download/unzip/parse in a **worker thread**; deduped locations with mention counts |
| **Boundaries** | 2.28 MB countries + 4.80 MB USA ADM1, uncompressed | Pre-simplified (Douglas–Peucker) + gzip: countries **282 KB** on the wire, USA ADM1 **548 KB** |
| **ADM1 assignment** | Brute-force point-in-polygon every generation | Spatial grid + cross-generation location→region memoization |
| **Initial JS** | 1.30 MB (363 KB gzip) single bundle | **257 KB (80 KB gzip)** shell + lazy-loaded MapLibre chunk |
| **Discovery** | Click continents / labels only | Country command palette (`/` or `⌘K`/`Ctrl+K`), shareable URLs (`/country/USA`, `/country/USA/region/...`), breadcrumbs, back/forward, Esc up |
| **UI** | Functional dark map | Redesigned dossier with regional rail, ranked runners, clearer lead metrics, map controls, loading/empty/error/offline states, refresh-safe layout, mobile bottom sheet |
| **Process** | No git, no tests, no CI | GitHub repo, 20 unit tests (`node:test`), TypeScript checks, GitHub Actions CI, documented API and iteration log |

## How it works

```
GDELT GKG 2.0 (English + translingual, every 15 min)
        │
        ▼
Worker thread: download → unzip → parse (dedupe locations, themes, lang)
        │
        ▼
Incremental store: rolling 6h window, url dedupe, FIPS country sets, story keys
        │
        ▼
Ranking engine: story clusters → coverage × recency × focus × spread × damping
        │
        ▼
REST + SSE (compressed, ETag)  ──►  React 19 + lazy MapLibre GL + OpenFreeMap
        │
USGS quakes + NASA EONET ─────────►  toggleable hazard layers
```

### Ranking — “the biggest story here”

GDELT emits one record per article; a single wire story can appear on 100+ sites.
Atlas Wire fingerprints each URL slug (first four meaningful words) into a story
cluster and scores the **story**, not the loudest URL:

```
score = (1 + ln(1 + coverage))            independent newsrooms covering it here
      × exp(−ageHours / 8)                recency (newest record in cluster)
      × (1 + 0.10 ln(1 + mentions))       location mentions here (mild)
      × (1 + 0.08 ln(1 + spread))         countries touched
      × (0.4 + 0.6 × focus)               share of article places inside this region
      × softFactor (0.6)                  listicles / lifestyle / deals heuristic
      × farmFactor                        location-farm damping
      × specificFactor (0.45)             no state/city evidence — only a country adjective
      × localFactor                       home-press weighting (country/province views)
      × foreignOnly                       1 − 0.55 × domestic-press share, if no home newsroom ran it
      × prFactor (0.5) × titleFactor (0.55)  press releases / stories with no readable headline
```

**Newsrooms, not domains.** `outlets.js` learns syndication networks from the
window itself: two domains whose story fingerprints overlap on ≥ 3 stories, and
on ≥ 30 % of the smaller and ≥ 12 % of the larger domain's output, are joined
(union-find). The second ratio stops AP-subscriber chaining into one giant
component. Coverage counts networks; diversity caps two stories per network.

**Home press.** An outlet's home is its ccTLD (vanity TLDs like `.io`/`.co`
ignored) or the country that dominates its own coverage; content-farm networks
whose members disagree get no home. After slug clustering, the top candidates
are merged when their headlines share ≥ 50 % of tokens.

Location types are weighted (state/city 1.0, landmark/water 0.6, country 0.35) to
damp GDELT false positives such as “French” → France. Lead cards report
**newsrooms (sites incl. syndicated copies) · based here · mentions · countries spanned**
and list one "also reported by" link per other newsroom.

### Trends and surge

Articles are bucketed into 12 × 30-minute intervals. Because the translingual
feed lags by up to an hour, **surge** compares a country's *share* of world
coverage in the last 2 h with its share over the whole window (with an additive
prior so tiny countries don't dominate): 1.0 = usual, 2.0 = twice its usual share.

### Data sources (all free, no API keys)

| Source | What it provides | Update cadence |
| --- | --- | --- |
| [GDELT GKG 2.0](https://www.gdeltproject.org/) | Global news articles with locations, tone, themes, image, URL; English + 65-language translingual feed | 15 min (translingual delayed) |
| [Natural Earth](https://www.naturalearthdata.com/) | Country metadata, FIPS↔ISO3 mapping, labels (public domain) | static |
| [geoBoundaries](https://www.geoboundaries.org/) | State/province (ADM1) boundaries, fetched on demand | static |
| [OpenFreeMap](https://openfreemap.org/) / [OpenStreetMap](https://www.openstreetmap.org/copyright) | Vector basemap tiles + labels | live / static |
| [USGS](https://earthquake.usgs.gov/) | M2.5+ earthquakes, last 24 h (toggleable) | 5 min |
| [NASA EONET](https://eonet.gsfc.nasa.gov/) | Open wildfires, storms, volcanoes, floods (toggleable) | 15 min |

GKG records carry URLs but no headlines, so the server resolves titles in the
background (`og:title` / `twitter:title` / `<title>`), caches them in memory and on
disk, and streams results to the browser over SSE. When a site blocks bots, a
sentence-case URL-slug fallback keeps the headline readable.

### URL routes

- `/` — world view
- `/country/USA` — country view
- `/country/USA/region/US-CA` — state/province view

`/` or `⌘K`/`Ctrl+K` opens the country palette. `Esc` goes up one level.

## API

| Endpoint | Description |
| --- | --- |
| `GET /api/regions/world?n=10` | World top stories + every active country (`regions[]` with `top`) |
| `GET /api/regions/country/:iso3?n=10` | Country top stories, ADM1 children with top story, city points |
| `GET /api/regions/admin1/:iso3/:shapeId?n=10` | State/province top stories + city points |
| `GET /api/countries` | Lightweight country index for search |
| `GET /api/boundaries/countries` | Simplified world countries GeoJSON (gzip) |
| `GET /api/boundaries/admin1/:iso3` | Simplified ADM1 GeoJSON (gzip, cached) |
| `GET /api/stream` | SSE: `status`, `title`, `quakes`, `events` |
| `GET /api/status`, `/api/health` | Feed state / liveness |
| `GET /api/article?url=…` | Article detail with locations |
| `GET /api/quakes`, `/api/events` | Hazard layer data |

`n` is clamped to 1–25. `/api/regions/global` remains as a v0.1 alias for `/api/regions/world`.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8787` | Server port |
| `HOST` | `127.0.0.1` | Bind address |
| `WINDOW_HOURS` | `6` | Rolling news window kept in memory |
| `MAX_ARTICLES` | `150000` | Hard cap on stored articles |
| `TITLE_CONCURRENCY` | `10` | Parallel headline fetches |
| `TRANSLATED_FEED` | `1` | Set to `0` to skip the translingual feed |

## Testing & project layout

```bash
npm run typecheck   # client TypeScript
npm test            # 35 server unit tests (node:test, no network)
npm run build       # production client bundle
npm run check       # all three (what CI runs)
```

```
server/src/
  index.js          Express app: API, SSE, compression, static client
  feed.js           GDELT watcher/backfill (English + translingual)
  feedWorker.js     worker thread: download + unzip + parse
  gdelt/gkg.js      GKG 2.0 parser (location dedupe, mention counts, themes, lang)
  store.js          incremental rolling window + country indexes
  stories.js        story fingerprints, soft-news + press-release heuristics
  outlets.js        syndication-network detection + outlet home countries
  trends.js         30-min coverage buckets + surge ratio
  regions.js        newsroom-based ranking, headline merge, world/country/ADM1 responses
  boundaries.js     geoBoundaries cache, spatial grid, ADM1 assignment, city points
  titles.js         og:title resolver, slug humanizer, disk cache, SSE push
  geo/countries.js  Natural Earth loading, short names, FIPS→ISO3
  geo/simplify.js   Ramer–Douglas–Peucker geometry simplification
  extras.js         USGS + NASA EONET pollers
server/test/        unit tests for parser, stories, ranking, store, boundaries
client/src/
  App.tsx           routing/history, SWR data loading, SSE, batched titles
  map/MapView.tsx   MapLibre map: choropleth, markers, tooltips, hazards
  map/baseStyle.ts  OpenFreeMap style tuning + heat ramp
  components/       Topbar, Dossier, Legend, CountrySearch, Sparkline
.github/workflows/  CI (typecheck + test + build)
```

## Static deployment (GitHub Pages)

Pages can only serve files, so [`.github/workflows/pages.yml`](.github/workflows/pages.yml)
acts as the backend. Every 30 minutes (and on every push to `main`) it:

1. builds the client with `VITE_STATIC=1` and `VITE_BASE=/atlas-wire/`, so the app
   reads `data/*.json` instead of `/api` and polls `data/status.json` instead of SSE;
2. runs `node server/src/export.js client/dist/data`, which ingests the full 6-hour
   GDELT window, resolves headlines, and writes the world, every country (≈216) and
   every province (≈1,800) response with the same ranking code as the live server;
3. copies `index.html` to `404.html` so deep links like `/atlas-wire/country/USA` work;
4. deploys with `actions/deploy-pages`. Boundaries and the headline cache persist
   between runs via `actions/cache`.

An export takes ~5 minutes and produces ~2,300 files (~57 MB, served gzipped).
The badge in the top bar shows when the snapshot was exported. GitHub pauses
scheduled workflows after 60 days without repository activity; re-enable it from
the Actions tab or run it manually (`workflow_dispatch`).

## Iteration log

See [docs/ITERATIONS.md](docs/ITERATIONS.md). Next up: cross-language story
linking (translated titles), more local feeds for thin countries (Japan, Korea),
a time scrubber, and a hosted demo deployment.

## Attribution & terms

- News data: [The GDELT Project](https://www.gdeltproject.org/) — free to use with citation and a link.
- Basemap: [OpenFreeMap](https://openfreemap.org/), [OpenMapTiles](https://openmaptiles.org/), © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
- Boundaries: [Natural Earth](https://www.naturalearthdata.com/) (public domain) and [geoBoundaries](https://www.geoboundaries.org/) (CC BY 4.0).
- Earthquakes: [USGS](https://earthquake.usgs.gov/). Natural events: [NASA EONET](https://eonet.gsfc.nasa.gov/).
