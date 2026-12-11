// Isolated synthetic checks for the vendored upstream helper, not the live UI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';

const source = await readFile(new URL('../ui/vendor/pixoffice/orthogonalPath.ts', import.meta.url), 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'esm', target: 'es2022' });
const path = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

function gridClear(blocked = new Set()) {
  return (a, b) => {
    if (a.x !== b.x && a.y !== b.y) return false;
    const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
    let x = a.x, y = a.y;
    for (let steps = 0; steps < 1000; steps++) {
      if (blocked.has(`${x},${y}`)) return false;
      if (x === b.x && y === b.y) return true;
      x += dx; y += dy;
    }
    throw new Error('Synthetic fixture unexpectedly exceeded a bounded path.');
  };
}

test('an obstacle removes the unsafe elbow while retaining the other orthogonal route', () => {
  const routes = path.elbowPaths({ x: 0, y: 0 }, { x: 4, y: 4 }, gridClear(new Set(['2,0'])));
  assert.deepEqual(routes, [[{ x: 0, y: 0 }, { x: 0, y: 4 }, { x: 4, y: 4 }]]);
});

test('blocked elbows return no route instead of manufacturing A-star reachability', () => {
  const wall = new Set(Array.from({ length: 5 }, (_, y) => `2,${y}`));
  assert.deepEqual(path.elbowPaths({ x: 0, y: 0 }, { x: 4, y: 4 }, gridClear(wall)), []);
});

test('compaction preserves a reversal rather than changing the intended walk', () => {
  const points = [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }, { x: 0, y: 1 }, { x: 1, y: 1 }];
  assert.deepEqual(path.compactPath(points), [{ x: 0, y: 0 }, { x: 0, y: 2 }, { x: 0, y: 1 }, { x: 1, y: 1 }]);
  assert.equal(path.pathDistance(path.compactPath(points)), path.pathDistance(points));
});

test('shortening a detour respects a blocked wall and preserves both endpoints', () => {
  const points = [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }, { x: 0, y: 3 }, { x: 1, y: 3 }, { x: 2, y: 3 }, { x: 3, y: 3 }, { x: 4, y: 3 }, { x: 4, y: 2 }, { x: 4, y: 1 }, { x: 4, y: 0 }];
  const clear = gridClear(new Set(['2,0', '2,1', '2,2']));
  const result = path.shortenPath(points, clear);
  assert.deepEqual(result[0], points[0]);
  assert.deepEqual(result.at(-1), points.at(-1));
  assert.equal(path.pathDistance(result), 10);
  assert.ok(result.slice(1).every((p, i) => clear(result[i], p)));
});

test('helper output does not mutate the source coordinates owned by business data', () => {
  const points = [{ x: 1, y: 1 }, { x: 1, y: 2 }, { x: 1, y: 3 }, { x: 4, y: 3 }];
  const original = structuredClone(points);
  const result = path.compactPath(points);
  result[0].x = 99;
  path.shortenPath(points, gridClear());
  assert.deepEqual(points, original);
});

test('exports and runtime boundaries are explicit and empty input remains empty', () => {
  assert.deepEqual(Object.keys(path).sort(), ['axisAligned', 'compactPath', 'comparePaths', 'elbowPaths', 'pathDistance', 'shortenPath'].sort());
  assert.deepEqual(path.compactPath([]), []);
  assert.deepEqual(path.shortenPath([], gridClear()), []);
  assert.equal(path.pathDistance([]), 0);
  assert.equal(path.axisAligned({ x: 0, y: 0 }, { x: 1, y: 1 }), false);
});
