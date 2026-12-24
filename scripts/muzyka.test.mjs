// Uruchom: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { accountRows, pickDeezerAlbum, rankMusic, updateMusicInfo } from './muzyka.mjs';

const fast = { spacingMs: 0, now: Date.parse('2026-12-24T12:00:00Z') };
function mock(handler) {
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); const body = handler(String(url)); return { ok: true, status: 200, json: async () => body }; };
  return urls;
}

test('album z Deezera: dokładny tytuł, potem bez dopisków, nigdy cudzy', () => {
  const list = [
    { id: 1, title: 'Discovery', artist: { name: 'Ktoś Inny' } },
    { id: 2, title: 'Discovery (Deluxe Edition)', artist: { name: 'Daft Punk' } },
    { id: 3, title: 'Discovery', artist: { name: 'Daft Punk' } }
  ];
  assert.equal(pickDeezerAlbum(list, 'Daft Punk', 'Discovery').id, 3);
  assert.equal(pickDeezerAlbum(list.slice(0, 2), 'daft punk', 'Discovery').id, 2);
  assert.equal(pickDeezerAlbum(list.slice(0, 1), 'Daft Punk', 'Discovery'), null);
});

test('accountRows łączy eksport i automat, rankMusic sortuje po czasie', async () => {
  const files = {
    'eksport.json': { files: ['eksport/2020.json'] }, 'eksport/2020.json': { v: 1, a: ['A'], t: ['x'], b: ['LP'], r: [[1, 5000, 0, 0, 0]] },
    'status.json': { files: ['odsluchy/2026.json'] }, 'odsluchy/2026.json': [{ master_metadata_album_artist_name: 'B', master_metadata_album_album_name: 'EP', ms_played: 9000 }]
  };
  const r = rankMusic([await accountRows(async (f) => files[f] ?? null)]);
  assert.deepEqual(r.albums.map((x) => x.key), ['b|ep', 'a|lp']);
  assert.deepEqual(r.artists.map((x) => x.ms), [9000, 5000]);
});

test('updateMusicInfo zapisuje rok i gatunki, nie pyta drugi raz', async () => {
  const urls = mock((u) => u.includes('spotify') ? { artists: { items: [{ name: 'A', genres: ['polish hip hop'] }] } }
    : u.includes('/album/7') ? { release_date: '2001-03-12', genres: { data: [{ name: 'Dance' }] } } : { data: [{ id: 7, title: 'LP', artist: { name: 'A' } }] });
  const info = {}, music = { artists: [{ key: 'a', artist: 'A' }], albums: [{ key: 'a|lp', artist: 'A', album: 'LP' }] };
  await updateMusicInfo(info, music, 'tok', fast);
  assert.deepEqual(info.albumy['a|lp'], { y: 2001, g: ['Dance'], at: '2026-12-24' });
  assert.deepEqual(info.wykonawcy.a.g, ['polish hip hop']);
  const n = urls.length;
  await updateMusicInfo(info, music, 'tok', fast);
  assert.equal(urls.length, n);
});

test('gdy Spotify nie podaje gatunków, przestaje pytać', async () => {
  const artists = Array.from({ length: 30 }, (_, i) => ({ key: `a${i}`, artist: `a${i}` }));
  const urls = mock((u) => ({ artists: { items: [{ name: decodeURIComponent(u.split('q=')[1]) }] } }));
  const info = {};
  await updateMusicInfo(info, { artists, albums: [] }, 'tok', fast);
  assert.equal(urls.length, 10);
  assert.equal(info.spotify, '2026-12-24');
  await updateMusicInfo(info, { artists, albums: [] }, 'tok', fast);
  assert.equal(urls.length, 10);
});

test('błąd limitu Deezera zatrzymuje pobieranie, ale zostawia to, co już jest', async () => {
  let k = 0;
  mock((u) => (u.includes('/album/') ? { release_date: '1999-01-01' } : ++k > 1 ? { error: { code: 4, message: 'Quota limit exceeded' } } : { data: [{ id: 1, title: 'x', artist: { name: 'A' } }] }));
  const info = {};
  const n = await updateMusicInfo(info, { artists: [], albums: ['x', 'y', 'z'].map((b) => ({ key: `a|${b}`, artist: 'A', album: b })) }, null, fast);
  assert.equal(n.years, 1);
  assert.match(n.error, /Quota/);
  assert.deepEqual(Object.keys(info.albumy), ['a|x']);
});
