import test from 'node:test';
import assert from 'node:assert/strict';
import { computeStoryKey, isSoftStory, tokenizeHeadline } from '../src/stories.js';
import { humanizeSlug, slugTitle } from '../src/titles.js';

test('slugTitle humanizes readable slugs and strips CMS prefixes and id tails', () => {
  assert.equal(
    slugTitle('https://www.example.co.uk/news/national/26821426.donald-trump-agrees-sit-deposition/'),
    'Donald Trump agrees sit deposition',
  );
  assert.equal(
    slugTitle('https://www.tz.de/politik/rundfunkstaatsvertraege-sachsen-anhalt-beraet-ueber-kuendigung-zr-94640990.html'),
    'Rundfunkstaatsvertraege sachsen anhalt beraet ueber kuendigung',
  );
  assert.equal(slugTitle('https://example.com/2026/12/15/'), null, 'numeric-only path has no headline');
  assert.equal(slugTitle('https://example.com/a/12345678'), null);
});

test('humanizeSlug restores acronyms, proper nouns and phrases without title-casing everything', () => {
  assert.equal(humanizeSlug('trump says bbc lawsuit may head to new york'), 'Trump says BBC lawsuit may head to New York');
  assert.equal(humanizeSlug('south korea and united states hold g20 talks'), 'South Korea and United States hold G20 talks');
  assert.equal(humanizeSlug('bp cut costs gbp4 7bn'), 'BP cut costs GBP4 7bn');
});

test('computeStoryKey clusters identical slugs across outlets, ignores numbering noise', () => {
  const a = computeStoryKey('https://a.example/news/trump-meets-putin-in-paris/');
  const b = computeStoryKey('https://b.example/world/2026-12-15-trump-meets-putin-in-paris/');
  assert.ok(a);
  assert.equal(a, b);
  assert.equal(a, 'trump meets putin paris');
  assert.equal(computeStoryKey('https://example.com/12345/'), null);
});

test('short or generic slugs do not cluster unrelated articles', () => {
  const a = computeStoryKey('https://example.com/news/today/');
  assert.equal(a, null);
  assert.equal(tokenizeHeadline('The quick brown fox jumps over the lazy dog').join(' '), 'quick brown fox jumps lazy dog');
});

test('isSoftStory damps listicles, lifestyle and deals content', () => {
  assert.equal(isSoftStory({ url: 'https://example.com/life/awesome-gifts-you-didnt-know-were-vegan/' }), true);
  assert.equal(isSoftStory({ url: 'https://example.com/food/best-christmas-towns-in-america/' }), true);
  assert.equal(isSoftStory({ url: 'https://example.com/news/parliament-passes-budget/' }), false);
});
