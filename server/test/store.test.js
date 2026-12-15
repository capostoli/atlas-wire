import test from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { ingest, store } from '../src/store.js';

function reset() {
  store.articles.clear();
  store.byCountry.clear();
  store.loadedSlots.clear();
  store.filesLoaded = 0;
  store.translationFilesLoaded = 0;
  store.generation = 0;
  store.lastFileTs = null;
  store.lastTranslatedFileTs = null;
}

function rec(url, overrides = {}) {
  return {
    url, domain: 'example.com', date: Date.now() - 60e3, tone: 0, image: '', lang: 'eng',
    locs: [{ t: 3, name: 'Place', cc: 'US', adm1: '', lat: 38, lon: -77, n: 1 }],
    ccs: new Set(['US']), nLocs: 1, nMentions: 1, themes: [], title: null, titleState: 'slug',
    ...overrides,
  };
}

test('ingest indexes countries incrementally and dedupes by url', () => {
  reset();
  const a = rec('https://a.example/news/trump-meets-putin-paris/');
  ingest([a, a], '20261215120000', 'eng');
  assert.equal(store.articles.size, 1);
  assert.equal(store.byCountry.get('US').size, 1);
  assert.equal(store.loadedSlots.has('20261215120000:eng'), true);
  assert.equal(store.generation, 1);
  assert.ok(store.articles.get(a.url).storyKey);
});

test('a newer snapshot replaces an article and re-indexes changed countries', () => {
  reset();
  const url = 'https://a.example/news/trump-meets-putin-paris/';
  const t = Date.now();
  const first = rec(url, { date: t - 180e3 });
  ingest([first], '20261215120000', 'eng');
  const newer = rec(url, {
    date: t - 60e3, ccs: new Set(['FR']),
    locs: [{ t: 3, name: 'Paris', cc: 'FR', adm1: '', lat: 48.85, lon: 2.35, n: 2 }],
  });
  ingest([newer], '20261215121500', 'eng');
  assert.equal(store.articles.size, 1);
  assert.equal(store.byCountry.has('US'), false);
  assert.equal(store.byCountry.get('FR').size, 1);
  // an older snapshot must never overwrite newer data
  const older = rec(url, { date: t - 300e3, ccs: new Set(['DE']) });
  ingest([older], '20261215123000', 'eng');
  assert.deepEqual([...store.byCountry.keys()], ['FR']);
});

test('ingest evicts articles outside the rolling window', () => {
  reset();
  const prevWindow = config.windowHours;
  config.windowHours = 1;
  try {
    const fresh = rec('https://a.example/news/fresh-story-here/', { date: Date.now() - 60e3 });
    const stale = rec('https://b.example/news/stale-story-here/', { date: Date.now() - 2 * 3600e3 });
    ingest([fresh, stale], '20261215120000', 'eng');
    assert.equal(store.articles.size, 1);
    assert.ok(store.articles.has(fresh.url));
    assert.equal(store.byCountry.get('US').size, 1);
  } finally {
    config.windowHours = prevWindow;
  }
});
