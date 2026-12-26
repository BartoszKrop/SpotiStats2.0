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

test('onThisDay: ten sam dzień w poprzednich latach, bez pustych i bez samych przewinięć', () => {
  const rows = sorted([
    row(at(2022, 12, 24), 'A', 'stary'), row(at(2023, 12, 24), 'A', 'x', 5000), row(at(2024, 12, 23)),
    row(at(2025, 12, 24, 0), 'B', 'hit'), row(at(2025, 12, 24, 23), 'B', 'hit'), row(at(2025, 12, 24), 'A'), row(at(2026, 12, 24))
  ]);
  const list = D.onThisDay(rows, at(2026, 12, 24));
  assert.deepEqual(list.map((e) => [e.year, e.ago, e.plays]), [[2025, 1, 3], [2022, 4, 1]]);
  assert.equal(list[0].tracks[0].name, 'hit');
  assert.deepEqual(D.onThisDay(rows, at(2025, 12, 24), { later: true }).map((e) => [e.year, e.ago]), [[2026, -1], [2022, 3]]);
  const leap = sorted([row(at(2024, 2, 29)), row(at(2025, 3, 1)), row(at(2028, 2, 29))]);
  assert.deepEqual(D.onThisDay(leap, at(2028, 2, 29)).map((e) => e.year), [2024]);
  assert.deepEqual(D.onThisDay([], 0), []);
});

test('previousBounds: równy okres wstecz, rok do roku i brak porównania bez pełnej historii', () => {
  const rows = sorted([row(at(2024, 1, 1)), row(at(2026, 12, 24, 20))]);
  const day = (y, m, d) => at(y, m, d, 0);
  const p = (...a) => { const r = D.previousBounds(rows, ...a); return r && [r.from, r.to]; };
  assert.deepEqual(p('28d', day(2026, 11, 27), day(2026, 12, 25)), [day(2026, 10, 30), day(2026, 11, 27)]);
  assert.deepEqual(p('6m', day(2026, 6, 25), day(2026, 12, 25)), [day(2025, 12, 25), day(2026, 6, 25)]);
  assert.deepEqual(p('custom', day(2025, 1, 1), day(2026, 1, 1)), [day(2024, 1, 1), day(2025, 1, 1)]);
  // Trwający rok: porównujemy do tego samego dnia, także gdy zakres sięga dalej niż dane.
  assert.deepEqual(p('year', day(2026, 1, 1), day(2027, 1, 1)), [day(2025, 1, 1), day(2025, 12, 25)]);
  // Zmiana czasu w środku nie przesuwa granic o godzinę.
  assert.deepEqual(p('custom', day(2026, 4, 1), day(2026, 4, 8)), [day(2026, 3, 25), day(2026, 4, 1)]);
  assert.equal(p('custom', day(2024, 1, 1), day(2025, 1, 1)), null);
  assert.equal(p('all', day(2024, 1, 1), day(2026, 12, 25)), null);
});

test('calendarYear i currentStreak', () => {
  const rows = sorted([row(at(2025, 12, 31)), ...[1, 2, 3, 4, 5, 6, 7, 8].map((d) => row(at(2026, 2, d), 'A', 'x', d * 60_000)), row(at(2026, 2, 10), 'A', 'x', 5000)]);
  const c = D.calendarYear(rows, 2026);
  assert.equal(c.cells[1].length, 28);
  assert.equal(c.cells[0][0].level, 0);
  assert.deepEqual(c.cells[1].slice(0, 10).map((x) => x.level), [1, 1, 2, 2, 3, 3, 4, 4, 0, 0]);
  assert.equal(c.cells[1][10].level, null); // po ostatnim odsłuchu
  assert.equal(c.active, 8);
  assert.equal(c.streak.days, 8);
  assert.equal(D.dayStart(c.best.i), at(2026, 2, 8, 0));
  const t = D.dailyTotals(rows);
  assert.equal(D.currentStreak(t, at(2026, 2, 8)), 8);
  assert.equal(D.currentStreak(t, at(2026, 2, 9)), 8);
  assert.equal(D.currentStreak(t, at(2026, 2, 10)), 0);
});

test('monthRecap: porównuje z poprzednim miesiącem, a monthList pomija w podsumowaniach miesiące poniżej godziny', () => {
  const rows = sorted([
    ...[...Array(10)].map((_, i) => row(at(2026, 1, 3, i), 'Stary')),
    ...[...Array(30)].map((_, i) => row(at(2026, 2, 3) + i * 3.6e6, i < 20 ? 'Nowy' : 'Stary', `t${i % 3}`)),
    row(at(2026, 3, 1), 'Stary')
  ]);
  const r = D.monthRecap(rows, 2026, 1);
  assert.equal(r.month, 1);
  assert.equal(r.topArtists[0].name, 'Nowy');
  assert.equal(r.prev.month, 0);
  assert.equal(D.monthRecap(rows, 2025, 5), null);
  assert.deepEqual(D.monthList(rows).map((m) => m.month), [2, 1, 0]);
  assert.deepEqual(D.recapMonths(rows).map((m) => m.month), [1]);
  assert.equal(D.monthTracks(rows, 2026, 1, 2).length, 2);
});

test('sameSpan: zakończony rok ucinany do tego samego dnia co trwający', () => {
  const now = at(2026, 12, 20);
  assert.equal(D.sameSpan(2025, 2026, at(2026, 12, 15), now), at(2025, 12, 16, 0));
  assert.equal(D.sameSpan(2026, 2025, at(2026, 12, 15), now), null);
  assert.equal(D.sameSpan(2024, 2025, at(2026, 12, 15), now), null);
});
