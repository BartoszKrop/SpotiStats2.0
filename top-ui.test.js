const test = require('node:test');
const assert = require('node:assert');
const { reelRadius, shares } = require('./top-ui.js');

test('taśma na szpuli: pole rośnie z udziałem, skraje nie wychodzą poza kasetę', () => {
  assert.equal(reelRadius(0), 13);
  assert.equal(reelRadius(1), 36);
  assert.equal(reelRadius(7), 36);
  assert.equal(reelRadius(NaN), 13);
  const area = (s) => reelRadius(s) ** 2 - 13 ** 2;
  assert.ok(Math.abs(area(0.5) * 2 - area(1)) < 1e-9);
});

test('udziały względem najwyższej pozycji, według wybranego sortowania', () => {
  const items = [{ ms: 200, plays: 1 }, { ms: 100, plays: 4 }];
  assert.deepEqual(shares(items, 'ms'), [1, 0.5]);
  assert.deepEqual(shares(items, 'plays'), [0.25, 1]);
  assert.deepEqual(shares([{ ms: 0, plays: 0 }], 'ms'), [0]);
});
