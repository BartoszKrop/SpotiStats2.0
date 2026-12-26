// Uruchom: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('./analytics.js');

function ext(ts, artist, track, ms, extra = {}) {
  return {
    ts,
    ms_played: ms,
    master_metadata_track_name: track,
    master_metadata_album_artist_name: artist,
    master_metadata_album_album_name: `${artist} LP`,
    spotify_track_uri: track ? `spotify:track:${artist}-${track}` : null,
    episode_name: null,
    spotify_episode_uri: null,
    skipped: false,
    ...extra
  };
}

test('classifyFile rozpoznaje pliki z historią', () => {
  assert.equal(A.classifyFile('Spotify Extended Streaming History/Streaming_History_Audio_2023_1.json'), 'extended');
  assert.equal(A.classifyFile('MyData/endsong_0.json'), 'extended');
  assert.equal(A.classifyFile('Spotify Account Data/StreamingHistory_music_0.json'), 'short');
  assert.equal(A.classifyFile('Spotify Account Data/StreamingHistory0.json'), 'short');
  assert.equal(A.classifyFile('Spotify Account Data/StreamingHistory_podcast_0.json'), 'skip');
  assert.equal(A.classifyFile('Spotify Account Data/Userdata.json'), 'skip');
  assert.equal(A.classifyFile('Spotify Account Data/SearchQueries.json'), 'skip');
  assert.equal(A.classifyFile('ReadMeFirst.pdf'), 'skip');
});

test('normalizeRows odrzuca podcasty, puste wiersze i duplikaty', () => {
  const rows = [
    ext('2026-01-01T10:00:00Z', 'A', 'Song', 200000),
    ext('2026-01-01T10:00:00Z', 'A', 'Song', 200000), // duplikat z nakładających się plików
    ext('2026-01-01T11:00:00Z', null, null, 1500000, { episode_name: 'Odc. 1', spotify_episode_uri: 'spotify:episode:x' }),
    ext('2026-01-01T12:00:00Z', null, null, 50000), // brak metadanych
    ext('2026-01-01T13:00:00Z', 'B', 'Other', 0), // 0 ms
    { endTime: '2025-12-31 23:59', artistName: 'C', trackName: 'Krótki', msPlayed: 90000 }
  ];
  const { rows: out, report } = A.normalizeRows(rows);
  assert.equal(out.length, 2);
  assert.equal(report.duplicates, 1);
  assert.equal(report.podcasts, 2);
  assert.equal(report.invalid, 1);
  assert.equal(out[0].artist, 'C'); // posortowane rosnąco
  assert.equal(out[0].t, Date.parse('2025-12-31T23:59:00Z'));
});

test('combineFiles pomija krótką historię, gdy jest rozszerzona', () => {
  const files = [
    { name: 'Spotify Extended Streaming History/Streaming_History_Audio_2026.json', data: [ext('2026-01-01T10:00:00Z', 'A', 'S', 100000)] },
    { name: 'Spotify Account Data/StreamingHistory_music_0.json', data: [{ endTime: '2026-01-01 10:00', artistName: 'A', trackName: 'S', msPlayed: 100000 }] },
    { name: 'Spotify Account Data/Userdata.json', data: { username: 'x' } }
  ];
  const { rows, report } = A.combineFiles(files);
  assert.equal(rows.length, 1);
  assert.equal(report.format, 'extended');
  assert.equal(report.skippedFiles.length, 2);
});

test('top liczy odtworzenia tylko od 30 s, czas zawsze', () => {
  const { rows } = A.normalizeRows([
    ext('2026-01-01T10:00:00Z', 'A', 'S1', 200000),
    ext('2026-01-01T10:05:00Z', 'A', 'S1', 5000), // przewinięte
    ext('2026-01-01T10:10:00Z', 'B', 'S2', 60000),
    ext('2026-01-01T10:20:00Z', 'B', 'S2', 60000),
    ext('2026-01-01T10:30:00Z', 'B', 'S3', 60000)
  ]);
  const byTime = A.top(rows, 'artist');
  assert.deepEqual(byTime.map((a) => [a.name, a.plays, a.ms]), [['A', 1, 205000], ['B', 3, 180000]]);
  const byPlays = A.top(rows, 'artist', { sortBy: 'plays' });
  assert.equal(byPlays[0].name, 'B');
  const tracks = A.top(rows, 'track');
  assert.equal(tracks[0].name, 'S1');
  assert.equal(tracks[0].artist, 'A');
});

