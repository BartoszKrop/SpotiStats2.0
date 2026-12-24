const test = require('node:test');
const assert = require('node:assert');
const D = require('./days.js');

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const row = (t, artist = 'A', track = 'x', ms = 180_000) => ({ t, artist, track, album: 'al', uri: '', ms });
const sorted = (rows) => rows.sort((a, b) => a.t - b.t);

test('longestStreak: kolejne dni także przez zmianę czasu, przerwa i samo przewinięcie kończą serię', () => {
  const rows = [28, 29, 30, 31].map((d) => row(at(2026, 3, d)));
  rows.push(row(at(2026, 4, 1), 'A', 'x', 5000), row(at(2026, 4, 2)));
  const s = D.longestStreak(D.dailyTotals(rows));
  assert.equal(s.days, 4);
  assert.equal(D.dayStart(s.from), at(2026, 3, 28, 0));
});

test('recapYears i featuredYear', () => {
  const rows = sorted([...Array(60)].flatMap((_, i) => [row(at(2025, 2, 1) + i * 3.6e6), row(at(2026, 2, 1) + i * 3.6e6)]).concat(row(at(2024, 5, 5))));
  assert.deepEqual(D.recapYears(rows), [2026, 2025]);
  assert.equal(D.featuredYear([2026, 2025], at(2026, 12, 24)), 2026);
  assert.equal(D.featuredYear([2026, 2025], at(2026, 3, 1)), 2025);
  assert.equal(D.featuredYear([2026], at(2026, 3, 1)), 2026);
  assert.equal(D.featuredYear([], at(2026, 3, 1)), null);
});

test('yearRecap: niepełny rok porównuje te same dni, a odkrycia pomijają pierwszy rok', () => {
  const rows = sorted([
    row(at(2025, 1, 2)), row(at(2025, 6, 1)), row(at(2025, 12, 30), 'Późny'),
    row(at(2026, 1, 5)), row(at(2026, 3, 3), 'Nowy', 'n'), row(at(2026, 3, 3, 13), 'Nowy', 'n'), row(at(2026, 6, 10))
  ]);
  const r = D.yearRecap(rows, 2026);
  assert.equal(r.partial, true);
  assert.equal(r.plays, 4);
  assert.equal(r.prev.ms, 360_000); // bez 30 grudnia 2025
  assert.equal(r.prev.change, 1);
  assert.equal(r.peakMonth, 2);
  assert.equal(r.bestDay.t, at(2026, 3, 3, 0));
  assert.equal(r.bestDay.artist, 'Nowy');
  assert.equal(r.fresh.count, 1);
  assert.equal(r.fresh.best.name, 'Nowy');
  const first = D.yearRecap(rows, 2025);
  assert.equal(first.prev, null);
  assert.equal(first.partial, false);
  assert.equal(first.to, at(2026, 1, 1, 0));
  assert.equal(D.yearRecap(rows, 2020), null);
});
