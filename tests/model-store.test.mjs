/** AviSound: i pezzi di un download interrotto (model-store.js). */
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { PATH_PREFIX: '/' };
globalThis.location = { href: 'http://localhost/' };
const { usableParts } = await import('../public/js/birdbox/model-store.js');
const spans = (parts, size) => usableParts(parts, size).map(p => [p.from, p.to]);

test('pezzi in disordine: la catena parte da zero', () => {
  assert.deepEqual(spans([{ from: 4, to: 8 }, { from: 0, to: 4 }], 10), [[0, 4], [4, 8]]);
});
test('un buco ferma la catena', () => {
  assert.deepEqual(spans([{ from: 0, to: 4 }, { from: 6, to: 10 }], 10), [[0, 4]]);
  assert.deepEqual(spans([{ from: 4, to: 8 }], 10), []);
});
test('pezzi sovrapposti di due pagine: vince il più lungo', () => {
  assert.deepEqual(spans([{ from: 0, to: 3 }, { from: 0, to: 5 }, { from: 5, to: 10 }], 10), [[0, 5], [5, 10]]);
});
test('un pezzo oltre la misura del file non vale', () => {
  assert.deepEqual(spans([{ from: 0, to: 12 }], 10), []);
});
