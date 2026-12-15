import { config } from './config.js';
import { bus, log } from './util.js';
import { computeStoryKey, isPressRelease, isSoftStory } from './stories.js';
import { slugTitle } from './titles.js';

export const store = {
  /** canonical url -> article record */
  articles: new Map(),
  /** GDELT FIPS country code -> Set<url> (maintained incrementally) */
  byCountry: new Map(),
  lastFileTs: null,
  lastTranslatedFileTs: null,
  loadedSlots: new Set(),
  filesLoaded: 0,
  translationFilesLoaded: 0,
  backfill: { done: 0, total: 0, active: false },
  generation: 0,
};

function indexAdd(article) {
  for (const cc of article.ccs) {
    let set = store.byCountry.get(cc);
    if (!set) { set = new Set(); store.byCountry.set(cc, set); }
    set.add(article.url);
  }
}

function indexRemove(article) {
  for (const cc of article.ccs) {
    const set = store.byCountry.get(cc);
    if (!set) continue;
    set.delete(article.url);
    if (set.size === 0) store.byCountry.delete(cc);
  }
}

function removeArticle(url, article) {
  store.articles.delete(url);
  indexRemove(article);
}

/**
 * Merge a parsed GDELT file into the rolling window.
 * Indexes are updated incrementally: an ingest is O(new articles), never O(all articles).
 */
export function ingest(articles, fileTs, kind = 'eng') {
  let added = 0, updated = 0;
  for (const a of articles) {
    a.hasSlug = !!slugTitle(a.url);
    a.storyKey = a.hasSlug ? computeStoryKey(a.url) : null;
    a.soft = isSoftStory(a);
    a.pr = isPressRelease(a);
    const prev = store.articles.get(a.url);
    if (!prev) {
      store.articles.set(a.url, a);
      indexAdd(a);
      added++;
      continue;
    }
    if (a.date < prev.date) continue;
    // Keep the country index consistent if the new snapshot mentions different places.
    indexRemove(prev);
    store.articles.set(a.url, a);
    indexAdd(a);
    updated++;
  }
  evict();
  if (fileTs) {
    store.loadedSlots.add(`${fileTs}:${kind}`);
    if (kind === 'eng') {
      if (!store.lastFileTs || fileTs > store.lastFileTs) store.lastFileTs = fileTs;
      store.filesLoaded++;
    } else {
      if (!store.lastTranslatedFileTs || fileTs > store.lastTranslatedFileTs) store.lastTranslatedFileTs = fileTs;
      store.translationFilesLoaded++;
    }
  }
  store.generation++;
  bus.emit('feed');
  log(`ingest ${kind} ${fileTs}: +${added} new, ${updated} updated -> ${store.articles.size} articles`);
}

function evict() {
  const cutoff = Date.now() - config.windowHours * 3600e3;
  for (const [url, a] of store.articles) {
    if (a.date < cutoff) removeArticle(url, a);
  }
  if (store.articles.size > config.maxArticles) {
    const sorted = [...store.articles.values()].sort((x, y) => x.date - y.date);
    const excess = store.articles.size - config.maxArticles;
    for (let i = 0; i < excess; i++) removeArticle(sorted[i].url, sorted[i]);
  }
}