test('rangeBounds: 7 dni, 28 dni, pół roku, rok, all time', () => {
  const anchor = new Date(2026, 10, 20, 15, 0).getTime(); // 20 lis 2026, 15:00
  const end = new Date(2026, 10, 21).getTime();
  assert.deepEqual(A.rangeBounds('7d', anchor), { from: anchor + 1 - 7 * 86_400_000, to: anchor + 1 });
  assert.deepEqual(A.rangeBounds('28d', anchor), { from: new Date(2026, 9, 24).getTime(), to: end });
  assert.deepEqual(A.rangeBounds('6m', anchor), { from: new Date(2026, 4, 21).getTime(), to: end });
  assert.deepEqual(A.rangeBounds('year', anchor, { year: 2024 }), { from: new Date(2024, 0, 1).getTime(), to: new Date(2025, 0, 1).getTime() });
  assert.deepEqual(A.rangeBounds('all', anchor, { first: 5 }), { from: 5, to: end });
});

test('sliceRange wycina po czasie (wyszukiwanie binarne)', () => {
  const rows = [1, 5, 10, 20].map((t) => ({ t }));
  assert.deepEqual(A.sliceRange(rows, 5, 20).map((r) => r.t), [5, 10]);
  assert.deepEqual(A.sliceRange(rows, 0, 100).length, 4);
});

test('timeline sumuje minuty w tygodniach od poniedziałku i wypełnia zera', () => {
  const t = (d, h = 12) => new Date(2026, 0, d, h).getTime(); // styczeń 2026, 5 sty = poniedziałek
  const rows = [
    { t: t(5), artist: 'A', ms: 120000 },
    { t: t(11), artist: 'A', ms: 60000 }, // niedziela, ten sam tydzień
    { t: t(12), artist: 'B', ms: 60000 },
    { t: t(26), artist: 'A', ms: 30000 }
  ];
  const tl = A.timeline(rows, t(5, 0), t(27, 0), 'week', [
    { key: 'A', match: (r) => r.artist === 'A' },
    { key: 'B', match: (r) => r.artist === 'B' }
  ]);
  assert.equal(tl.buckets.length, 4);
  assert.equal(tl.buckets[0], new Date(2026, 0, 5).getTime());
  assert.deepEqual(tl.series[0].values, [3, 0, 0, 0.5]);
  assert.deepEqual(tl.series[1].values, [0, 1, 0, 0]);
});

test('timeline miesięczny i dzienny', () => {
  const rows = [{ t: new Date(2026, 1, 3).getTime(), artist: 'A', ms: 60000 }];
  const m = A.timeline(rows, new Date(2026, 0, 15).getTime(), new Date(2026, 3, 1).getTime(), 'month', [{ key: 'A', match: () => true }]);
  assert.deepEqual(m.series[0].values, [0, 1, 0]);
  const d = A.timeline(rows, new Date(2026, 1, 1).getTime(), new Date(2026, 1, 8).getTime(), 'day', [{ key: 'A', match: () => true }]);
  assert.equal(d.buckets.length, 7);
  assert.deepEqual(d.series[0].values, [0, 0, 1, 0, 0, 0, 0]);
});

test('artistDetails', () => {
  const { rows } = A.normalizeRows([
    ext('2025-01-01T10:00:00Z', 'A', 'S1', 200000),
    ext('2026-01-01T10:00:00Z', 'A', 'S2', 100000),
    ext('2026-01-02T10:00:00Z', 'B', 'S3', 100000)
  ]);
  const d = A.artistDetails(rows, 'A');
  assert.equal(d.plays, 2);
  assert.equal(d.tracks, 2);
  assert.equal(d.first, Date.parse('2025-01-01T10:00:00Z'));
  assert.equal(d.topTracks[0].name, 'S1');
});

