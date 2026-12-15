/** Ramer–Douglas–Peucker simplification for GeoJSON geometries (degrees). */

function sqSegDist(p, a, b) {
  let x = a[0], y = a[1];
  const dx = b[0] - x, dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) { x = b[0]; y = b[1]; }
    else if (t > 0) { x += dx * t; y += dy * t; }
  }
  const ddx = p[0] - x, ddy = p[1] - y;
  return ddx * ddx + ddy * ddy;
}

function simplifyLine(coords, sqTol) {
  if (coords.length <= 3) return coords;
  const keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxSq = sqTol, idx = -1;
    const a = coords[first], b = coords[last];
    for (let i = first + 1; i < last; i++) {
      const d = sqSegDist(coords[i], a, b);
      if (d > maxSq) { maxSq = d; idx = i; }
    }
    if (idx !== -1) {
      keep[idx] = 1;
      stack.push([first, idx], [idx, last]);
    }
  }
  const out = [];
  for (let i = 0; i < coords.length; i++) if (keep[i]) out.push(coords[i]);
  return out;
}

function simplifyRing(ring, sqTol) {
  if (!Array.isArray(ring) || ring.length <= 5) return ring;
  // GeoJSON rings are closed; simplify the open line, then re-close.
  const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const open = closed ? ring.slice(0, -1) : ring;
  const simple = simplifyLine(open, sqTol);
  if (simple.length < 3) return ring; // never collapse tiny islands
  if (closed) simple.push(simple[0]);
  return simple;
}

export function simplifyGeometry(geom, tolerance) {
  if (!geom || !(tolerance > 0)) return geom;
  const sqTol = tolerance * tolerance;
  const poly = (rings) => rings.map((r) => simplifyRing(r, sqTol));
  if (geom.type === 'Polygon') return { ...geom, coordinates: poly(geom.coordinates) };
  if (geom.type === 'MultiPolygon') return { ...geom, coordinates: geom.coordinates.map(poly) };
  return geom;
}
