import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterScore, rankStories } from '../src/regions.js';

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);

function article(overrides = {}) {
  return {
    url: 'https://example.com/news/default-story-here/',
    domain: 'example.com',
    date: NOW - 3600e3,
    tone: 0,
    image: '',
    lang: 'eng',
    locs: [],
    ccs: new Set(['US']),
    nLocs: 4,
    nMentions: 6,
    themes: [],
    storyKey: 'default story',
    soft: false,
    title: null,
    titleState: 'slug',
    ...overrides,
  };
}

function entry(a, mentions = 4, focus = 1, specific = true) {
  return { a, mentions, focus, specific };
}

const baseMetric = {
  coverage: 1, mentions: 5, countries: 1, newest: NOW, maxLocs: 5, soft: false, focus: 1, specific: true,
};

test('clusterScore rewards coverage, recency, focus and hard news', () => {
  const base = clusterScore(baseMetric, NOW);
  assert.ok(base > 0);
  assert.ok(clusterScore({ ...baseMetric, coverage: 20 }, NOW) > base * 2, 'syndicated coverage matters');
  assert.ok(clusterScore({ ...baseMetric, newest: NOW - 16 * 3600e3 }, NOW) < base, 'stale stories decay');
  assert.ok(clusterScore({ ...baseMetric, soft: true }, NOW) < base, 'soft news is damped');
  assert.ok(clusterScore({ ...baseMetric, focus: 0.2 }, NOW) < base, 'passing mentions are damped');
  assert.ok(clusterScore({ ...baseMetric, specific: false }, NOW) < base, 'country-adjective-only clusters are damped');
  assert.ok(clusterScore({ ...baseMetric, maxLocs: 40 }, NOW) < base, 'location farms are damped');
});

test('rankStories merges one story across outlets and counts distinct outlets', () => {
  const a1 = article({ url: 'https://one.example/news/trump-meets-putin-paris/', domain: 'one.example', date: NOW - 1800e3, nMentions: 8 });
  const a2 = article({ url: 'https://two.example/world/trump-meets-putin-paris/', domain: 'two.example', date: NOW - 600e3, nMentions: 6 });
  const b = article({ url: 'https://three.example/news/parliament-passes-budget/', domain: 'three.example', storyKey: 'parliament passes budget', date: NOW - 900e3, nMentions: 4 });
  const out = rankStories([entry(a1, 5), entry(a2, 3), entry(b, 4)], 5, { now: NOW, ensure: false });
  assert.equal(out.length, 2);
  const lead = out[0];
  assert.ok(lead.title, 'cluster keeps a readable headline');
  assert.equal(lead.sources, 2, 'two outlets, one story');
  assert.equal(lead.mentions, 8, 'mentions are summed across the cluster');
  assert.equal(lead.url, a1.url, 'the most-mentioned member represents the cluster');
  assert.equal(lead.date, a2.date, 'recency uses the newest member');
  assert.equal(out[1].sources, 1);
});

test('rankStories enforces source diversity (max 2 stories per outlet)', () => {
  const entries = [];
  for (let i = 0; i < 6; i++) {
    const a = article({
      url: `https://dominant.example/news/distinct-story-number-${i}/`,
      domain: 'dominant.example',
      storyKey: `distinct story ${i}`,
      date: NOW - i * 60e3,
    });
    entries.push(entry(a, 10 - i));
  }
  const other = article({ url: 'https://other.example/news/some-other-story-here/', domain: 'other.example', storyKey: 'some other story' });
  entries.push(entry(other, 1));
  const out = rankStories(entries, 10, { now: NOW, ensure: false });
  assert.equal(out.filter((a) => a.domain === 'dominant.example').length, 2);
  assert.equal(out.length, 3);
});

test('rankStories filters passing mentions and sorts by score', () => {
  const focused = article({ url: 'https://local.example/news/local-water-crisis/', domain: 'local.example', storyKey: 'local water crisis' });
  const passing = article({ url: 'https://global.example/news/global-gift-guide-2026/', domain: 'global.example', storyKey: 'global gift guide' });
  const out = rankStories([entry(focused, 4, 0.8), entry(passing, 4, 0.05)], 5, { now: NOW, ensure: false });
  assert.deepEqual(out.map((o) => o.domain), ['local.example']);
});