test('ten sam utwór pod dwoma URI (singiel + album) liczy się razem', () => {
  const { rows } = A.normalizeRows([
    ext('2026-01-01T10:00:00Z', 'A', 'Song', 100000, { spotify_track_uri: 'spotify:track:single' }),
    ext('2026-01-02T10:00:00Z', 'A', 'Song', 100000, { spotify_track_uri: 'spotify:track:album' })
  ]);
  const tracks = A.top(rows, 'track');
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].plays, 2);
});

test('rankTimeline: kto był nr 1 w każdym tygodniu', () => {
  const t = (d) => new Date(2026, 0, d, 12).getTime(); // 5 sty 2026 = poniedziałek
  const rows = [
    { t: t(5), artist: 'A', ms: 300000 }, { t: t(6), artist: 'B', ms: 100000 },
    { t: t(12), artist: 'B', ms: 400000 }, { t: t(13), artist: 'A', ms: 100000 }, { t: t(14), artist: 'C', ms: 50000 },
    { t: t(19), artist: 'B', ms: 200000 }
  ];
  const r = A.rankTimeline(rows, new Date(2026, 0, 5).getTime(), new Date(2026, 0, 26).getTime(), 'week', { depth: 2, limit: 3 });
  assert.deepEqual(r.leaders.map((l) => l && l.name), ['A', 'B', 'B']);
  assert.deepEqual(r.kings, [{ name: 'B', weeks: 2 }, { name: 'A', weeks: 1 }]);
  const byKey = Object.fromEntries(r.series.map((s) => [s.key, s.values]));
  assert.deepEqual(byKey.B, [2, 1, 1]);
  assert.deepEqual(byKey.A, [1, 2, null]);
  assert.deepEqual(byKey.C, [null, null, null]); // C był 3. — poza depth=2
  const out = A.rankTimeline(rows, new Date(2026, 0, 5).getTime(), new Date(2026, 1, 2).getTime(), 'week', { depth: 2, limit: 3, outside: true });
  const o = Object.fromEntries(out.series.map((s) => [s.key, s.values]));
  assert.deepEqual(o.A, [1, 2, 3, null]); // 3 = „poza top 2”, null = tydzień bez odsłuchów
});

test('listeningHours: godziny i dni tygodnia w czasie lokalnym', () => {
  const t = (d, h) => new Date(2026, 0, d, h, 30).getTime(); // 5 sty 2026 = poniedziałek
  const r = A.listeningHours([
    { t: t(5, 8), ms: 60000 }, { t: t(5, 8), ms: 60000 }, { t: t(11, 23), ms: 30000 } // niedziela 23:30
  ]);
  assert.equal(r.hours[8], 120000);
  assert.equal(r.hours[23], 30000);
  assert.equal(r.days[0], 120000);
  assert.equal(r.days[6], 30000);
  assert.equal(r.peakHour, 8);
  assert.equal(r.peakDay, 0);
  assert.equal(A.listeningHours([]).peakHour, null);
});

test('records: najdłuższa seria na nr 1, łączna liczba tygodni i największy peak', () => {
  const t = (d) => new Date(2026, 0, d, 12).getTime(); // 5 sty 2026 = poniedziałek
  const rows = [
    { t: t(5), artist: 'A', track: 'a1', ms: 300000 }, { t: t(6), artist: 'B', track: 'b1', ms: 100000 },   // tydz. 1: A
    { t: t(12), artist: 'A', track: 'a1', ms: 200000 }, { t: t(13), artist: 'B', track: 'b1', ms: 100000 }, // tydz. 2: A
    { t: t(19), artist: 'B', track: 'b1', ms: 500000 },                                                    // tydz. 3: B
    { t: t(26), artist: 'A', track: 'a2', ms: 900000 },                                                    // tydz. 4: A
    { t: t(2 + 35), artist: 'A', track: 'a2', ms: 100000 }                                                 // tydz. 6 (po przerwie): A
  ];
  const r = A.records(rows, 'artist');
  assert.equal(r.longest.name, 'A');
  assert.equal(r.longest.weeks, 2);
  assert.equal(r.leaders[0].name, 'A');
  assert.equal(r.leaders[0].weeks, 4);
  assert.equal(r.leaders[0].longest, 2);
  assert.equal(r.leaders.find((x) => x.name === 'B').weeks, 1);
  assert.equal(r.peaks[0].name, 'A');
  assert.equal(r.peaks[0].ms, 900000);
  const tr = A.records(rows, 'track');
  assert.equal(tr.peaks[0].name, 'a2');
  assert.equal(tr.peaks[0].week, new Date(2026, 0, 26).getTime());
});

