/*
 * SpotiStats — Zdjęcia wykonawców, okładki, inicjały, linki i przyciski „Posłuchaj” (sam HTML).
 * Najważniejsze: artistAvatar, coverAvatar, listenLink, scheduleRender.
 */
'use strict';

// ─── ZDJĘCIA I OKŁADKI
function hueOf(name) {
  // FNV-1a + mieszanie, żeby podobne nazwy („Artist A”, „Artist B”) dostawały wyraźnie różne kolory.
  let h = 0x811c9dc5;
  for (const ch of String(name)) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12;
  return h % 360;
}
function initials(name) {
  const parts = String(name).replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '♪';
  return (parts[0][0] + (parts.length > 1 ? parts[1][0] : '')).toUpperCase();
}
function avatar(name, cls = '') {
  return `<span class="avatar ${cls}" style="--h:${hueOf(name)}" aria-hidden="true">${esc(initials(name))}</span>`;
}
let art = null;
let renderTimer = 0;
let nowUi = null; // pasek „Teraz gra” (now.js)
const NOW_SLOT_KEY = 'ss_spotify_slot'; // czyje konto połączono w „Odtwarzanie Spotify”
let race = null; // odtwarzacz „Wyścigu wykonawców”
let renderAfterRace = false;
let recap = null; // „Podsumowanie roku” (recap.js)
let daysUi = null; // „W ten dzień” i kalendarz (days-ui.js)
let musicUi = null; // półka, gatunki, dekady, sesje (music-ui.js)
let topUi = null; // fale utworów i podium (top-ui.js)
let searchUi = null; // wyszukiwarka (search.js)
const warming = new Set();
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    // W trakcie wyścigu tylko podmieniamy w nim zdjęcia; cała strona odświeży się po zatrzymaniu, bez przycięć.
    if (race && race.isPlaying()) { race.refreshImages(); renderAfterRace = true; return; }
    render();
  }, 800);
}
/** Inicjały od razu, zdjęcie wjeżdża płynnie, gdy się wczyta (już wczytane — bez mignięcia przy przerysowaniu). */
function imgAvatar(url, name, cls) {
  const ready = state.imagesReady.has(url) ? ' class="is-in"' : '';
  return `<span class="avatar avatar--img ${cls}" style="--h:${hueOf(name)}" aria-hidden="true"><img${ready} src="${esc(url)}" alt="" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()" />${esc(initials(name))}</span>`;
}
document.addEventListener('load', (e) => {
  const im = e.target;
  if (im && im.tagName === 'IMG' && im.parentNode && im.parentNode.classList && im.parentNode.classList.contains('avatar--img')) {
    state.imagesReady.add(im.getAttribute('src'));
    im.classList.add('is-in');
  }
}, true);
try {
  if (window.SpotiArt) art = SpotiArt.createLoader({ storage: window.localStorage, onChange: scheduleRender });
} catch { art = null; }

