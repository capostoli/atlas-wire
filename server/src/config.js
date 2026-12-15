import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT || 8787),
  host: process.env.HOST || '127.0.0.1',
  // Rolling news window kept in memory
  windowHours: Number(process.env.WINDOW_HOURS || 6),
  maxArticles: Number(process.env.MAX_ARTICLES || 150000),
  defaultTopN: 10,
  maxTopN: 25,
  titleConcurrency: Number(process.env.TITLE_CONCURRENCY || 10),
  // Include GDELT's translingual feed (local-language outlets worldwide)
  includeTranslated: process.env.TRANSLATED_FEED !== '0',
  dataDir: path.resolve(__dirname, '../data'),
  boundariesDir: path.resolve(__dirname, '../data/boundaries'),
  gdelt: {
    lastUpdate: 'https://data.gdeltproject.org/gdeltv2/lastupdate.txt',
    fileUrl: (ts, kind = 'eng') =>
      kind === 'trans'
        ? `https://data.gdeltproject.org/gdeltv2/${ts}.translation.gkg.csv.zip`
        : `https://data.gdeltproject.org/gdeltv2/${ts}.gkg.csv.zip`,
  },
  ne: {
    countries50m:
      'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson',
  },
  geoBoundaries: (iso3) =>
    `https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/main/releaseData/gbOpen/${iso3}/ADM1/geoBoundaries-${iso3}-ADM1_simplified.geojson`,
  usgs: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson',
  eonet: 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=300',
};