test('summary: liczy też albumy (bez pustych)', () => {
  const r = A.summary([
    { t: 1000, artist: 'A', track: 'x', album: 'LP', ms: 60000 },
    { t: 2000, artist: 'A', track: 'y', album: 'LP', ms: 60000 },
    { t: 3000, artist: 'B', track: 'z', album: '', ms: 60000 }
  ], 0, 86_400_000);
  assert.equal(r.albums, 1);
  assert.equal(r.artists, 2);
});

test('mergeRows: nowszy eksport dokłada brakujące odsłuchy bez duplikatów, wynik posortowany', () => {
  const mk = (t, track, ms = 60000) => ({ t, artist: 'A', track, album: '', uri: '', ms });
  const old = [mk(1000, 'x'), mk(2000, 'y')];
  const fresh = [mk(2000, 'y'), mk(3000, 'z'), mk(500, 'w')]; // y się powtarza, w jest starsze
  const r = A.mergeRows(old, fresh);
  assert.deepEqual(r.map((x) => x.track), ['w', 'x', 'y', 'z']);
  assert.equal(A.mergeRows(old, old).length, 2);
  assert.equal(old.length, 2); // wejście nietknięte
});

test('rankSeries: pozycje w każdym okresie, „dalej” i lider', () => {
  const day = 86_400_000;
  const t0 = new Date(2024, 0, 1).getTime();
  const rows = [
    { t: t0 + 1000, artist: 'A', track: 'a', album: '', uri: '', ms: 300_000 },
    { t: t0 + 2000, artist: 'B', track: 'b', album: '', uri: '', ms: 100_000 },
    { t: t0 + day + 1000, artist: 'B', track: 'b', album: '', uri: '', ms: 400_000 },
    { t: t0 + day + 2000, artist: 'C', track: 'c', album: '', uri: '', ms: 100_000 }
  ];
  const r = A.rankSeries(rows, t0, t0 + 3 * day, 'day', 'artist', ['A', 'B'], { depth: 1 });
  assert.deepStrictEqual(r.series[0].values, [1, 2, null]);
  assert.deepStrictEqual(r.series[1].values, [2, 1, null]);
  assert.strictEqual(r.leaders[1].name, 'B');
  assert.strictEqual(r.leaders[2], null);
});

test('rankSeries i smooth: średnia ruchoma wygładza jednodniowego lidera', () => {
  const day = 86_400_000;
  const t0 = new Date(2024, 0, 1).getTime();
  const row = (d, artist, min) => ({ t: t0 + d * day + 1000, artist, track: artist, album: '', uri: '', ms: min * 60_000 });
  const rows = [row(0, 'A', 60), row(1, 'A', 60), row(2, 'B', 100), row(3, 'A', 60), row(4, 'A', 60)];
  const exact = A.rankSeries(rows, t0, t0 + 5 * day, 'day', 'artist', ['A']);
  assert.deepStrictEqual(exact.series[0].values, [1, 1, 11, 1, 1]);
  const avg = A.rankSeries(rows, t0, t0 + 5 * day, 'day', 'artist', ['A'], { window: 3 });
  assert.deepStrictEqual(avg.series[0].values, [1, 1, 1, 1, 1]);
  assert.deepStrictEqual(A.smooth([0, 30, 0], 3), [15, 10, 15]);
  assert.deepStrictEqual(A.smooth([1, 2], 1), [1, 2]);
});

