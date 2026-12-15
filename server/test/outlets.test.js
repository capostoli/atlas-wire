import test from 'node:test';
import assert from 'node:assert/strict';
import { detectNetworks, inferHomes, reconcileNetworkHomes, tldCountry } from '../src/outlets.js';

function art(domain, storyKey, ccs = ['US']) {
  return { domain, storyKey, ccs: new Set(ccs) };
}

test('detectNetworks collapses a syndication chain but keeps independent outlets apart', () => {
  const arts = [];
  // A chain of 4 local titles republishing the same 6 wire stories.
  for (const d of ['a-gazette.co.uk', 'b-times.co.uk', 'c-echo.co.uk', 'd-star.co.uk']) {
    for (let i = 0; i < 6; i++) arts.push(art(d, `chain story ${i}`));
  }
  // Two independent papers that each cover one of those stories plus lots of their own.
  for (const d of ['big-independent.com', 'other-paper.com']) {
    arts.push(art(d, 'chain story 0'));
    for (let i = 0; i < 30; i++) arts.push(art(d, `${d} own ${i}`));
  }
  const { networkOf, networks } = detectNetworks(arts);
  assert.equal(networks.size, 1);
  const id = networkOf.get('a-gazette.co.uk');
  for (const d of ['b-times.co.uk', 'c-echo.co.uk', 'd-star.co.uk']) assert.equal(networkOf.get(d), id);
  assert.equal(networkOf.get('big-independent.com'), undefined);
  assert.equal(networkOf.get('other-paper.com'), undefined);
});

test('detectNetworks needs repeated overlap, not one shared wire story', () => {
  const arts = [art('x.com', 'one shared story'), art('y.com', 'one shared story')];
  for (let i = 0; i < 5; i++) { arts.push(art('x.com', `x ${i}`)); arts.push(art('y.com', `y ${i}`)); }
  assert.equal(detectNetworks(arts).networks.size, 0);
});

test('tldCountry trusts real ccTLDs and ignores vanity ones', () => {
  assert.equal(tldCountry('lemonde.fr'), 'FR');
  assert.equal(tldCountry('bbc.co.uk'), 'GB');
  assert.equal(tldCountry('thecourier.com.au'), 'AU');
  assert.equal(tldCountry('startup.io'), null);
  assert.equal(tldCountry('news.co'), null);
  assert.equal(tldCountry('nytimes.com'), null);
});

test('inferHomes uses ccTLD first, then the dominant country of coverage', () => {
  const arts = [
    ...Array.from({ length: 8 }, () => art('localpaper.com', null, ['US'])),
    ...Array.from({ length: 2 }, () => art('localpaper.com', null, ['UK'])),
    ...Array.from({ length: 8 }, (_, i) => art('globalwire.com', null, [['US', 'UK', 'FR', 'GM'][i % 4]])),
    art('lemonde.fr', null, ['US']),
  ];
  const homes = inferHomes(arts, (iso2) => ({ FR: 'FR', GB: 'UK', US: 'US' })[iso2] || null);
  assert.equal(homes.get('localpaper.com'), 'US');
  assert.equal(homes.get('globalwire.com'), undefined, 'no dominant country → unknown home');
  assert.equal(homes.get('lemonde.fr'), 'FR', 'ccTLD wins even with a single foreign story');
});

test('reconcileNetworkHomes clears learned homes when a content farm disagrees with itself', () => {
  const networks = new Map([['farm1.com', ['farm1.com', 'farm2.com', 'farm3.com', 'farm4.com']]]);
  const homes = new Map([['farm1.com', 'US'], ['farm2.com', 'IN'], ['farm3.com', 'UK'], ['farm4.com', 'US']]);
  reconcileNetworkHomes(networks, homes);
  assert.equal(homes.size, 0);
  const chain = new Map([['a.com', ['a.com', 'b.com', 'c.com']]]);
  const h2 = new Map([['a.com', 'CA'], ['b.com', 'CA']]);
  reconcileNetworkHomes(chain, h2);
  assert.equal(h2.get('c.com'), 'CA', 'an agreeing chain shares its home');
});
