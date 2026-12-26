// Uruchom: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('./insights.js');

const DAY = 86_400_000;
const T0 = new Date(2024, 0, 10, 12).getTime();
const row = (day, artist, track, extra = {}) => ({ t: T0 + day * DAY, artist, track, album: `${artist} LP`, uri: '', ms: 180_000, ...extra });
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));

test('calibrateLive skraca odsłuchy z automatu do typowej części utworu', () => {
  const exp = many(40, (i) => row(i, 'A', 'x', { ms: 120_000 }));
  const live = [row(50, 'A', 'x', { ms: 200_000 }), row(51, 'B', 'nowy', { ms: 100_000 })];
  const out = I.calibrateLive(exp, live);
  assert.equal(out[0].ms, 120_000); // 60% z 200 s
  assert.equal(out[1].ms, 60_000); // nieznany utwór: średnia ogólna
  assert.ok(out.every((r) => r.est === 1));
  assert.equal(live[0].ms, 200_000); // wejście bez zmian
});

test('calibrateLive nie zgaduje bez podstaw i nie gubi odtworzeń', () => {
  const live = [row(50, 'A', 'x', { ms: 200_000 })];
  assert.equal(I.calibrateLive([], live), live);
  assert.equal(I.calibrateLive([row(1, 'A', 'x')], live), live);
  const out = I.calibrateLive(many(40, (i) => row(i, 'A', 'x', { ms: 31_000 })), [row(50, 'A', 'x', { ms: 40_000 }), ...live]);
  assert.ok(out.every((r) => r.ms >= 30_000));
});

test('keptDiscoveries: kto został po 3 miesiącach, a kto nie', () => {
  const rows = [
    ...many(300, (i) => row(i, 'Stary', 's')),
    ...many(5, (i) => row(40 + i, 'Zostal', 'z')), row(140, 'Zostal', 'z'), row(150, 'Zostal', 'z'),
    ...many(5, (i) => row(40 + i, 'Znikl', 'q')),
    row(41, 'Przypadek', 'p'),
    ...many(4, (i) => row(290 + i, 'Swiezy', 'w'))
  ].sort((a, b) => a.t - b.t);
  const { years, waiting } = I.keptDiscoveries(rows);
  assert.equal(years.length, 1);
  assert.equal(years[0].found, 2);
  assert.deepEqual(years[0].kept.map((x) => x.name), ['Zostal']);
  assert.deepEqual(years[0].gone.map((x) => x.name), ['Znikl']);
  assert.equal(waiting, 1);
});

test('lifeCurve: szczyt, znudzenie i powrót', () => {
  const rows = [row(0, 'A', 'x'), ...many(20, (i) => row(30 + i, 'A', 'x')), row(120, 'A', 'x'), ...many(12, (i) => row(300 + i, 'A', 'x'))];
  const c = I.lifeCurve(rows, T0 + 400 * DAY);
  assert.equal(c.peak.n, 20);
  assert.equal(c.riseDays, 30);
  assert.equal(c.faded, T0 + 49 * DAY);
  assert.equal(c.comeback, T0 + 300 * DAY);
  assert.equal(I.lifeCurve(rows.slice(0, 5), T0 + 400 * DAY), null);
  assert.equal(I.lifeCurve(rows.slice(0, 21), T0 + 55 * DAY).faded, null); // za wcześnie na wyrok
});

test('skipMoments: mediana, przedziały i porzucane tuż przed końcem', () => {
  const all = [...many(3, (i) => row(i, 'A', 'x', { ms: 200_000, skip: 0 })), row(4, 'A', 'x', { ms: 170_000, skip: 1 }), row(5, 'A', 'x', { ms: 180_000, skip: 1 }), row(6, 'B', 'y', { ms: 5_000, skip: 1 })];
  const s = I.skipMoments(all);
  assert.equal(s.count, 3);
  assert.equal(s.medianMs, 170_000);
  assert.deepEqual(s.steps.map((x) => x.n), [1, 0, 0, 0, 2]);
  assert.equal(s.almost.length, 1);
  assert.equal(s.almost[0].left, 25_000);
  assert.equal(I.skipMoments([row(0, 'A', 'x')]).count, 0);
});

test('albumHabits odróżnia album słuchany w całości od dwóch singli', () => {
  const rows = [];
  for (let d = 0; d < 4; d++) for (let k = 0; k < 5; k++) rows.push(row(d, 'Cały', `t${k}`, { t: T0 + d * DAY + k * 200_000 }));
  for (let d = 10; d < 30; d++) rows.push(row(d, 'Single', d % 2 ? 'hit1' : 'hit2'));
  rows.push(row(31, 'Single', 'c'), row(32, 'Single', 'd'));
  const by = new Map(I.albumHabits(rows).map((a) => [a.artist, a]));
  assert.equal(by.get('Cały').kind, 'whole');
  assert.equal(by.get('Cały').runs, 4);
  assert.equal(by.get('Single').kind, 'few');
});

test('trips: wyjazd wykryty, dom i pojedynczy przeskok VPN pominięte', () => {
  const rows = [];
  for (let d = 0; d < 100; d++) for (let k = 0; k < 4; k++) rows.push(row(d, d >= 50 && d < 57 ? 'Lato' : 'Dom', 'x', { t: T0 + d * DAY + k * 600_000, cc: d >= 50 && d < 57 ? 'IT' : d === 80 ? 'US' : 'PL' }));
  const { list } = I.trips(rows);
  assert.equal(list.length, 1);
  assert.equal(list[0].cc, 'IT');
  assert.equal(list[0].plays, 28);
  assert.equal(list[0].artist.name, 'Lato');
  assert.equal(I.trips([row(0, 'A', 'x')]).known, 0);
});

