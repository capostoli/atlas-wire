import test from 'node:test';
import assert from 'node:assert/strict';
import { bucketize, surgeRatio } from '../src/trends.js';

const END = Date.UTC(2026, 11, 15, 12);
const a = (hoursAgo, ccs) => ({ date: END - hoursAgo * 3600e3, ccs: new Set(ccs) });

test('bucketize splits the window into equal buckets and dedupes multi-code countries', () => {
  const arts = [a(5.9, ['US']), a(0.1, ['US', 'RQ']), a(0.2, ['FR']), a(7, ['US'])];
  const toKey = (cc) => ({ US: 'USA', RQ: 'USA', FR: 'FRA' })[cc];
  const t = bucketize(arts, { end: END, windowHours: 6, buckets: 6, toKey });
  assert.deepEqual(t.global, [1, 0, 0, 0, 0, 2], 'out-of-window article is dropped');
  assert.deepEqual(t.byKey.get('USA'), [1, 0, 0, 0, 0, 1], 'US + Puerto Rico codes count once for USA');
  assert.deepEqual(t.byKey.get('FRA'), [0, 0, 0, 0, 0, 1]);
});

test('surgeRatio compares recent share with window share and resists feed lag', () => {
  const global = [100, 100, 100, 100, 50, 50]; // newest buckets lag for everyone
  assert.ok(Math.abs(surgeRatio([20, 20, 20, 20, 10, 10], global, 2, 10) - 1) < 0.01, 'proportional dip = steady');
  assert.ok(surgeRatio([10, 10, 10, 10, 30, 30], global, 2, 10) > 1.5, 'share jump = surge');
  assert.ok(surgeRatio([30, 30, 30, 30, 2, 2], global, 2, 10) < 0.8, 'share drop = cooling');
  assert.equal(surgeRatio([1, 0, 0, 0, 1, 1], global, 2, 10), null, 'too little data');
});
