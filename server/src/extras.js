import { config } from './config.js';
import { bus, fetchWithTimeout, warn, log } from './util.js';

/** Additional free, keyless live sources layered on the map. */

export const extras = {
  quakes: null, // USGS GeoJSON (M2.5+ last day)
  quakesTs: 0,
  events: null, // NASA EONET open natural events
  eventsTs: 0,
};

export async function pollQuakes() {
  try {
    const res = await fetchWithTimeout(config.usgs, {}, 25000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    extras.quakes = await res.json();
    extras.quakesTs = Date.now();
    bus.emit('quakes');
  } catch (e) {
    warn('USGS poll failed:', e.message);
  }
}

export async function pollEvents() {
  try {
    const res = await fetchWithTimeout(config.eonet, {}, 25000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    const out = [];
    for (const e of j.events || []) {
      const geo = (e.geometry || []).filter((g) => g.type === 'Point' && Array.isArray(g.coordinates));
      if (!geo.length) continue;
      const last = geo[geo.length - 1];
      out.push({
        id: e.id,
        title: e.title,
        category: e.categories?.[0]?.title || 'Event',
        date: last.date,
        lon: last.coordinates[0],
        lat: last.coordinates[1],
        magnitude: e.magnitudeValue ?? null,
        magnitudeUnit: e.magnitudeUnit ?? null,
        source: e.sources?.[0]?.url || null,
        link: e.link || null,
      });
    }
    extras.events = out;
    extras.eventsTs = Date.now();
    bus.emit('events');
    log(`EONET: ${out.length} open natural events`);
  } catch (e) {
    warn('EONET poll failed:', e.message);
  }
}

export function startExtras() {
  pollQuakes();
  pollEvents();
  setInterval(pollQuakes, 5 * 60000).unref();
  setInterval(pollEvents, 15 * 60000).unref();
}