/** Zdjęcie wykonawcy, jeśli automat je zdobył — inaczej kolorowe inicjały. */
const artistUrl = (name) => state.images.get(String(name).toLowerCase()) || (art && !isDemo() ? art.artist(name) : null);
function artistAvatar(name, cls = '') {
  const img = artistUrl(name);
  if (!img) return avatar(name, cls);
  return imgAvatar(img, name, cls);
}
/** Okładka albumu (utworu / albumu), jeśli automat ją zdobył — inaczej kolorowe inicjały. */
const coverUrl = (artist, album, track) => (album && state.covers.get(`${String(artist).toLowerCase()}|${String(album).toLowerCase()}`)) || (art && !isDemo() ? art.cover(artist, album, track) : null);
/** track = tytuł utworu, gdy obrazek jest przy utworze: pomaga znaleźć okładkę, której nie ma pod nazwą albumu. */
function coverAvatar(title, artist, album, cls = '', track = '') {
  const img = coverUrl(artist, album, track);
  if (!img) return avatar(title, cls);
  return imgAvatar(img, title, cls);
}
/** Link do Spotify: po URI utworu, jeśli go znamy z eksportu — w innym razie wyszukiwarka Spotify. */
function spotifySearchUrl(q) {
  return `https://open.spotify.com/search/${encodeURIComponent(q)}`;
}
function spotifyTrackUrl(uri) {
  const m = typeof uri === 'string' && uri.match(/^spotify:track:([A-Za-z0-9]+)$/);
  return m ? `https://open.spotify.com/track/${m[1]}` : null;
}
function spotifyUrlFor(kind, { name = '', artist = '', album = '', uri } = {}) {
  if (kind === 'track') return spotifyTrackUrl(uri) || spotifySearchUrl(`${name} ${artist}`);
  if (kind === 'album') return spotifySearchUrl(`${album || name} ${artist}`);
  return spotifySearchUrl(name); // wykonawca
}
/**
 * Przycisk „Posłuchaj”. Domyślnie (i zawsze dla albumu/wykonawcy) otwiera utwór w appce Spotify
 * (telefon) albo na open.spotify.com. Dla utworu, gdy jesteś połączony w panelu „Odtwarzanie Spotify”,
 * klik od razu odtwarza go na Twoim aktywnym urządzeniu (patrz wirePlayer/playTrackNow) — bez
 * aktywnego urządzenia i tak ląduje na zwykłym linku.
 */
function listenLink(kind, data, { text = false, cls = '' } = {}) {
  const label = data.name || data.artist || '';
  const playAttrs = kind === 'track' ? ` data-listen-track="${esc(data.name || '')}" data-listen-artist="${esc(data.artist || '')}" data-listen-uri="${esc(data.uri || '')}"` : '';
  const playing = kind === 'track' && previewPlayingKey === uriCacheKey(data.name || '', data.artist || '');
  return `<a class="listen-btn${text ? ' listen-btn--text' : ''} ${cls}" data-kind="${kind}"${playAttrs} href="${esc(spotifyUrlFor(kind, data))}" target="_blank" rel="noopener noreferrer" title="Posłuchaj na Spotify" aria-label="Posłuchaj na Spotify: ${esc(label)}" onclick="event.stopPropagation()">
      <svg class="ico" aria-hidden="true"><use href="#${playing ? 'i-pause' : 'i-play'}"/></svg>${text ? '<span>Posłuchaj</span>' : ''}</a>`;
}
/** Zdjęcia zapisane przez sw.js są „gotowe” jeszcze przed pierwszym rysowaniem (bez wjeżdżania od nowa). */
async function markCachedImages() {
  try {
    if (!('caches' in window)) return;
    for (const k of await (await caches.open('ss-img-v1')).keys()) state.imagesReady.add(k.url);
  } catch { /* brak pamięci podręcznej */ }
}
/** W wolnej chwili: zdjęcia 30 wykonawców i 30 okładek (28 dni i całość) do pamięci na zapas. */
function warmImages(rows) {
  if (isDemo() || (navigator.connection && navigator.connection.saveData) || !rows.length) return;
  const last = rows[rows.length - 1].t;
  const urls = [];
  for (const slice of [sliceOf(rows, last - 28 * 86_400_000, last + 1), rows]) {
    for (const a of A.top(slice, 'artist', { limit: 30 })) urls.push(artistUrl(a.name));
    for (const t of A.top(slice, 'track', { limit: 30 })) urls.push(coverUrl(t.artist, t.album, t.name));
  }
  preloadImages(urls.filter((u) => u && !state.imagesReady.has(u)), 120, 20_000);
}
/** Wczytuje zdjęcia w tle; strona przerysowuje się raz, gdy są gotowe (nie co zdjęcie). */
function preloadImages(urls, limit = 200, timeoutMs = 6000) {
  const jobs = [...new Set(urls)].slice(0, limit).map((url) => new Promise((resolve) => {
    const im = new Image();
    im.referrerPolicy = 'no-referrer';
    im.onload = () => { state.imagesReady.add(url); resolve(); };
    im.onerror = () => resolve();
    im.src = url;
  }));
  return Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, timeoutMs))]);
}
