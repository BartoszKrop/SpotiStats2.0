// Uruchom: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const Art = require('./art.js');

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };

test('pickArtist: dokładna nazwa (bez diakrytyków/wielkości liter), odrzuca pusty obrazek', () => {
  const list = [{ name: 'Sanah Fan', picture_big: 'x' }, { name: 'SANAH', picture_big: 'https://c/artist/abc/500x500.jpg' }];
  assert.equal(Art.pickArtist(list, 'sanah'), 'https://c/artist/abc/500x500.jpg');
  assert.equal(Art.pickArtist([{ name: 'Beyoncé', picture_big: 'u' }], 'Beyonce'), 'u');
  assert.equal(Art.pickArtist([{ name: 'X', picture_big: 'https://c/images/artist//500x500-000000-80-0-0.jpg' }], 'X'), null);
  assert.equal(Art.pickArtist([], 'X'), null);
});

test('pickAlbum: tytuł + wykonawca, w ostateczności sam tytuł', () => {
  const list = [{ title: 'LP', artist: { name: 'Inny' }, cover_big: 'zly' }, { title: 'LP', artist: { name: 'Ala' }, cover_big: 'dobry' }];
  assert.equal(Art.pickAlbum(list, 'Ala', 'lp'), 'dobry');
  assert.equal(Art.pickAlbum([{ title: 'LP', artist: { name: 'Inny' }, cover_big: 'jedyny' }], 'Ala', 'LP'), 'jedyny');
});

test('loader: pobiera raz, zapamiętuje (też brak), po odświeżeniu nie pyta ponownie', async () => {
  const storage = mem();
  const calls = [];
  const fetchJson = async (url) => { calls.push(url); return { data: url.includes('Ala') ? [{ name: 'Ala', picture_big: 'https://c/artist/1/500.jpg' }] : [] }; };
  let changes = 0;
  const l = Art.createLoader({ storage, fetchJson, onChange: () => changes++, spacingMs: 0 });
  assert.equal(l.artist('Ala'), null); // jeszcze nie ma
  l.artist('Ala'); l.artist('Nikt'); // duplikat nie dubluje zapytania
  await l.whenIdle();
  l.flush();
  assert.equal(calls.length, 2);
  assert.equal(l.artist('Ala'), 'https://c/artist/1/500.jpg');
  assert.equal(l.artist('Nikt'), null);
  assert.ok(changes >= 1);
  const l2 = Art.createLoader({ storage, fetchJson, spacingMs: 0 });
  assert.equal(l2.artist('Ala'), 'https://c/artist/1/500.jpg');
  l2.artist('Nikt'); await l2.whenIdle();
  assert.equal(calls.length, 2); // brak też zapamiętany (ponowna próba dopiero po 14 dniach)
});

test('loader: błąd sieci nie zapisuje „braku”, kolejna próba możliwa', async () => {
  const storage = mem();
  let fail = true; let n = 0;
  const fetchJson = async () => { n++; if (fail) throw new Error('x'); return { data: [{ name: 'Ala', picture_big: 'u' }] }; };
  const l = Art.createLoader({ storage, fetchJson, spacingMs: 0 });
  l.artist('Ala'); await l.whenIdle();
  fail = false;
  l.artist('Ala'); await l.whenIdle();
  assert.equal(n, 2);
  assert.equal(l.artist('Ala'), 'u');
});

test('dominantColor: przeważający odcień, szarość bez koloru, kontrast pod biały tekst', () => {
  const px = (...list) => list.flatMap(([n, r, g, b]) => Array.from({ length: n }, () => [r, g, b, 255]).flat());
  const { dominantColor } = require('./art.js');
  const red = dominantColor(px([60, 200, 30, 30], [20, 30, 60, 200], [40, 10, 10, 10]));
  assert.ok(red.h < 15 || red.h > 345);
  assert.equal(dominantColor(px([50, 120, 120, 120], [50, 240, 240, 240])).s, 0);
  assert.ok(dominantColor(px([50, 255, 240, 40])).l < 0.3); // jasny żółty przyciemniony
  assert.equal(dominantColor([]), null);
});

test('createTracklists: lista utworów albumu raz z sieci, błąd się nie zapisuje', async () => {
  const art = require('./art.js');
  const box = new Map();
  const storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  let calls = 0, broken = true;
  const get = art.createTracklists({ storage, fetchJson: async (u) => {
    calls++;
    if (broken) return { error: { code: 4 } };
    return u.includes('/search/') ? { data: [{ id: 1, title: 'LP', artist: { name: 'Inny' } }, { id: 2, title: 'LP (Deluxe)', artist: { name: 'Żuk' } }] } : { data: [{ title: `z ${u.match(/album\/(\d)/)[1]}` }] };
  } });
  await assert.rejects(get('Żuk', 'LP'));
  broken = false;
  assert.deepEqual(await get('Żuk', 'LP'), ['z 2']);
  assert.deepEqual(await get('żuk', 'lp'), ['z 2']);
  assert.equal(calls, 3);
  assert.equal(await get('Nikt', 'LP'), null);
});