test('raceTurns: liczą się tylko trwałe zmiany lidera', () => {
  const n = 40;
  const a = many(n, (i) => 100 + i), b = many(n, (i) => (i === 15 ? 200 : i < 25 ? 50 : 300));
  const turns = I.raceTurns({ times: many(n, (i) => i), artists: [{ name: 'A', values: a }, { name: 'B', values: b }] });
  assert.deepEqual(turns, [{ i: 25, t: 25, name: 'B', prev: 'A' }]);
});

test('matchmaker poleca nieznane utwory wspólnych wykonawców', () => {
  const me = [...many(9, (i) => row(i, 'Wspolny', 'perla')), ...many(9, (i) => row(i, 'Wspolny', 'znany')), ...many(9, (i) => row(i, 'Obcy', 'o'))];
  const friend = many(9, (i) => row(i + 5, 'Wspolny', 'znany'));
  assert.deepEqual(I.matchmaker(me, friend).map((t) => t.name), ['perla']);
  assert.equal(I.whoWasFirst(me, friend).list.length, 0); // znajomy słuchał go od początku swoich danych
  const f = I.whoWasFirst(me, [row(-90, 'Inny', 'i'), ...friend]);
  assert.equal(f.a, 1);
  assert.equal(f.list[0].days, 5);
});

test('baseTitle i missingTracks: wersje i goście to nadal ten sam utwór', () => {
  assert.equal(I.baseTitle('Hit (feat. Ktoś) - Remastered 2011'), 'hit');
  assert.equal(I.baseTitle('Żółć'), 'zolc');
  assert.equal(I.baseTitle('愛'), '愛');
  const rows = [row(0, 'A', 'Hit'), row(1, 'A', 'Drugi', { album: 'inne wydanie' })];
  assert.deepEqual(I.missingTracks(rows, 'A', ['Hit (feat. B)', 'Drugi', 'Trzeci', 'Trzeci - Bonus Track']), { total: 3, missing: ['Trzeci'] });
  assert.equal(I.favouriteAlbums(many(8, (i) => row(i, 'A', `u${i}`))).length, 1);
});

test('playedAfter: co leci zaraz po utworze, bez przewinięć i długich przerw', () => {
  const at = (min, track, ms = 180_000) => ({ t: T0 + min * 60_000, artist: 'A', track, album: '', uri: '', ms });
  const rows = [
    at(0, 'x'), at(3, 'y'), at(100, 'x'), at(101, 'skip', 5_000), at(104, 'y'), at(200, 'x'), at(203, 'x'), at(206, 'z'),
    at(300, 'x'), at(400, 'y')
  ];
  const a = I.playedAfter(rows, require('./analytics.js').keyOf('track', rows[0]));
  assert.deepEqual([a.total, a.again], [4, 1]);
  assert.deepEqual(a.list.map((e) => [e.name, e.times]), [['y', 2]]);
});

test('sharedPlaylist: połowa wspólnych, polecenia po równo i najwyżej 2 utwory wykonawcy', () => {
  let t = 1_700_000_000_000;
  const plays = (artist, track, n) => [...Array(n)].map(() => ({ t: (t += 200_000), artist, track, album: '', uri: '', ms: 180_000 }));
  const both = [...Array(20)].flatMap((_, i) => plays(`W${i}`, 'razem', 6));
  const mine = both.concat([...Array(10)].flatMap((_, i) => plays(`W${i}`, 'moje', 9)));
  const theirs = both.concat([...Array(10)].flatMap((_, i) => plays(`W${i + 10}`, 'jego', 9)));
  const list = I.sharedPlaylist(mine, theirs, { limit: 25 });
  const by = (f) => list.filter((x) => x.from === f).length;
  assert.equal(list.length, 25);
  assert.equal(by('both'), 13);
  assert.equal(by('a'), 6);
  assert.equal(by('b'), 6);
  const per = new Map();
  for (const x of list) per.set(x.artist, (per.get(x.artist) || 0) + 1);
  assert.ok(Math.max(...per.values()) <= 2);
});

test('dataStatus: kropki i przyciski tylko tam, gdzie trzeba działać', () => {
  const now = Date.parse('2026-12-20T12:00:00Z'), day = 86_400_000;
  const by = (list) => Object.fromEntries(list.map((s) => [s.id, s]));
  const good = by(I.dataStatus({ now, lastExport: now - day, importedAt: now - day, player: true, cloudToken: 'ok', tokenDays: 10,
    account: { connectedAt: '2026-12-01T00:00:00Z', lastSync: '2026-12-20T11:00:00Z', export: { importedAt: now - day } } }));
  assert.deepEqual(Object.values(good).map((s) => [s.level, s.action]), [['ok', null], ['ok', null], ['ok', null], ['ok', null]]);
  const bad = by(I.dataStatus({ now, account: { connectedAt: '2026-01-01T00:00:00Z', error: 'invalid_grant' }, cloudToken: 'bad' }));
  assert.equal(bad.export.level, 'bad');
  assert.equal(bad.auto.action, 'Zaloguj ponownie');
  assert.equal(bad.cloud.action, 'Wklej nowy');
  assert.equal(bad.player.level, 'warn');
});
