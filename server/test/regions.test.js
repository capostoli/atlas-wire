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

const emptyOutlets = { networkOf: new Map(), networks: new Map(), homes: new Map() };

test('rankStories counts independent newsrooms, not syndicated domains', () => {
  const outlets = {
    networkOf: new Map([['chain-a.co.uk', 'chain-a.co.uk'], ['chain-b.co.uk', 'chain-a.co.uk'], ['chain-c.co.uk', 'chain-a.co.uk']]),
    networks: new Map(), homes: new Map(),
  };
  const mk = (d, key) => article({ url: `https://${d}/news/${key.replace(/ /g, '-')}/`, domain: d, storyKey: key });
  const entries = [
    ...['chain-a.co.uk', 'chain-b.co.uk', 'chain-c.co.uk'].map((d) => entry(mk(d, 'wire copy story'), 3)),
    entry(mk('indie-one.com', 'big local story'), 3),
    entry(mk('indie-two.com', 'big local story'), 3),
  ];
  const out = rankStories(entries, 5, { now: NOW, ensure: false, outlets, merge: false });
  const wire = out.find((o) => o.url.includes('wire-copy'));
  const local = out.find((o) => o.url.includes('big-local'));
  assert.equal(wire.sources, 1, 'three chain titles = one newsroom');
  assert.equal(wire.outlets, 3);
  assert.equal(local.sources, 2);
  assert.equal(out[0], local, 'two independent newsrooms beat one syndicated chain');
});

test('home-press weighting prefers domestic coverage and damps stories anchored elsewhere', () => {
  const outlets = {
    ...emptyOutlets,
    homes: new Map([['lemonde.fr', 'FR'], ['franceinfo.fr', 'FR'], ['bcpaper.ca', 'CA'], ['bcother.ca', 'CA']]),
  };
  const fr = (d) => article({ url: `https://${d}/politique/loi-cybersecurite-adoptee/`, domain: d, storyKey: 'loi cybersecurite adoptee', ccs: new Set(['FR']) });
  const ca = (d) => article({ url: `https://${d}/news/cancer-screening-rural-bc/`, domain: d, storyKey: 'cancer screening rural', ccs: new Set(['CA', 'FR']) });
  const entries = [entry(fr('lemonde.fr'), 2), entry(fr('franceinfo.fr'), 2), entry(ca('bcpaper.ca'), 2), entry(ca('bcother.ca'), 2)];
  const out = rankStories(entries, 5, { now: NOW, ensure: false, outlets, homeCodes: new Set(['FR']), merge: false });
  assert.equal(out[0].domain.endsWith('.fr'), true);
  assert.equal(out[0].domestic, 2);
  assert.ok(out[1].score < out[0].score * 0.6, 'Canadian story about Canada is heavily damped in France');
});

test('mergeSimilarClusters joins differently-slugged write-ups of one event', () => {
  const a1 = article({ url: 'https://one.example/world/russia-ukraine-begin-largest-prisoner-exchange-war/', domain: 'one.example', storyKey: 'russia ukraine begin largest' });
  const a2 = article({ url: 'https://two.example/news/russia-ukraine-largest-prisoner-exchange-war-begins/', domain: 'two.example', storyKey: 'russia ukraine largest prisoner' });
  const b = article({ url: 'https://three.example/news/parliament-passes-annual-budget-bill/', domain: 'three.example', storyKey: 'parliament passes annual budget' });
  const out = rankStories([entry(a1, 3), entry(a2, 3), entry(b, 3)], 5, { now: NOW, ensure: false, outlets: emptyOutlets });
  assert.equal(out.length, 2);
  assert.equal(out[0].sources, 2);
});

test('detail mode lists one "also reported by" link per other newsroom', () => {
  const mk = (d) => article({ url: `https://${d}/news/storm-hits-coast-tonight/`, domain: d, storyKey: 'storm hits coast' });
  const out = rankStories(['a.com', 'b.com', 'c.com'].map((d) => entry(mk(d), 3)), 1, {
    now: NOW, ensure: false, outlets: emptyOutlets, detail: true,
  });
  assert.equal(out[0].related.length, 2);
  assert.ok(out[0].related.every((r) => r.domain !== out[0].domain));
});
