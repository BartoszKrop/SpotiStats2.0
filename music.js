/*
 * SpotiStats — gatunki, dekady i sesje słuchania. Czyste funkcje, bez DOM.
 * info = muzyka.json z automatu: albumy („wykonawca|album” → { y, g }) i wykonawcy (nazwa → { g }).
 * Przeglądarka: window.SpotiMusic, Node: module.exports.
 */
(function (root) {
  'use strict';

  const A = root.SpotiAnalytics || (typeof require === 'function' ? require('./analytics.js') : null);
  const isPlay = (r) => r.ms >= A.MIN_STREAM_MS;
  const low = (s) => String(s || '').toLowerCase();
  const albumKey = (r) => `${low(r.artist)}|${low(r.album)}`;

  /** Nazwy gatunków z Deezera po polsku; ze Spotify („polish hip hop”) zostają, tylko z wielkiej litery. */
  const NAMES = {
    'rap/hip hop': 'Hip-hop', 'dance': 'Dance', 'electro': 'Elektronika', 'alternative': 'Alternatywa', 'r&b': 'R&B', 'soul & funk': 'Soul i funk',
    'films/games': 'Filmy i gry', 'classical': 'Klasyczna', 'metal': 'Metal', 'latin music': 'Latino', 'african music': 'Afrykańska', 'asian music': 'Azjatycka',
    'brazilian music': 'Brazylijska', 'indian music': 'Indyjska', 'kids': 'Dla dzieci', 'christian': 'Chrześcijańska', 'singer & songwriter': 'Autorska', 'techno/house': 'Techno i house',
    'film scores': 'Muzyka filmowa', 'game scores': 'Muzyka z gier', 'tv soundtracks': 'Muzyka z seriali', 'schlager & pop': 'Szlagiery',
    'polish hip hop': 'Polski hip-hop', 'polish trap': 'Polski trap', 'polish pop': 'Polski pop', 'polish rock': 'Polski rock', 'polish alternative': 'Polska alternatywa', 'polish indie': 'Polskie indie', 'hip hop': 'Hip-hop'
  };
  const genreName = (g) => NAMES[low(g)] || String(g).charAt(0).toUpperCase() + String(g).slice(1);

  /** Gatunek każdego wykonawcy z albumów: ten, w którym słuchasz go najdłużej (dla utworów bez gatunku albumu). */
  function artistGenres(rows, info) {
    const by = new Map();
    for (const r of rows) {
      const a = info.albumy[albumKey(r)];
      if (!a || !a.g) continue;
      const k = low(r.artist);
      let m = by.get(k);
      if (!m) by.set(k, (m = new Map()));
      m.set(a.g[0], (m.get(a.g[0]) || 0) + r.ms);
    }
    return new Map([...by].map(([k, m]) => [k, [...m].sort((x, y) => y[1] - x[1])[0][0]]));
  }

  /**
   * Udział gatunków w minutach. Jedno źródło na raz, żeby nie mieszać nazw: Spotify (gatunki wykonawcy), gdy zna
   * co najmniej połowę minut, w innym razie Deezer (gatunek albumu, a bez niego najczęstszy gatunek wykonawcy).
   * known = jaka część minut ma gatunek.
   */
  function genres(rows, info, allRows = rows) {
    const art = info.wykonawcy || {};
    let total = 0, spot = 0;
    for (const r of rows) { total += r.ms; const e = art[low(r.artist)]; if (e && e.g) spot += r.ms; }
    if (!total) return { known: 0, list: [] };
    const fromSpotify = spot >= total / 2;
    const fallback = fromSpotify ? null : artistGenres(allRows, info);
    const map = new Map();
    let known = 0;
    for (const r of rows) {
      const e = fromSpotify ? art[low(r.artist)] : info.albumy[albumKey(r)];
      const raw = e && e.g ? e.g[0] : fallback && fallback.get(low(r.artist));
      if (!raw) continue;
      known += r.ms;
      const name = genreName(raw);
      let g = map.get(name);
      if (!g) map.set(name, (g = { name, ms: 0, plays: 0, artists: new Map() }));
      g.ms += r.ms;
      const play = isPlay(r) ? 1 : 0;
      g.plays += play;
      const a = g.artists.get(r.artist);
      if (a) { a.ms += r.ms; a.plays += play; } else g.artists.set(r.artist, { name: r.artist, ms: r.ms, plays: play });
    }
    const list = [...map.values()].sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name));
    for (const g of list) { g.share = g.ms / known; g.artists = [...g.artists.values()].sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name)); }
    return { known: known / total, list };
  }

  /**
   * Z jakich lat jest muzyka: minuty według dekady wydania albumu, z najdłużej słuchanymi albumami.
   * Puste dekady pośrodku zostają (przerwa na wykresie coś mówi). median = połowa minut jest z tego roku lub nowsza.
   */
  function decades(rows, info) {
    let total = 0, known = 0;
    const per = new Map(), years = new Map();
    for (const r of rows) {
      total += r.ms;
      const e = info.albumy[albumKey(r)];
      if (!e || !e.y) continue;
      known += r.ms;
      years.set(e.y, (years.get(e.y) || 0) + r.ms);
      const d = Math.floor(e.y / 10) * 10;
      let g = per.get(d);
      if (!g) per.set(d, (g = { decade: d, ms: 0, rows: [] }));
      g.ms += r.ms;
      g.rows.push(r);
    }
    if (!known) return { known: 0, list: [], median: null, oldest: null };
    let half = 0, median = null;
    for (const [y, ms] of [...years].sort((a, b) => b[0] - a[0])) { half += ms; if (half >= known / 2) { median = y; break; } }
    const first = Math.min(...per.keys()), last = Math.max(...per.keys());
    const list = [];
    for (let d = first; d <= last; d += 10) {
      const g = per.get(d) || { decade: d, ms: 0, rows: [] };
      const albums = A.top(g.rows, 'album', { limit: 5 }).map((a) => ({ ...a, year: info.albumy[albumKey({ artist: a.artist, album: a.album })].y }));
      list.push({ decade: d, ms: g.ms, share: g.ms / known, albums });
    }
    return { known: known / total, list, median, oldest: Math.min(...years.keys()) };
  }

  /**
   * Sesje: ciąg odsłuchów z przerwami do `gapMin` minut (czas wiersza to koniec odsłuchu). Zaczyna i kończy ją
   * odtworzenie od 30 s, żeby przypadkowe kliknięcie nie liczyło się za sesję. Liczą się te z co najmniej 2 odtworzeniami.
   * starts = utwory włączane na początek co najmniej dwa razy.
   */
  function sessions(rows, { gapMin = 20, minPlays = 2 } = {}) {
    const all = [];
    let s = null;
    const close = () => { if (s && s.plays >= minPlays) all.push(s); s = null; };
    for (const r of rows) {
      const start = r.t - r.ms;
      if (s && start - s.last > gapMin * 60_000) close();
      const play = isPlay(r);
      if (!s) { if (!play) continue; s = { from: start, to: r.t, last: r.t, ms: 0, plays: 0, first: r, artists: new Map() }; }
      s.last = r.t;
      s.ms += r.ms;
      s.artists.set(r.artist, (s.artists.get(r.artist) || 0) + r.ms);
      if (play) { s.plays++; s.to = r.t; }
    }
    close();
    if (!all.length) return { count: 0, medianMs: 0, longest: [], starts: [] };
    const starts = new Map();
    for (const x of all) {
      x.artist = [...x.artists].sort((a, b) => b[1] - a[1])[0][0];
      const r = x.first, k = A.trackKey(r);
      const e = starts.get(k);
      if (e) e.times++; else starts.set(k, { key: k, name: r.track, artist: r.artist, album: r.album, uri: r.uri, times: 1 });
    }
    const len = all.map((x) => x.ms).sort((a, b) => a - b);
    return {
      count: all.length,
      medianMs: len[len.length >> 1],
      longest: all.slice().sort((a, b) => b.ms - a.ms).slice(0, 10).map(({ from, to, ms, plays, artist, first }) => ({ from, to, ms, plays, artist, first })),
      starts: [...starts.values()].filter((e) => e.times >= 2).sort((a, b) => b.times - a.times || a.name.localeCompare(b.name)).slice(0, 10)
    };
  }

  /**
   * Wykonawcy do wspólnego pola: both = obie osoby słuchają ich podobnie dużo (udział w minutach różni się najwyżej
   * dwukrotnie), a / b = wyraźnie bliżsi jednej osobie. Najwyżej 3 wspólnych i po 2 z boku.
   */
  function venn(aRows, bRows) {
    const share = (rows) => { const l = A.top(rows, 'artist', { limit: 0 }), t = l.reduce((s, x) => s + x.ms, 0) || 1; return new Map(l.map((x) => [x.name, x.ms / t])); };
    const a = share(aRows), b = share(bRows);
    const both = [], onlyA = [], onlyB = [];
    for (const name of new Set([...a.keys(), ...b.keys()])) {
      const x = a.get(name) || 0, y = b.get(name) || 0;
      if (Math.min(x, y) * 2 >= Math.max(x, y)) both.push({ name, w: Math.min(x, y) });
      else if (x > y) onlyA.push({ name, w: x - y }); else onlyB.push({ name, w: y - x });
    }
    const cut = (l, n) => l.sort((p, q) => q.w - p.w || p.name.localeCompare(q.name)).slice(0, n);
    return { a: cut(onlyA, 2), both: cut(both, 3), b: cut(onlyB, 2) };
  }

  /**
   * Ostatnie sesje od najnowszej (przerwa gapMin). Pojedyncze odsłuchy obok siebie łączy w jedną grupę (single).
   * Zwraca { groups: [{ from, to, plays: [wiersze od najnowszego], single, artist }], more }.
   */
  function recentSessions(rows, { gapMin = 20, limit = 5 } = {}) {
    const groups = [];
    let s = [], start = 0;
    const close = () => {
      if (!s.length) return;
      const single = s.length === 1, last = groups[groups.length - 1];
      if (single && last && last.single) { last.plays.push(s[0]); last.from = start; }
      else groups.push({ from: start, to: s[0].t, plays: s, single });
      s = [];
    };
    let i = rows.length - 1;
    for (; i >= 0; i--) {
      const r = rows[i];
      if (!isPlay(r)) continue;
      if (s.length && start - r.t > gapMin * 60_000) {
        close();
        if (groups.length > limit) break;
      }
      s.push(r);
      start = r.t - r.ms;
    }
    close();
    const more = groups.length > limit || i >= 0;
    const out = groups.slice(0, limit);
    for (const g of out) {
      const by = new Map();
      for (const r of g.plays) by.set(r.artist, (by.get(r.artist) || 0) + r.ms);
      g.artist = [...by].sort((a, b) => b[1] - a[1])[0][0];
    }
    return { groups: out, more };
  }

  const API = { recentSessions, venn, genreName, genres, decades, sessions, albumKey };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.SpotiMusic = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