test('itemDetails: utwór i album — suma, pominięcia, najlepszy dzień', () => {
  const day = 86_400_000;
  const base = Date.UTC(2025, 0, 6, 12);
  const row = (t, track, ms, album = 'Alb', artist = 'X') => ({ t, track, artist, album, ms });
  const rows = [row(base, 'A', 200_000), row(base + 1000, 'A', 5_000), row(base + day, 'A', 180_000), row(base + day + 10, 'A', 180_000), row(base + day + 20, 'B', 100_000)];
  const key = A.keyOf('track', rows[0]);
  const t = A.itemDetails(rows, 'track', key);
  assert.equal(t.name, 'A');
  assert.equal(t.plays, 3);
  assert.equal(t.skips, 1);
  assert.equal(t.bestDay.plays, 2);
  assert.equal(t.first, base);
  const al = A.itemDetails(rows, 'album', A.keyOf('album', rows[0]));
  assert.equal(al.tracks.length, 2);
  assert.equal(A.itemDetails(rows, 'track', 'nie ma'), null);
});

test('compareUsers: zgodność 100 dla identycznych, 0 dla rozłącznych', () => {
  const r = (artist, ms) => ({ t: 1, track: `${artist} t`, artist, album: 'a', ms });
  const a = [r('P', 60_000), r('Q', 60_000)];
  assert.equal(A.compareUsers(a, a).score, 100);
  assert.equal(A.compareUsers(a, [r('Z', 60_000)]).score, 0);
  const c = A.compareUsers(a, [r('P', 60_000), r('Z', 60_000)]);
  assert.equal(c.score, 50);
  assert.equal(c.sharedArtists, 1);
  assert.equal(c.artists[0].name, 'P');
});

test('rangeBounds: własny zakres [od, do) i zabezpieczenie przed złymi danymi', () => {
  const anchor = new Date(2026, 10, 21, 15).getTime();
  const from = new Date(2026, 2, 1).getTime(), to = new Date(2026, 2, 11).getTime();
  assert.deepEqual(A.rangeBounds('custom', anchor, { from, to }), { from, to });
  // brak lub odwrócone daty → 28 dni
  assert.deepEqual(A.rangeBounds('custom', anchor, {}), A.rangeBounds('28d', anchor));
  assert.deepEqual(A.rangeBounds('custom', anchor, { from: to, to: from }), A.rangeBounds('28d', anchor));
});

// ── pola z eksportu, typ słuchacza, odkrycia
test('normalizeRows: zachowuje skip, shuffle, urządzenie, kraj i powód końca', () => {
  const base = { ts: '2024-03-01T10:00:00Z', ms_played: 120000, master_metadata_album_artist_name: 'A', master_metadata_track_name: 'x', master_metadata_album_album_name: 'LP' };
  const { rows } = A.normalizeRows([
    { ...base, skipped: null, reason_end: 'fwdbtn', shuffle: true, platform: 'Android OS 14 (Samsung)', conn_country: 'pl' },
    { ...base, ts: '2024-03-01T11:00:00Z', skipped: false, reason_end: 'trackdone', shuffle: false, platform: 'Windows 10 (10.0; x64)' },
    { ...base, ts: '2024-03-01T12:00:00Z' }
  ]);
  assert.deepEqual([rows[0].skip, rows[0].shuf, rows[0].plat, rows[0].cc, rows[0].rend], [1, 1, 'phone', 'PL', 'fwdbtn']);
  assert.deepEqual([rows[1].skip, rows[1].shuf, rows[1].plat], [0, 0, 'pc']);
  assert.equal(rows[2].skip, undefined);
  assert.equal(rows[2].plat, undefined);
  assert.deepEqual(A.skipStats(rows), { known: 2, skipped: 1 });
});

test('platformKind: rodzaje urządzeń', () => {
  assert.equal(A.platformKind('web_player windows 10;chrome'), 'web');
  assert.equal(A.platformKind('iOS 17.1 (iPhone14,2)'), 'phone');
  assert.equal(A.platformKind('OS X 14.0 [arm 0]'), 'pc');
  assert.equal(A.platformKind('Partner google cast_audio'), 'speaker');
  assert.equal(A.platformKind('Android TV'), 'tv');
  assert.equal(A.platformKind(''), null);
});

test('mergeRows: ponowny eksport uzupełnia brakujące pola i liczy je w enriched', () => {
  const old = [{ t: 1000, artist: 'A', track: 'x', album: '', uri: '', ms: 100000 }];
  const fresh = [{ t: 1000, artist: 'A', track: 'x', album: '', uri: '', ms: 100000, skip: 1, plat: 'pc' }];
  const out = A.mergeRows(old, fresh);
  assert.equal(out.length, 1);
  assert.equal(out.enriched, 1);
  assert.equal(out[0].skip, 1);
  assert.equal(A.mergeRows(out, fresh).enriched, 0);
});

