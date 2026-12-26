/*
 * SpotiStats — service worker: aplikacja otwiera się z pamięci urządzenia (także bez internetu),
 * a nowa wersja strony pobiera się w tle i działa od następnego otwarcia.
 * Odsłuchami z gałęzi „dane” zajmuje się live.js; szyfr.json zawsze idzie z sieci.
 */
'use strict';

const SHELL = 'ss-shell-v1';
const IMAGES = 'ss-img-v1';
const MAX_IMAGES = 600;

/** Wszystko, czego potrzebuje strona. Nowy plik w index.html trzeba dopisać tutaj (pilnuje tego sw.test.js). */
const FILES = [
  './', './index.html', './spotify.html', './styles.css', './features.css', './manifest.webmanifest',
  './jszip.min.js', './analytics.js', './insights.js', './music.js', './music-ui.js', './top-ui.js', './charts.js', './art.js', './crypt.js', './cloud.js', './live.js', './player.js', './race.js', './days.js', './poster.js', './recap.js', './now.js', './days-ui.js', './search.js',
  './app/core.js', './app/nav.js', './app/images.js', './app/accounts.js', './app/render.js', './app/motion.js', './app/home.js', './app/discover.js', './app/habits.js', './app/time.js', './app/friends.js', './app/sheet.js', './app/artist-card.js', './app/settings.js', './app/order.js', './app/range.js', './app/sync.js', './app/playback.js', './app/capsule.js', './app/summaries.js', './app/menu.js', './app/confirm.js', './app/hints.js', './app/textsize.js', './app/pull.js', './app/demo.js', './app/events.js', './app/start.js',
  './ikony/icon.svg', './ikony/favicon-32.png', './ikony/apple-touch-icon.png', './ikony/icon-192.png', './ikony/icon-512.png'
];
const IMAGE_HOSTS = /(^|\.)(scdn\.co|spotifycdn\.com|dzcdn\.net)$/;

const urls = () => FILES.map((f) => new URL(f, self.registration.scope).href);

/** Pobiera komplet plików i dopiero gdy wszystkie dotarły, podmienia zapisane (bez mieszania wersji). */
async function refreshShell(mode) {
  const list = urls();
  const responses = await Promise.all(list.map((u) => fetch(u, { cache: mode })));
  if (!responses.every((r) => r.ok && !r.redirected)) throw new Error('niepełna aktualizacja');
  const cache = await caches.open(SHELL);
  await Promise.all(list.map((u, i) => cache.put(u, responses[i])));
}

self.addEventListener('install', (e) => {
  e.waitUntil(refreshShell('reload').then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (/^ss-(shell|img)-/.test(name) && name !== SHELL && name !== IMAGES) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

let updating = null;
/** Z opóźnieniem, żeby otwierająca się strona zdążyła wziąć z pamięci pliki z jednej wersji. */
function updateLater() {
  if (!updating) {
    updating = new Promise((r) => setTimeout(r, 5000))
      .then(() => refreshShell('no-cache'))
      .catch(() => {}) // brak sieci — zostaje to, co jest
      .finally(() => { updating = null; });
  }
  return updating;
}

async function fromShell(key, request) {
  const hit = await (await caches.open(SHELL)).match(key);
  return hit || fetch(request);
}

/** Zdjęcia: najpierw z pamięci. Zapisujemy tylko odpowiedzi CORS („nieprzejrzyste” zjadają limit miejsca). */
async function image(event) {
  const { request } = event;
  const cache = await caches.open(IMAGES);
  const hit = await cache.match(request.url);
  if (hit) return hit;
  let res;
  try {
    res = await fetch(request.url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    return fetch(request);
  }
  if (res.ok) {
    const copy = res.clone();
    event.waitUntil((async () => {
      await cache.put(request.url, copy);
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_IMAGES)).map((k) => cache.delete(k)));
    })().catch(() => {}));
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    const key = url.origin + url.pathname;
    if (!urls().includes(key)) return;
    event.respondWith(fromShell(key, request));
    if (request.mode === 'navigate') event.waitUntil(updateLater());
  } else if (request.destination === 'image' && IMAGE_HOSTS.test(url.hostname)) {
    event.respondWith(image(event));
  }
});
