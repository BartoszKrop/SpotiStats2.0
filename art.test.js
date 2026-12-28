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

test('pickAlbum: tytuł + wykonawca, dopisek nie przeszkadza, cudzej okładki nie bierze', () => {
  const list = [{ title: 'LP', artist: { name: 'Inny' }, cover_big: 'zly' }, { title: 'LP', artist: { name: 'Ala' }, cover_big: 'dobry' }];
  assert.equal(Art.pickAlbum(list, 'Ala', 'lp'), 'dobry');
  assert.equal(Art.pickAlbum([{ title: 'LP', artist: { name: 'Inny' }, cover_big: 'jedyny' }], 'Ala', 'LP'), null);
  assert.equal(Art.pickAlbum([{ title: 'LP (Deluxe)', artist: { name: 'Ala' }, cover_big: 'dlx' }], 'Ala', 'LP'), 'dlx');
});

test('pickPreview: tytuł + wykonawca, w ostateczności pierwszy wynik (Deezer sortuje po trafności)', () => {
  const list = [{ title: 'X', artist: { name: 'Inny' }, preview: 'zly' }, { title: 'X', artist: { name: 'Ala' }, preview: 'dobry' }];
  assert.equal(Art.pickPreview(list, 'x', 'Ala'), 'dobry');
  assert.equal(Art.pickPreview([{ title: 'Remix wersja', artist: { name: 'Ktoś' }, preview: 'jedyny' }], 'X', 'Ala'), 'jedyny');
  assert.equal(Art.pickPreview([], 'X', 'Ala'), null);
  assert.equal(Art.pickPreview([{ title: 'X', artist: { name: 'Ala' } }], 'X', 'Ala'), null); // brak pola preview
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

test('loader.preview: pobiera raz, zapamiętuje, osobny klucz niż artist/cover tego samego wykonawcy', async () => {
  const storage = mem();
  const calls = [];
  const fetchJson = async (url) => { calls.push(url); return { data: url.includes('track') ? [{ title: 'X', artist: { name: 'Ala' }, preview: 'https://cdn/p.mp3' }] : [{ name: 'Ala', picture_big: 'https://c/a.jpg' }] };
  };
  const l = Art.createLoader({ storage, fetchJson, spacingMs: 0 });
  assert.equal(l.preview('X', 'Ala'), null);
  l.artist('Ala'); // ten sam wykonawca, inny magazyn — nie powinien kolidować z kluczem fragmentu
  await l.whenIdle();
  assert.equal(l.preview('X', 'Ala'), 'https://cdn/p.mp3');
  assert.equal(l.artist('Ala'), 'https://c/a.jpg');
  assert.equal(calls.length, 2);
  l.preview('X', 'Ala'); // znany — nie pyta drugi raz
  await l.whenIdle();
  assert.equal(calls.length, 2);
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

test('loader: limit Deezera to nie „brak”, stare braki sprawdza ponownie, okładka znajdzie się po utworze', async () => {
  const storage = mem();
  storage.setItem('ss_art_v1', JSON.stringify({ 'c:ala|lp': { u: null, t: Date.now() }, 'a:ala': { u: 'foto', t: 1 } }));
  let quota = true; const calls = [];
  const fetchJson = async (u) => { calls.push(u); if (quota) return { error: { code: 4 } }; return u.includes('/track') ? { data: [{ title: 'Hit (feat. X)', artist: { name: 'Ala' }, album: { cover_big: 'okl' } }] } : { data: [] }; };
  const l = Art.createLoader({ storage, fetchJson, spacingMs: 0 });
  assert.equal(l.artist('Ala'), 'foto');
  l.cover('Ala', 'LP', 'Hit'); await l.whenIdle();
  quota = false;
  l.cover('Ala', 'LP', 'Hit'); await l.whenIdle();
  l.cover('Ala', 'LP', 'Hit'); await l.whenIdle();
  assert.equal(l.cover('Ala', 'LP', 'Hit'), 'okl');
  assert.equal(l.cover('Ala', 'LP'), null);
  assert.equal(calls.length, 3);
  l.cover('Ala', '', 'Hit');
  assert.equal(l.cover('Ala', '', 'Hit'), 'okl');
});

test('loader.preview: wygasły adres pobiera od nowa, świeży zostaje', async () => {
  let time = 1_000_000_000_000, n = 0;
  const fetchJson = async () => { n++; return { data: [{ title: 'X', artist: { name: 'Ala' }, preview: `https://cdn/${n}.mp3?hdnea=exp=${time / 1000 + 900}~hmac=a` }] }; };
  const l = Art.createLoader({ storage: mem(), fetchJson, spacingMs: 0, now: () => time });
  l.preview('X', 'Ala'); await l.whenIdle();
  time += 600_000;
  assert.match(l.preview('X', 'Ala'), /\/1\.mp3/);
  time += 600_000;
  assert.equal(l.preview('X', 'Ala'), null); // po 20 minutach już nie zagra
  await l.whenIdle();
  assert.match(l.preview('X', 'Ala'), /\/2\.mp3/);
  l.dropPreview('X', 'Ala');
  assert.equal(l.preview('X', 'Ala'), null);
});

test('loader.preview: dopiski w tytule nie przeszkadzają, a gdy nic nie ma, szuka luźniej (tylko pewny wynik)', async () => {
  const calls = [];
  const fetchJson = async (u) => {
    const q = new URL(u).searchParams.get('q'); calls.push(q);
    if (q === 'artist:"Queen" track:"Bohemian Rhapsody"') return { data: [{ title: 'Bohemian Rhapsody (Live)', artist: { name: 'Queen' }, preview: '' }, { title: 'Bohemian Rhapsody', artist: { name: 'Queen' }, preview: 'q' }] };
    if (q === 'TACONAFIDE Tamagotchi') return { data: [{ title: 'Tamagotchi', artist: { name: 'Karaoke' }, preview: 'zly' }, { title: 'Tamagotchi', artist: { name: 'Taconafide' }, preview: 't' }] };
    if (q === 'Nikt Coś') return { data: [{ title: 'Inne', artist: { name: 'Nikt' }, preview: 'zly' }] };
    return { data: [] };
  };
  const l = Art.createLoader({ storage: mem(), fetchJson, spacingMs: 0 });
  assert.equal(await l.findPreview('Bohemian Rhapsody - Remastered 2011', 'Queen'), 'q');
  assert.equal(calls.length, 1);
  assert.equal(await l.findPreview('Tamagotchi', 'TACONAFIDE'), 't');
  assert.equal(await l.findPreview('Coś', 'Nikt'), null);
  assert.equal(calls.length, 5);
  assert.equal(await l.findPreview('Coś', 'Nikt'), null); // brak zapamiętany
  assert.equal(calls.length, 5);
});

test('matchPreview: pełny tytuł przed skróconym, skład wykonawców może się różnić', () => {
  const list = [{ title: 'Hit', artist: { name: 'Ala' }, preview: 'studio' }, { title: 'Hit (Live)', artist: { name: 'Ala' }, preview: 'live' }];
  assert.equal(Art.matchPreview(list, 'Hit - Live', 'Ala'), 'live');
  assert.equal(Art.matchPreview(list, 'Hit - Remastered', 'Ala & Ola'), 'studio');
  assert.equal(Art.matchPreview(list, 'Hit', 'Al'), null);
});

test('loader.findPreview: kliknięty utwór wyprzedza kolejkę, błąd Deezera to wyjątek, a nie „brak”', async () => {
  const calls = []; let quota = false;
  const fetchJson = async (u) => { calls.push(new URL(u).searchParams.get('q')); return quota ? { error: { code: 4 } } : { data: [{ title: 'Klik', artist: { name: 'Ala' }, preview: 'k' }] }; };
  const l = Art.createLoader({ storage: mem(), fetchJson, spacingMs: 0, parallel: 1 });
  for (let i = 0; i < 5; i++) l.artist(`W${i}`);
  l.preview('Klik', 'Ala');
  assert.equal(await l.findPreview('Klik', 'Ala'), 'k');
  assert.match(calls[1], /Klik/);
  await l.whenIdle();
  quota = true;
  await assert.rejects(l.findPreview('Nowy', 'Ala'));
  quota = false;
  assert.equal(await l.findPreview('Nowy', 'Ala'), 'k'); // przybliżony wynik pierwszego zapytania
});
