// Uruchom: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('./now.js');

const at = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
const row = (t, artist, track, ms = 180_000) => ({ t, artist, track, album: '', uri: '', ms });
const song = (over = {}) => ({ is_playing: true, progress_ms: 60_000, item: { type: 'track', name: 'Hit', duration_ms: 200_000, artists: [{ name: 'Gość' }, { name: 'A' }], album: { name: 'LP', artists: [{ name: 'A' }], images: [{ url: 'd', width: 640 }, { url: 's', width: 64 }, { url: 'm', width: 300 }] } }, ...over });

test('parse: utwór z odpowiedzi Spotify, bez pauzy, reklam i podcastów', () => {
  const it = N.parse(song());
  assert.deepEqual([it.name, it.artists, it.by, it.cover, it.left], ['Hit', ['A', 'Gość'], 'Gość, A', 'm', 140_000]);
  assert.equal(N.parse(null), null);
  assert.equal(N.parse(song({ is_playing: false })), null);
  assert.equal(N.parse(song({ item: null })), null);
  assert.equal(N.parse(song({ item: { type: 'episode', name: 'Podcast' } })), null);
});

test('history: który to raz, od kiedy i bez przewinięć', () => {
  const rows = [row(at(2021, 3, 1), 'A', 'Hit', 5_000), row(at(2021, 5, 1), 'A', 'hit'), row(at(2022, 1, 1), 'B', 'Hit'), row(at(2024, 1, 1), 'A', 'Hit')];
  const h = N.history(rows, N.parse(song()));
  assert.deepEqual([h.plays, h.nth, h.first, h.artist], [2, 3, at(2021, 5, 1), 'A']);
  assert.ok(h.key);
  const fresh = N.history([row(at(2024, 1, 1), 'A', 'Inny')], N.parse(song()));
  assert.deepEqual([fresh.key, fresh.nth, fresh.artist], [null, 1, 'A']);
  assert.equal(N.history([], N.parse(song())).artist, null);
});

test('nextIn: po końcu utworu, ale nie za rzadko i nie za często', () => {
  assert.equal(N.nextIn({ left: 10_000 }), 12_000);
  assert.equal(N.nextIn({ left: 200_000 }), 45_000);
  assert.equal(N.nextIn({ left: 0 }), 5_000);
  assert.equal(N.nextIn(null), 60_000);
});
