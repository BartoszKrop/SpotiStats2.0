const test = require('node:test');
const assert = require('node:assert');
const { waves, ticks, shares } = require('./top-ui.js');

test('fala: odsłuchy trafiają w swój odcinek czasu, szczyt ma 1, obce utwory i godziny odpadają', () => {
  const rows = [{ k: 'a', t: 0, ms: 10 }, { k: 'a', t: 55, ms: 40 }, { k: 'a', t: 99, ms: 0 }, { k: 'b', t: 55, ms: 999 }, { k: 'a', t: 100, ms: 999 }];
  const w = waves(rows, (r) => r.k, ['a', 'c'], 0, 100, 10, 'ms');
  assert.deepEqual([...w.keys()], ['a', 'c']);
  assert.deepEqual(w.get('a'), [0.25, 0.125, 0, 0, 0.5, 1, 0.5, 0, 0, 0]);
  assert.deepEqual(w.get('c'), new Array(10).fill(0));
  assert.equal(waves(rows, (r) => r.k, ['a'], 0, 100, 10, 'plays').get('a')[9], 1);
});

test('podpisy fali: rok miesiącami, długa historia z rokiem', () => {
  const y = ticks(new Date(2026, 0, 1).getTime(), new Date(2027, 0, 1).getTime());
  assert.equal(y.length, 5);
  assert.match(y[0], /sty/);
  assert.match(y[4], /gru/);
  assert.match(ticks(new Date(2020, 0, 1).getTime(), new Date(2026, 0, 1).getTime())[0], /2020/);
});

test('udziały względem najwyższej pozycji, według wybranego sortowania', () => {
  const items = [{ ms: 200, plays: 1 }, { ms: 100, plays: 4 }];
  assert.deepEqual(shares(items, 'ms'), [1, 0.5]);
  assert.deepEqual(shares(items, 'plays'), [0.25, 1]);
  assert.deepEqual(shares([{ ms: 0, plays: 0 }], 'ms'), [0]);
});