test('mergeRows: ponowny eksport dopisuje uri do starych odsłuchów bez niego (np. zapis z GitHuba, zob. cloud.js)', () => {
  // Stary stan, taki jak po odczycie przez cloud.js (decodeRows) sprzed URI w zapisie: zawsze uri: ''.
  const fromCloud = [{ t: 1000, artist: 'A', track: 'x', album: '', uri: '', ms: 100000 }];
  const fullExport = [{ t: 1000, artist: 'A', track: 'x', album: '', uri: 'spotify:track:ABC', ms: 100000 }];
  const merged = A.mergeRows(fromCloud, fullExport);
  assert.equal(merged.length, 1);
  assert.equal(merged.enriched, 1);
  assert.equal(merged[0].uri, 'spotify:track:ABC');
  // I przeżywa kolejny zapis/odczyt przez cloud.js (gałąź „dane”).
  const C = require('./cloud.js');
  const enc = C.encodeRows(merged);
  const year = new Date(1000).getUTCFullYear();
  const back = C.decodeRows([enc[year]]);
  assert.equal(back[0].uri, 'spotify:track:ABC');
});

test('listenerType: nocny marek, weekendowiec, za mało danych', () => {
  const hours = new Array(24).fill(0);
  hours[23] = 50 * 60_000; hours[1] = 30 * 60_000; hours[12] = 10 * 60_000;
  const days = [0, 0, 0, 0, 0, 60 * 60_000, 30 * 60_000];
  const t = A.listenerType({ hours, days, total: 90 * 60_000 });
  assert.equal(t.id, 'night');
  assert.ok(t.isWeekender);
  assert.equal(A.listenerType({ hours, days, total: 60_000 }), null);
});

test('discoveries: liczy pierwsze odtworzenia w zakresie, pomija pierwsze 30 dni historii', () => {
  const D = 86_400_000;
  const t0 = Date.UTC(2024, 0, 1, 12);
  const mk = (day, artist, track, ms = 200000) => ({ t: t0 + day * D, artist, track, album: '', uri: '', ms });
  const rows = [mk(0, 'Old', 'o'), mk(2, 'Early', 'e'), mk(40, 'Old', 'o'), mk(41, 'New', 'n'), mk(42, 'New', 'n2'), mk(43, 'New', 'n'), mk(44, 'Tiny', 't', 5000)];
  const from = t0 + 35 * D, to = t0 + 60 * D;
  const slice = A.sliceRange(rows, from, to);
  const d = A.discoveries(rows, slice, from, to, 'artist', { unit: 'week' });
  assert.equal(d.count, 1);
  assert.equal(d.list[0].name, 'New');
  assert.equal(d.values.reduce((a, b) => a + b, 0), 1);
  const dt = A.discoveries(rows, slice, from, to, 'track');
  assert.equal(dt.count, 2);
  const early = A.discoveries(rows, A.sliceRange(rows, t0, to), t0, to, 'artist');
  assert.equal(early.count, 1); // „Early” i „Old” mieszczą się w pierwszych 30 dniach
  assert.ok(early.warmup);
});

const playAt = (day, track, extra = {}, hour = 12) => ({ t: new Date(2024, 0, 1 + day, hour).getTime(), artist: 'A', track, album: '', uri: '', ms: 200000, ...extra });

test('obsessions: liczy najmocniejsze okno kolejnych dni, próg i krótkie odsłuchy', () => {
  const rows = [];
  for (let i = 0; i < 8; i++) rows.push(playAt(i % 3, 'petla', {}, 8 + i));
  for (let i = 0; i < 8; i++) rows.push(playAt(i * 5, 'rozrzucony'));
  for (let i = 0; i < 8; i++) rows.push(playAt(1, 'przewijany', { ms: 5000 }, i));
  rows.sort((a, b) => a.t - b.t);
  const out = A.obsessions(rows);
  assert.deepEqual(out.map((o) => o.name), ['petla']);
  assert.equal(out[0].plays, 8);
  assert.equal(out[0].from, new Date(2024, 0, 1).getTime());
  assert.equal(out[0].to, new Date(2024, 0, 3).getTime());
});

