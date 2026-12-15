import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalUrl, parseGkg } from '../src/gdelt/gkg.js';

function fields(overrides = {}) {
  const f = Array(27).fill('');
  f[1] = '20261215120000';
  f[3] = 'www.Example.com';
  f[4] = 'https://example.com/news/trump-meets-putin?utm_source=x&id=7#top';
  f[8] = 'TAX_FNCACT_PRESIDENT,12;POLITICS,44;TAX_FNCACT_PRESIDENT,90';
  f[10] = [
    '3#Washington, District of Columbia, United States#US#USDC#11001#38.8951#-77.0364#USDC#12',
    '3#Washington, District of Columbia, United States#US#USDC#11001#38.8951#-77.0364#USDC#45',
    '1#United States#US###39.76#-98.5#US#1',
    '3#Washington, District of Columbia, United States#US#USDC#11001#38.8951#-77.0364#USDC#90',
  ].join(';');
  f[15] = '-2.512,0.5,1.2,10.0,5.0,2.0';
  f[18] = 'https://cdn.example.com/share.jpg';
  f[20] = 'https://cdn.example.com/social.jpg';
  f[25] = 'srclc:hrv;eng:GT-HRV 1.0';
  for (const [k, v] of Object.entries(overrides)) f[Number(k)] = v;
  return f.join('\t');
}

test('parseGkg collapses repeated locations into mention counts', () => {
  const [a] = parseGkg(fields());
  assert.equal(a.locs.length, 2, 'three Washington entries collapse into one');
  const dc = a.locs.find((l) => l.t === 3);
  assert.equal(dc.n, 3);
  assert.equal(a.nLocs, 2);
  assert.equal(a.nMentions, 4);
  assert.deepEqual([...a.ccs], ['US']);
  assert.equal(a.domain, 'example.com');
});

test('parseGkg strips tracking params, hash and parses themes + language', () => {
  const [a] = parseGkg(fields());
  assert.equal(a.url, 'https://example.com/news/trump-meets-putin?id=7');
  assert.equal(a.locs[0].name, 'Washington, District of Columbia, United States');
  assert.deepEqual(a.themes, ['TAX_FNCACT_PRESIDENT', 'POLITICS'], 'char offsets stripped, duplicates removed');
  assert.equal(a.lang, 'hrv');
  assert.equal(a.image, 'https://cdn.example.com/social.jpg');
  assert.equal(a.date, Date.UTC(2026, 11, 15, 12, 0, 0));
  assert.equal(a.tone, -2.512);
});

test('parseGkg skips ungeolocated articles and zero coordinates', () => {
  const empty = fields({ 10: '' });
  const zero = fields({ 10: '1#Nowhere#XX###0#0#XX#0' });
  const ok = fields({});
  const out = parseGkg([empty, zero, ok].join('\n'));
  assert.equal(out.length, 1);
});

test('canonicalUrl removes tracking noise but keeps real query params', () => {
  assert.equal(
    canonicalUrl('https://example.com/a?utm_medium=social&fbclid=abc&page=2#frag'),
    'https://example.com/a?page=2',
  );
  assert.equal(canonicalUrl('ftp://example.com/a'), null);
  assert.equal(canonicalUrl('not a url'), null);
});
