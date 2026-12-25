// Uruchom: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickDeezerTrack, pickSpotifyAlbum, pickSpotifyTrack, updateCovers, wanted } from './okladki.mjs';

const pic = (url) => [{ url: `${url}640`, width: 640 }, { url: `${url}300`, width: 300 }, { url: `${url}64`, width: 64 }];
const NOW = Date.parse('2026-12-25T12:00:00Z');
const opts = { spacingMs: 0, now: NOW };
function mock(handler) {
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(decodeURIComponent(url)); const r = handler(decodeURIComponent(url)); return { ok: !r.status, status: r.status || 200, json: async () => r }; };
  return urls;
}

test('wanted: najpierw czołówki okresów, także ta z ostatnich dni, potem reszta', () => {
  const day = 86_400_000, rows = [];
  for (let i = 0; i < 60; i++) rows.push({ t: NOW - 900 * day + i, artist: `A${i}`, track: `T${i}`, album: `LP${i}`, uri: '', ms: 1e6 - i });
  rows.push({ t: NOW, artist: 'Nowy', track: 'Hit', album: 'Singiel', uri: '', ms: 1000 });
  const w = wanted([rows, []]);
  assert.deepEqual(w.albums[0], { key: 'nowy|singiel', artist: 'Nowy', album: 'Singiel', track: 'Hit' });
  assert.equal(w.albums.length, 61);
  assert.equal(w.artists.length, 61);
});

test('dopasowanie: ten sam wykonawca, dopiski w tytule nie przeszkadzają, cudzych okładek nie bierze', () => {
  const list = [{ name: 'LP', artists: [{ name: 'Inny' }], images: pic('zly') }, { name: 'LP (Deluxe Edition)', artists: [{ name: 'Żuk' }], images: pic('ok') }];
  assert.equal(pickSpotifyAlbum(list, 'żuk', 'LP'), 'ok300');
  assert.equal(pickSpotifyAlbum(list.slice(0, 1), 'Żuk', 'LP'), null);
  const tracks = [{ name: 'Hit - Remastered', artists: [{ name: 'Ala' }], album: { name: 'Składanka', images: pic('s') } }, { name: 'Hit (feat. X)', artists: [{ name: 'Ala' }], album: { name: 'LP', images: pic('lp') } }];
  assert.equal(pickSpotifyTrack(tracks, 'Ala', 'Hit', 'LP'), 'lp300');
  assert.equal(pickSpotifyTrack(tracks, 'Ala', 'Inne', 'LP'), null);
  assert.equal(pickDeezerTrack([{ title: 'Hit', artist: { name: 'Ala' }, album: { title: 'LP', cover_big: 'https://c/images/cover//500.jpg' } }], 'Ala', 'Hit', 'LP'), null);
});

test('updateCovers: Spotify, potem utwór, potem Deezer; stary „brak” sprawdza od razu, świeżego nie', async () => {
  const covers = { 'a|stary': { img: null, at: '2026-12-24T00:00:00Z' }, 'a|swiezy': { img: null, at: '2026-12-24T00:00:00Z', v: 2 }, 'a|jest': { img: 'x' } };
  const urls = mock((u) => {
    if (u.includes('type=track') && u.includes('Nuta')) return { tracks: { items: [{ name: 'Nuta', artists: [{ name: 'A' }], album: { name: 'inny', images: pic('t') } }] } };
    if (u.includes('deezer') && u.includes('album:"Dee"')) return { data: [{ id: 1, title: 'Dee', artist: { name: 'A' }, cover_big: 'https://d/cover/1/500.jpg' }] };
    return { data: [] };
  });
  const album = (n, track) => ({ key: `a|${n.toLowerCase()}`, artist: 'A', album: n, track });
  const n = await updateCovers(covers, [album('Stary', 'Nuta'), album('Swiezy'), album('Jest'), album('Dee'), album('Nic', 'Zero')], 'tok', opts);
  assert.equal(covers['a|stary'].img, 't300');
  assert.equal(covers['a|dee'].img, 'https://d/cover/1/500.jpg');
  assert.equal(covers['a|nic'].img, null);
  assert.deepEqual([n.checked, n.found, n.left], [3, 2, 0]);
  assert.ok(!urls.some((u) => /Swiezy|Jest/.test(u)));
});

test('updateCovers: limit Spotify przełącza na Deezera, limit Deezera nie zapisuje fałszywego braku', async () => {
  let deezerDown = false;
  const urls = mock((u) => u.includes('spotify') ? { status: 429 } : deezerDown ? { error: { code: 4, message: 'Quota' } } : { data: [{ id: 1, title: 'X', artist: { name: 'A' }, cover_big: 'https://d/cover/1/500.jpg' }] });
  const covers = {};
  await updateCovers(covers, [{ key: 'a|x', artist: 'A', album: 'X' }, { key: 'a|x2', artist: 'A', album: 'X' }], 'tok', opts);
  assert.ok(covers['a|x'].img && covers['a|x2'].img);
  assert.equal(urls.filter((u) => u.includes('spotify')).length, 1);
  deezerDown = true;
  const n = await updateCovers(covers, [{ key: 'a|y', artist: 'A', album: 'Y' }], null, opts);
  assert.match(n.note, /Quota/);
  assert.equal(covers['a|y'], undefined);
});