test('forgotten: ulubione niesłuchane od roku; krótka historia = tooShort', () => {
  const rows = [];
  for (let i = 0; i < 10; i++) rows.push(playAt(i, 'stary'));
  for (let i = 0; i < 10; i++) rows.push(playAt(i, 'wciaz', {}, 13));
  rows.push(playAt(500, 'wciaz'));
  rows.sort((a, b) => a.t - b.t);
  const anchor = rows[rows.length - 1].t;
  const f = A.forgotten(rows, anchor);
  assert.deepEqual(f.list.map((x) => x.name), ['stary']);
  assert.equal(f.count, 1);
  assert.equal(f.tooShort, false);
  assert.equal(A.forgotten(rows.slice(0, 5), rows[4].t).tooShort, true);
});

test('mostSkipped i breakdown: brak pola = nieznane', () => {
  const rows = [];
  for (let i = 0; i < 6; i++) rows.push(playAt(i, 'nudny', { skip: i < 4 ? 1 : 0, plat: 'phone', cc: 'PL' }));
  for (let i = 0; i < 6; i++) rows.push(playAt(i, 'dobry', { skip: 0, plat: 'pc', cc: 'ZZ' }, 13));
  for (let i = 0; i < 6; i++) rows.push(playAt(i, 'nieznany', {}, 14));
  const s = A.mostSkipped(rows, 'track');
  assert.deepEqual(s.map((x) => x.name), ['nudny']);
  assert.equal(s[0].known, 6);
  assert.equal(s[0].skipped, 4);
  const d = A.breakdown(rows, 'plat');
  assert.equal(d.known, 12);
  assert.equal(d.total, 18);
  assert.equal(d.list[0].share, 0.5);
  assert.deepEqual(A.breakdown(rows, 'cc').list.map((x) => x.id), ['PL']);
});

test('artistProfile: miejsce w każdym roku, najlepszy miesiąc, album i wszystkie utwory', () => {
  const at = (y, m, d) => new Date(y, m, d, 12).getTime();
  const mk = (t, artist, track, album, ms) => ({ t, artist, track, album, uri: '', ms });
  const rows = [
    mk(at(2022, 0, 5), 'B', 'b', 'BL', 100000),
    mk(at(2023, 1, 1), 'A', 'x', 'L1', 200000), mk(at(2023, 1, 2), 'B', 'b', 'BL', 300000),
    mk(at(2024, 5, 1), 'B', 'b', 'BL', 100000),
    mk(at(2025, 2, 1), 'A', 'y', 'L2', 400000), mk(at(2025, 2, 9), 'A', 'x', 'L1', 100000), mk(at(2025, 3, 1), 'B', 'b', 'BL', 50000)
  ];
  const p = A.artistProfile(rows, 'A');
  assert.deepEqual(p.years.map((y) => [y.year, y.rank]), [[2025, 1], [2024, null], [2023, 2]]);
  assert.equal(p.bestMonth.month, new Date(2025, 2, 1).getTime());
  assert.equal(p.album.name, 'L2');
  assert.deepEqual(p.tracks.map((t) => t.name), ['y', 'x']);
  assert.equal(A.artistProfile(rows, 'nikt'), null);
});

test('compareRanks: awanse, spadki, nowości i wypadnięcia z topki', () => {
  const mk = (list) => A.normalizeRows(list.flatMap(([artist, min], i) => [ext(`2025-01-0${i + 1}T10:00:00Z`, artist, 'x', min * 60000)])).rows;
  const before = mk([['Ala', 30], ['Bob', 20], ['Cyd', 10], ['Dan', 5]]);
  const after = mk([['Cyd', 40], ['Ala', 30], ['Ewa', 20], ['Bob', 1]]);
  const c = A.compareRanks(before, after, 'artist', { limit: 3 });
  assert.deepEqual(c.b.map((e) => [e.name, e.status, e.move, e.entered]), [['Cyd', 'up', 2, false], ['Ala', 'down', -1, false], ['Ewa', 'new', null, true]]);
  assert.deepEqual(c.a.map((e) => [e.name, e.otherRank, e.dropped]), [['Ala', 2, false], ['Bob', 4, true], ['Cyd', 1, false]]);
  assert.deepEqual(c.dropped.map((e) => e.name), ['Bob']);
  assert.deepEqual(c.entered.map((e) => e.name), ['Ewa']);
  assert.deepEqual(A.compareRanks([], after, 'artist', { limit: 2 }).b.map((e) => e.status), ['new', 'new']);
});

