// Uruchom: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('./poster.js');

test('bestRank: najwyższe miejsce, przy remisie najnowszy rok', () => {
  const y = (year, rank) => ({ year, rank });
  assert.deepEqual(P.bestRank([y(2026, 3), y(2023, 1), y(2024, null), y(2025, 1)]), { rank: 1, year: 2025 });
  assert.equal(P.bestRank([y(2024, null)]), null);
});

test('bigUrl podmienia rozmiar tylko w znanych adresach', () => {
  assert.equal(P.bigUrl('https://cdn-images.dzcdn.net/images/artist/abc/250x250-000000-80-0-0.jpg'), 'https://cdn-images.dzcdn.net/images/artist/abc/1000x1000-000000-80-0-0.jpg');
  assert.equal(P.bigUrl('https://x.pl/a.jpg'), 'https://x.pl/a.jpg');
});
