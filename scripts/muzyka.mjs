/*
 * Lata wydania i gatunki do sekcji „Gatunki” i „Z jakich lat jest Twoja muzyka”.
 *
 * Plik muzyka.json na gałęzi „dane”:
 *   albumy    — „wykonawca|album” małymi literami → { y: rok wydania, g: [gatunki], at } (z publicznego API Deezera)
 *   wykonawcy — nazwa małymi literami → { g: [gatunki], at } (ze Spotify, o ile je podaje)
 *   spotify   — kiedy Spotify ostatnio nie zwrócił żadnych gatunków (wtedy długo nie pytamy)
 * Do Deezera trafiają tylko nazwy wykonawców i albumów, nigdy odsłuchy ani godziny.
 */
import { createRequire } from 'node:module';

const { decodeRows } = createRequire(import.meta.url)('../cloud.js');

const DAY_MS = 86_400_000;
const RETRY_DAYS = 30; // nieznaleziony album albo wykonawca bez gatunku
const NO_GENRES_DAYS = 14;
const PROBE = 10; // tylu wykonawców bez gatunków z rzędu = Spotify ich nie podaje

export const norm = (s) => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Tytuł bez dopisków o wydaniu: „Discovery (Deluxe Edition)” = „Discovery”. */
export const plain = (s) => norm(String(s || '').replace(/\s*[([][^)\]]*(?:deluxe|remaster|edition|edycja|version|bonus|expanded|anniversary)[^)\]]*[)\]]/gi, '')
  .replace(/\s+-\s+.*(?:deluxe|remaster|edition|version).*$/i, ''));

/** Najlepszy album z wyników Deezera: ten sam wykonawca i tytuł (dokładny, a potem bez dopisków). */
export function pickDeezerAlbum(list, artist, album) {
  const own = (list || []).filter((a) => a && a.id && norm(a.artist && a.artist.name) === norm(artist));
  return own.find((a) => norm(a.title) === norm(album)) || own.find((a) => plain(a.title) === plain(album)) || null;
}

/** Wykonawcy i albumy ze wszystkich kont (eksport i automat), od najdłużej słuchanych. */
export function rankMusic(rowSets) {
  const artists = new Map(), albums = new Map();
  for (const rows of rowSets) {
    for (const { artist, album, ms } of rows) {
      if (!artist) continue;
      const a = artist.toLowerCase();
      const x = artists.get(a);
      if (x) x.ms += ms; else artists.set(a, { key: a, artist, ms });
      if (!album) continue;
      const k = `${a}|${album.toLowerCase()}`;
      const y = albums.get(k);
      if (y) y.ms += ms; else albums.set(k, { key: k, artist, album, ms });
    }
  }
  const byMs = (m) => [...m.values()].sort((p, q) => q.ms - p.ms);
  return { artists: byMs(artists), albums: byMs(albums) };
}

/** Odsłuchy konta: eksport w zwartej postaci + wiersze z automatu. read(ścieżka) → JSON albo null. */
export async function accountRows(read) {
  const exp = await read('eksport.json'), status = await read('status.json');
  const parts = [];
  for (const f of (exp && exp.files) || []) parts.push(await read(f));
  const rows = decodeRows(parts.filter(Boolean));
  for (const f of (status && status.files) || []) {
    for (const r of (await read(f)) || []) rows.push({ t: Date.parse(r.ts) || 0, artist: r.master_metadata_album_artist_name || '', track: r.master_metadata_track_name || '', album: r.master_metadata_album_album_name || '', ms: r.ms_played || 0 });
  }
  return rows.sort((a, b) => a.t - b.t);
}

/** Uzupełnia info (treść muzyka.json) w miejscu. Zwraca liczby do logu. */
export async function updateMusicInfo(info, { artists, albums }, accessToken, { now = Date.now(), maxAlbums = 250, maxArtists = 40, topAlbums = 1500, topArtists = 600, spacingMs = 120, budgetMs = 100_000 } = {}) {
  info.albumy ||= {}; info.wykonawcy ||= {};
  const at = new Date(now).toISOString().slice(0, 10);
  const old = (e, days) => !e || Date.parse(e.at || 0) < now - days * DAY_MS;
  const started = Date.now();
  const inTime = () => Date.now() - started < budgetMs;
  const out = { albums: 0, years: 0, artists: 0, genres: 0 };

  const deezer = async (path) => {
    await new Promise((r) => setTimeout(r, spacingMs)); // limit Deezera: 50 zapytań na 5 s
    const res = await fetch(`https://api.deezer.com/${path}`, { headers: { 'Accept-Language': 'en' } });
    if (!res.ok) throw new Error(`Deezer: ${res.status}`);
    const body = await res.json();
    if (body.error && body.error.code !== 800) throw new Error(`Deezer: ${body.error.message || body.error.code}`); // 800 = brak danych
    return body;
  };
  try {
    for (const { key, artist, album } of albums.slice(0, topAlbums).filter((a) => { const e = info.albumy[a.key]; return !e || (!e.y && old(e, RETRY_DAYS)); }).slice(0, maxAlbums)) {
      if (!inTime()) break;
      const clean = (s) => s.replace(/"/g, '');
      let hit = pickDeezerAlbum((await deezer(`search/album?limit=10&q=${encodeURIComponent(`artist:"${clean(artist)}" album:"${clean(album)}"`)}`)).data, artist, album);
      if (!hit) hit = pickDeezerAlbum((await deezer(`search/album?limit=10&q=${encodeURIComponent(`${artist} ${album}`)}`)).data, artist, album);
      const full = hit ? await deezer(`album/${hit.id}`) : {};
      const y = Number(String(full.release_date || '').slice(0, 4));
      const g = ((full.genres && full.genres.data) || []).map((x) => x.name).filter(Boolean);
      info.albumy[key] = { ...(y > 1900 ? { y } : {}), ...(g.length ? { g } : {}), at };
      out.albums++;
      if (y > 1900) out.years++;
    }
  } catch (err) { out.error = err.message; }

  if (accessToken && (!info.spotify || Date.parse(info.spotify) < now - NO_GENRES_DAYS * DAY_MS)) {
    let empty = 0;
    for (const { key, artist } of artists.slice(0, topArtists).filter((a) => { const e = info.wykonawcy[a.key]; return !e || (!e.g && old(e, RETRY_DAYS)); }).slice(0, maxArtists)) {
      const res = await fetch(`https://api.spotify.com/v1/search?type=artist&limit=5&q=${encodeURIComponent(artist)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!res.ok) { if (res.status !== 429) out.error = `Spotify: ${res.status}`; break; }
      const hit = ((await res.json())?.artists?.items || []).find((a) => a && String(a.name).toLowerCase() === key);
      const g = (hit && hit.genres) || [];
      out.artists++;
      if (g.length) out.genres++; else if (hit) empty++;
      info.wykonawcy[key] = { ...(g.length ? { g } : {}), at };
      if (!out.genres && empty >= PROBE && !Object.values(info.wykonawcy).some((e) => e.g)) { info.spotify = at; info.wykonawcy = {}; break; }
    }
  }
  return out;
}
