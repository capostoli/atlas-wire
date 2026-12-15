import test from 'node:test';
import assert from 'node:assert/strict';
import { pointInFeature, prepareFeatures } from '../src/boundaries.js';
import { simplifyGeometry } from '../src/geo/simplify.js';

const square = {
  id: 'A',
  bbox: [0, 0, 10, 10],
  geom: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] },
};

test('pointInFeature handles inside/outside and bounding boxes', () => {
  assert.equal(pointInFeature(5, 5, square), true);
  assert.equal(pointInFeature(15, 5, square), false);
  assert.equal(pointInFeature(-1, -1, square), false);
});

test('pointInFeature respects polygon holes', () => {
  const donut = {
    id: 'D',
    bbox: [0, 0, 10, 10],
    geom: {
      type: 'Polygon',
      coordinates: [
        [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
        [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
      ],
    },
  };
  assert.equal(pointInFeature(1, 1, donut), true);
  assert.equal(pointInFeature(5, 5, donut), false);
});

test('prepareFeatures normalizes ids and keeps them unique', () => {
  const fc = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { shapeISO: 'US-CA', shapeName: 'California' }, geometry: square.geom },
      { type: 'Feature', properties: { shapeISO: 'US-CA', shapeID: 'US-CA-2', shapeName: 'Duplicate code' }, geometry: square.geom },
      { type: 'Feature', properties: { shapeID: 'X1', shapeName: 'No ISO' }, geometry: square.geom },
    ],
  };
  const feats = prepareFeatures(fc);
  assert.equal(feats.length, 3);
  assert.equal(feats[0].id, 'US-CA');
  assert.equal(new Set(feats.map((f) => f.id)).size, 3);
  assert.equal(feats[2].id, 'X1');
});

test('simplifyGeometry reduces points while keeping rings closed and valid', () => {
  const coords = [];
  for (let i = 0; i <= 100; i++) coords.push([i * 0.1, Math.sin(i / 4) * 0.4]);
  coords.push([10, 0], [0, 0]);
  const geom = { type: 'Polygon', coordinates: [coords] };
  const simple = simplifyGeometry(geom, 0.05);
  const ring = simple.coordinates[0];
  assert.ok(ring.length < coords.length, 'points reduced');
  assert.ok(ring.length >= 4, 'still a ring');
  assert.deepEqual(ring[0], ring[ring.length - 1], 'ring remains closed');
});
