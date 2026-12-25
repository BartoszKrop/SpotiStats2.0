/*
 * Okładki dla całej historii (eksport i automat), od tego, co widać najwyżej na listach w każdym okresie.
 * Szuka kolejno: albumu w Spotify, utworu z tego albumu w Spotify, a potem tego samego w Deezerze.
 * Zapisuje do okladki.json: „wykonawca|album” małymi literami → { img, at, v }.
 */
import { createRequire } from 'node:module';
import { norm, pickDeezerAlbum, plain } from './muzyka.mjs';

const A = createRequire(import.meta.url)('../analytics.js');

const DAY_MS = 86_400_000;
const RETRY_DAYS = 30;
/** Wersja szukania: „brak okładki” zapisany starszą, mniej dokładną wersją sprawdzamy od razu jeszcze raz. */
export const VERSION = 2;

/** Tytuł utworu bez „feat.”, „Remastered” itp. */
const song = (s) => norm(String(s || '').replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, '')) || norm(s);
const real = (url) => (url && !/\/cover\/\/[^/]*$/.test(url) ? url : null);

/** Albumy i wykonawcy w kolejności potrzeby: najpierw czołówki wszystkich okresów, potem reszta od najdłużej słuchanych. */
export function wanted(rowSets) {
  const albums = new Map(), artists = new Set();
  const add = (artist, album, track) => {
    if (!artist || !album) return;
    const key = `${artist.toLowerCase()}|${album.toLowerCase()}`;
    const e = albums.get(key);
    if (!e) albums.set(key, { key, artist, album, track }); else if (!e.track) e.track = track;
  };
  const later = [];
  for (const rows of rowSets) {
    if (!rows.length) continue;
    const last = rows[rows.length - 1].t;
    const windows = [7, 28, 183].map((d) => rows.filter((r) => r.t > last - d * DAY_MS));
    const years = new Map();
    for (const r of rows) { const y = new Date(r.t).getFullYear(); if (!years.has(y)) years.set(y, []); years.get(y).push(r); }
    windows.push(rows, ...[...years.values()].reverse());
    for (const limit of [10, 40]) {
      for (const w of windows) {
        for (const x of A.top(w, 'track', { limit })) add(x.artist, x.album, x.name);
        for (const x of A.top(w, 'album', { limit })) add(x.artist, x.name);
        for (const x of A.top(w, 'artist', { limit })) artists.add(x.name);
      }
    }
    later.push(rows);
  }
  for (const rows of later) {
    for (const x of A.top(rows, 'track', { limit: 0 })) add(x.artist, x.album, x.name); // utwór pomaga znaleźć album
    for (const x of A.top(rows, 'artist', { limit: 0 })) artists.add(x.name);
  }
  return { albums: [...albums.values()], artists: [...artists] };
}

const byArtist = (x, artist) => x && (x.artists || [x.artist]).some((a) => a && norm(a.name) === norm(artist));
const smallest = (images) => {
  const list = (images || []).filter((i) => i && i.url);
  const ok = list.filter((i) => !i.width || i.width >= 250);
  return (ok[ok.length - 1] || list[0] || {}).url || null;
};
export function pickSpotifyAlbum(items, artist, album) {
  const own = (items || []).filter((a) => byArtist(a, artist) && smallest(a.images));
  const hit = own.find((a) => norm(a.name) === norm(album)) || own.find((a) => plain(a.name) === plain(album));
  return hit ? smallest(hit.images) : null;
}
export function pickSpotifyTrack(items, artist, track, album) {
  const own = (items || []).filter((t) => byArtist(t, artist) && song(t.name) === song(track) && smallest(t.album && t.album.images));
  const hit = own.find((t) => plain(t.album.name) === plain(album)) || own[0];
  return hit ? smallest(hit.album.images) : null;
}
export function pickDeezerTrack(list, artist, track, album) {
  const own = (list || []).filter((t) => byArtist(t, artist) && song(t.title) === song(track) && real(t.album && t.album.cover_big));
  const hit = own.find((t) => plain(t.album.title) === plain(album)) || own[0];
  return hit ? hit.album.cover_big : null;
}

/** Uzupełnia covers w miejscu, po kawałku w każdym przebiegu. Zwraca liczby do logu. */
export async function updateCovers(covers, albums, accessToken, { now = Date.now(), max = 250, spacingMs = 130, budgetMs = 80_000 } = {}) {
  const at = new Date(now).toISOString();
  const todo = albums.filter(({ key }) => { const e = covers[key]; return !e || (!e.img && (e.v !== VERSION || Date.parse(e.at || 0) < now - RETRY_DAYS * DAY_MS)); });
  const out = { checked: 0, found: 0, left: todo.length };
  const started = Date.now();
  const q = (s) => encodeURIComponent(s);
  const clean = (s) => s.replace(/"/g, '');
  let spotifyOk = Boolean(accessToken);
  const spotify = async (type, query) => {
    if (!spotifyOk) return [];
    await new Promise((r) => setTimeout(r, spacingMs));
    const res = await fetch(`https://api.spotify.com/v1/search?type=${type}&limit=10&q=${q(query)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) { spotifyOk = false; out.note = `Spotify: ${res.status}`; return []; } // limit zapytań: w tym przebiegu zostaje Deezer
    return (await res.json())?.[`${type}s`]?.items || [];
  };
  const deezer = async (type, query) => {
    await new Promise((r) => setTimeout(r, spacingMs));
    const res = await fetch(`https://api.deezer.com/search/${type}?limit=10&q=${q(query)}`);
    if (!res.ok) throw new Error(`Deezer: ${res.status}`);
    const body = await res.json();
    if (body.error && body.error.code !== 800) throw new Error(`Deezer: ${body.error.message || body.error.code}`);
    return body.data || [];
  };
  try {
    for (const { key, artist, album, track } of todo.slice(0, max)) {
      if (Date.now() - started > budgetMs) break;
      const a = clean(artist), b = clean(album), t = track && clean(track);
      let img = pickSpotifyAlbum(await spotify('album', `album:${b} artist:${a}`), artist, album);
      if (!img && t) img = pickSpotifyTrack(await spotify('track', `track:${t} artist:${a}`), artist, track, album);
      if (!img) { const hit = pickDeezerAlbum(await deezer('album', `artist:"${a}" album:"${b}"`), artist, album); img = hit ? real(hit.cover_big) : null; }
      if (!img && t) img = pickDeezerTrack(await deezer('track', `artist:"${a}" track:"${t}"`), artist, track, album);
      covers[key] = { img: img || null, at, v: VERSION };
      out.checked++;
      if (img) out.found++;
    }
  } catch (err) { out.note = err.message; }
  out.left -= out.checked;
  return out;
}