/** Ile dni ma ostatni, niepełny tydzień (od poniedziałku). */
const rowsInLastWeek = (rows) => (new Date(rows.at(-1).t).getDay() + 6) % 7 + 1;
test('raceFrames: ostatnia klatka zgadza się z topką całej historii, okno roczne gubi stare odsłuchy', () => {
  const D = 86_400_000;
  const t0 = new Date(2020, 0, 6, 12).getTime();
  const mk = (day, artist, ms = 200000) => ({ t: t0 + day * D, artist, track: 'x', album: '', uri: '', ms });
  const rows = [];
  for (let d = 0; d < 800; d++) {
    rows.push(mk(d, d < 200 ? 'Dawny' : 'Nowy', d < 200 ? 900000 : 200000));
    rows.push(mk(d, `Tło ${d % 7}`, 40000 + (d % 7) * 1000), mk(d, 'Krótki', 1000));
  }
  const total = A.raceFrames(rows, { depth: 3 });
  assert.ok(total.times.every((t, i) => !i || t > total.times[i - 1]));
  assert.equal(total.times.at(-1), rows.at(-1).t);
  const end = (d) => d.artists.map((a) => [a.name, a.values.at(-1)]).sort((a, b) => b[1] - a[1]);
  assert.deepEqual(end(total).slice(0, 3), A.top(rows, 'artist', { limit: 3 }).map((x) => [x.name, x.ms]));
  const year = A.raceFrames(rows, { depth: 3, mode: 'year' });
  assert.equal(year.artists.find((a) => a.name === 'Dawny').values.at(-1), 0);
  assert.equal(end(year)[0][0], 'Nowy');
  const plays = A.raceFrames(rows, { sortBy: 'plays', depth: 20 });
  assert.ok(!plays.artists.some((a) => a.name === 'Krótki'));
  assert.equal(plays.artists.find((a) => a.name === 'Nowy').values.at(-1), 600);
  // Pół roku: okno krótsze od rocznego, więc suma na końcu też mniejsza.
  const half = A.raceFrames(rows, { depth: 3, mode: 'half' });
  assert.equal(end(half)[0][1], 26 * 7 * 200000 - (7 - rowsInLastWeek(rows)) * 200000);
  const twin = [mk(0, 'A'), mk(1, 'B'), mk(2, 'B')];
  const tracks = A.raceFrames(twin, { kind: 'track' });
  assert.deepEqual(tracks.artists.map((x) => [x.name, x.artist, x.values.at(-1)]), [['x', 'A', 200000], ['x', 'B', 400000]]); // ten sam tytuł, dwa utwory
  assert.deepEqual(A.raceFrames(twin, { kind: 'album' }).artists, []); // bez nazwy albumu
  assert.deepEqual(A.raceFrames([]), { times: [], artists: [] });
});

test('wersje utworu: remaster, goście i edycja radiowa to jeden utwór; koncert, akustyk i remiks osobno', () => {
  const same = ['Hit', 'Hit - Remastered 2011', 'Hit (2011 Remaster)', 'Hit (feat. Ktoś)', 'Hit - Radio Edit'];
  const other = ['Hit - Live', 'Hit (Acoustic)', 'Hit - Ktoś Remix'];
  const rows = [...same, ...other].map((track, i) => ({ t: 1e12 + i * 2e5, artist: 'A', track, album: '', uri: '', ms: 60_000 }));
  const top = A.top(rows, 'track', { sortBy: 'plays', limit: 0 });
  assert.equal(top.length, 4);
  assert.equal(top[0].plays, 5);
  assert.equal(top[0].name, 'Hit');
  assert.equal(top[0].titles.size, 5);
});
