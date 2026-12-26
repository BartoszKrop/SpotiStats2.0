const test = require('node:test');
const assert = require('node:assert');
const M = require('./music.js');

const MIN = 60_000;
const row = (min, artist, track, album = 'LP', ms = 3 * MIN) => ({ t: Date.UTC(2026, 0, 5) + min * MIN, artist, track, album, ms, uri: '' });

test('gatunki: album, potem najczęstszy gatunek wykonawcy, z udziałem znanych minut', () => {
  const rows = [row(0, 'A', '1'), row(3, 'A', '2'), row(6, 'A', '3', 'Singiel'), row(9, 'B', '4', 'X')];
  const g = M.genres(rows, { albumy: { 'a|lp': { g: ['Rap/Hip Hop', 'Pop'] } }, wykonawcy: {} });
  assert.deepEqual(g.list.map((x) => [x.name, x.ms, x.share]), [['Hip-hop', 9 * MIN, 1]]);
  assert.equal(g.known, 0.75);
  assert.equal(g.list[0].artists[0].plays, 3);
});

test('gatunki ze Spotify wygrywają, gdy znają połowę minut', () => {
  const info = { albumy: { 'a|lp': { g: ['Pop'] }, 'b|lp': { g: ['Pop'] } }, wykonawcy: { a: { g: ['polish hip hop'] } } };
  assert.equal(M.genres([row(0, 'A', '1'), row(3, 'B', '2')], info).list[0].name, 'Polski hip-hop');
  assert.equal(M.genres([row(0, 'A', '1'), row(3, 'B', '2'), row(6, 'B', '3')], info).list[0].name, 'Pop');
});

test('dekady: puste zostają pośrodku, mediana od najnowszych', () => {
  const rows = [row(0, 'A', '1', 'Stary'), row(3, 'A', '2', 'Nowy'), row(6, 'A', '3', 'Nowy'), row(9, 'A', '4', 'Nieznany')];
  const d = M.decades(rows, { albumy: { 'a|stary': { y: 1987 }, 'a|nowy': { y: 2021 } } });
  assert.deepEqual(d.list.map((x) => x.decade), [1980, 1990, 2000, 2010, 2020]);
  assert.equal(d.median, 2021);
  assert.equal(d.oldest, 1987);
  assert.equal(d.known, 0.75);
  assert.equal(d.list[4].albums[0].year, 2021);
  assert.equal(M.decades(rows, { albumy: {} }).known, 0);
});

test('sesje: przerwa powyżej 20 minut zaczyna nową, pojedyncze odtworzenie się nie liczy', () => {
  const rows = [row(3, 'A', 'start'), row(6, 'B', 'x'), row(26, 'B', 'y'), row(60, 'C', 'sam'), row(120, 'A', 'start'), row(123, 'A', 'z')];
  const s = M.sessions(rows);
  assert.equal(s.count, 2);
  assert.equal(s.longest[0].plays, 3);
  assert.equal(s.longest[0].artist, 'B');
  assert.deepEqual(s.starts.map((x) => [x.name, x.times]), [['start', 2]]);
});

test('sesja nie zaczyna się od przewiniętego utworu', () => {
  const s = M.sessions([row(1, 'X', 'klik', 'LP', 2000), row(5, 'A', 'a'), row(8, 'A', 'b')]);
  assert.equal(s.longest[0].first.track, 'a');
  assert.equal(M.sessions([]).count, 0);
});

test('wspólne pole: podobny udział w środku, reszta po stronie tego, kto słucha więcej', () => {
  const a = [row(0, 'Wspólny', '1'), row(3, 'Mój', '2'), row(6, 'Mój', '3'), row(9, 'Jej', '4', 'LP', MIN)];
  const b = [row(0, 'Wspólny', '1'), row(3, 'Jej', '2'), row(6, 'Jej', '3')];
  const v = M.venn(a, b);
  assert.deepEqual([v.a, v.both, v.b].map((l) => l.map((x) => x.name)), [['Mój'], ['Wspólny'], ['Jej']]);
});

test('recentSessions: od najnowszej, a pojedyncze odsłuchy obok siebie w jednej grupie', () => {
  const at = (min) => ({ t: 1e12 + min * 60_000, artist: 'A', track: `t${min}`, album: '', ms: 60_000 });
  const rows = [at(0), at(100), at(200), at(202), at(204)];
  const r = M.recentSessions(rows, { limit: 5 });
  assert.deepEqual(r.groups.map((g) => [g.plays.length, g.single]), [[3, false], [2, true]]);
  assert.equal(r.more, false);
  assert.equal(M.recentSessions(rows, { limit: 1 }).more, true);
});
