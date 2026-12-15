# Atlas Wire — real-time world news on a living map

Atlas Wire combines a real interactive world map with real, live news articles.
Every article is geolocated (country, state/province, city) by the GDELT Project,
so you can drill from the **whole world → continent → country → state/province**
and see the **biggest story in each region**, ranked by how heavily it is being
covered there.

## Quick start

Requires Node.js 20+ (built and tested on Node 25).

```bash
npm install
npm run dev
```

Open **http://localhost:5173**. The server (port 8787) downloads the newest
15-minute GDELT file first — the map lights up within seconds — then backfills
the last 6 hours of news in the background.

For a production-style single process:

```bash
npm start        # builds the client, serves everything on http://127.0.0.1:8787
```

## How it works

```
GDELT GKG 2.0 feed ──► Node server ──► REST + SSE ──► React + MapLibre GL
(every 15 min,          │                               │
 ~3 MB zipped,          ├─ parses & geolocates articles ├─ choropleth drill-down
 no API key)            ├─ rolling 6 h window           ├─ lead-story dossier
                        ├─ ranks per region             ├─ live title updates
USGS earthquakes ──────►├─ hazard layers                └─ hover tooltips
NASA EONET events ─────►┘
```

### Data sources (all free, no API keys)

| Source | What it provides | Update cadence |
| --- | --- | --- |
| [GDELT GKG 2.0](https://www.gdeltproject.org/) | Every monitored news article worldwide, with locations (lat/lon, country, ADM1), tone, themes, social image, URL — 65 languages machine-translated | 15 minutes |
| [Natural Earth](https://www.naturalearthdata.com/) | Country boundaries, continents, FIPS↔ISO mapping (public domain) | static |
| [geoBoundaries](https://www.geoboundaries.org/) | State/province (ADM1) boundaries for every country, loaded on demand | static |
| [USGS](https://earthquake.usgs.gov/) | M2.5+ earthquakes, last 24 h (toggleable layer) | 5 minutes |
| [NASA EONET](https://eonet.gsfc.nasa.gov/) | Open natural events: wildfires, storms, volcanoes, floods (toggleable layer) | 15 minutes |
| CARTO / OpenStreetMap | Dark basemap tiles | live |

GKG records carry URLs but no headlines, so the server resolves titles in the
background: it reads `og:title` from the article page (cached on disk), with an
instant fallback that humanizes the URL slug. Resolved titles stream to the
browser over Server-Sent Events.

### The four levels

1. **World** — continents shaded by story volume; click a continent.
2. **Continent** — countries shaded by volume; click a country.
3. **Country** — states/provinces shaded by volume (point-in-polygon assignment
   of every location an article mentions); city activity points; click a province.
4. **State / province** — city-level activity points and the region's ranked stories.

Navigate with clicks, the breadcrumb, or **Esc** to go up one level.

### Ranking — "the biggest story here"

```
score = (1 + ln(1 + mentionsInRegion))   how heavily the article covers this region
      × exp(−ageHours / 8)               recency decay
      × (1 + 0.15 × ln(1 + spread))      global spread (countries + locations mentioned)
```

Top lists are source-diverse (max 2 articles per outlet). The dossier shows the
lead story with a "why it leads" breakdown, then the runners-up; clicking a
runner-up promotes it to the lead card. The API already accepts `?n=` (1–25)
for the future top-N toggle.

## Configuration

Environment variables (server):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8787` | Server port |
| `WINDOW_HOURS` | `6` | Rolling news window kept in memory |
| `MAX_ARTICLES` | `150000` | Hard cap on stored articles |

## Project layout

```
server/src/
  feed.js          GDELT lastupdate watcher, download, 404 walk-back, backfill
  gdelt/gkg.js     GKG 2.0 TSV parser (locations, tone, themes, images)
  store.js         rolling window, dedupe, country index
  regions.js       relevance scoring + region responses (cached 60 s)
  boundaries.js    geoBoundaries ADM1 cache + point-in-polygon assignment
  titles.js        og:title resolver, slug fallback, disk cache, SSE push
  geo/countries.js Natural Earth loading, FIPS→ISO3, continent grouping
  extras.js        USGS + NASA EONET pollers
client/src/
  map/MapView.tsx  MapLibre map: choropleth, labels, tooltips, hazard layers
  components/      breadcrumb, dossier panel, legend/status
  App.tsx          navigation stack, live SSE state, data joining
```

## Roadmap

- **Top-N toggle** in the dossier (API support already in place)
- GDELT DOC 2.0 enrichment for mainstream headlines (rate-limited, queued)
- More free sources: ReliefWeb humanitarian reports, outlet RSS feeds
- Story clustering (dedupe the same story across outlets)
- ADM2 (county/district) level for selected countries
- Time scrubber over the rolling window

## Attribution & terms

- News data: [The GDELT Project](https://www.gdeltproject.org/) — free for any
  use with citation and a link (this app links GDELT in the map attribution).
- Basemap © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, © [CARTO](https://carto.com/attributions).
- Boundaries: [Natural Earth](https://www.naturalearthdata.com/) (public domain) and
  [geoBoundaries](https://www.geoboundaries.org/) (CC BY 4.0).
- Earthquakes: [USGS](https://earthquake.usgs.gov/). Natural events: [NASA EONET](https://eonet.gsfc.nasa.gov/).
