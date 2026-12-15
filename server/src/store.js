import { config } from './config.js';
import { bus, log } from './util.js';

export const store = {
  /** url -> article record */
  articles: new Map(),
  /** FIPS country code -> [url] */
  byCountry: new Map(),
  lastFileTs: null,
  loadedSlots: new Set(),
  filesLoaded: 0,
  backfill: { done: 0, total: 0, active: false },
  generation: 0,
};

export function ingest(articles, fileTs) {
  let added = 0, updated = 0;
  for (const a of articles) {
    const prev = store.articles.get(a.url);
    if (prev) {
      if (a.date >= prev.date) {
        a.title = prev.title;
        a.titleState = prev.titleState;
        store.articles.set(a.url, a);
        updated++;
      }
    } else {
      store.articles.set(a.url, a);
      added++;
    }
  }
  evict();
  rebuildIndexes();
  if (fileTs) {
    store.loadedSlots.add(fileTs);
    if (!store.lastFileTs || fileTs > store.lastFileTs) store.lastFileTs = fileTs;
  }
  store.filesLoaded++;
  store.generation++;
  bus.emit('feed');
  log(`ingest ${fileTs}: +${added} new, ${updated} updated -> ${store.articles.size} articles`);
}

function evict() {
  const cutoff = Date.now() - config.windowHours * 3600e3;
  for (const [url, a] of store.articles) {
    if (a.date < cutoff) store.articles.delete(url);
  }
  if (store.articles.size > config.maxArticles) {
    const sorted = [...store.articles.values()].sort((x, y) => x.date - y.date);
    const excess = store.articles.size - config.maxArticles;
    for (let i = 0; i < excess; i++) store.articles.delete(sorted[i].url);
  }
}

function rebuildIndexes() {
  store.byCountry.clear();
  for (const a of store.articles.values()) {
    for (const cc of a.ccs) {
      let arr = store.byCountry.get(cc);
      if (!arr) { arr = []; store.byCountry.set(cc, arr); }
      arr.push(a.url);
    }
  }
}
