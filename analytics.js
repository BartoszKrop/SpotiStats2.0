/*
 * SpotiStats — analityka (czyste funkcje, bez DOM).
 *
 * Zwykły skrypt (nie moduł ES), żeby strona działała też po dwukliku
 * w index.html (file://). W przeglądarce wystawia `window.SpotiAnalytics`,
 * w Node eksportuje to samo przez `module.exports` (testy).
 *
 * Wiersz po normalizacji: { t: epoch ms, artist, track, album, uri, ms }
 */
(function (root) {
  'use strict';

  const DAY_MS = 86_400_000;
  /** Odsłuch krótszy niż 30 s nie liczy się jako „odtworzenie” (jak w stats.fm), ale minuty tak. */
  const MIN_STREAM_MS = 30_000;

  // ─── IMPORT

  /** Czy plik z paczki Spotify zawiera historię słuchania (a nie np. Userdata.json). */
  function classifyFile(name) {
    const base = String(name).split('/').pop().toLowerCase();
    if (!base.endsWith('.json')) return 'skip';
    if (base.includes('podcast')) return 'skip';
    if (/^streaming_history_(audio|video)/.test(base) || /^endsong/.test(base)) return 'extended';
    if (/^streaminghistory/.test(base)) return 'short';
    return 'skip';
  }

  function isPodcastRow(row) {
    return Boolean(
      row.episode_name || row.episode_show_name || row.spotify_episode_uri ||
      row.audiobook_title || row.audiobook_uri || row.audiobook_chapter_title ||
      row.podcastName || row.episodeName
    );
  }

  /**
   * Normalizuje surowe wiersze z jednego lub wielu plików.
   * Zwraca posortowane wiersze + raport (ile podcastów, duplikatów itd.).
   */
  /** Rodzaj urządzenia z pola „platform” eksportu: phone | pc | web | tv | speaker | other. */
  function platformKind(p) {
    const s = String(p || '').toLowerCase();
    if (!s) return null;
    if (/web_player|web player|webplayer/.test(s)) return 'web';
    if (/\btv\b|tizen|webos|playstation|xbox|chromecast|fire ?tv/.test(s)) return 'tv';
    if (/partner|sonos|echo|alexa|cast|speaker|google_home|homepod|bose|denon|yamaha/.test(s)) return 'speaker';
    if (/\b(ios|iphone|ipad|android)\b/.test(s)) return 'phone';
    if (/windows|os x|osx|macos|mac|linux/.test(s)) return 'pc';
    return 'other';
  }

  /**
   * Dodatkowe pola z eksportu (gdy są): skip (1/0), shuf (1/0), plat (rodzaj urządzenia),
   * cc (kraj połączenia), rend (powód zakończenia). Brak pola = nie wiadomo (np. odsłuch z automatu).
   */
  function extrasOf(row) {
    const out = {};
    const re = typeof row.reason_end === 'string' && row.reason_end ? row.reason_end : null;
    if (typeof row.skipped === 'boolean' || re) out.skip = row.skipped === true || re === 'fwdbtn' ? 1 : 0;
    if (typeof row.shuffle === 'boolean') out.shuf = row.shuffle ? 1 : 0;
    const plat = platformKind(row.platform);
    if (plat) out.plat = plat;
    if (typeof row.conn_country === 'string' && /^[A-Za-z]{2}$/.test(row.conn_country)) out.cc = row.conn_country.toUpperCase();
    if (re) out.rend = re;
    return out;
  }
  const EXTRA_KEYS = ['skip', 'shuf', 'plat', 'cc', 'rend'];

  function normalizeRows(rawRows) {
    const rows = [];
    const seen = new Set();
    const report = { total: rawRows.length, kept: 0, podcasts: 0, invalid: 0, duplicates: 0 };

    for (const row of rawRows) {
      if (!row || typeof row !== 'object') { report.invalid++; continue; }
      if (isPodcastRow(row)) { report.podcasts++; continue; }

      const ts = row.ts || row.endTime || row.end_time;
      const artist = row.master_metadata_album_artist_name ?? row.artistName ?? row.artist;
      const track = row.master_metadata_track_name ?? row.trackName ?? row.track;
      const album = row.master_metadata_album_album_name ?? row.albumName ?? row.album ?? '';
      const ms = Number(row.ms_played ?? row.msPlayed ?? 0);

      // Brak wykonawcy/utworu = podcast, audiobook albo wpis techniczny — pomijamy.
      if (!artist || !track) { report.podcasts++; continue; }
      if (!ts || !Number.isFinite(ms) || ms <= 0) { report.invalid++; continue; }

      // Krótki format ma "2024-01-31 18:05" (UTC wg dokumentacji Spotify).
      const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(ts) ? ts.replace(' ', 'T') + 'Z' : ts;
      const t = Date.parse(iso);
      if (Number.isNaN(t)) { report.invalid++; continue; }

      const uri = row.spotify_track_uri || '';
      const key = `${t}|${uri || artist + '|' + track}|${ms}`;
      if (seen.has(key)) { report.duplicates++; continue; }
      seen.add(key);

      rows.push({ t, artist, track, album, uri, ms, ...extrasOf(row) });
    }

    rows.sort((a, b) => a.t - b.t);
    report.kept = rows.length;
    return { rows, report };
  }

  /**
   * Łączy pliki z paczki. `files` = [{ name, data }], gdzie data to już sparsowany JSON.
   * Jeśli jest rozszerzona historia (Extended Streaming History), krótka
   * (StreamingHistory_music_*.json z „Account data”) jest pomijana — to podzbiór
   * tych samych odsłuchów z minutową dokładnością, więc by się zdublował.
   */
  function combineFiles(files) {
    const extended = [];
    const short = [];
    const skippedFiles = [];
    for (const f of files) {
      const kind = classifyFile(f.name);
      if (kind === 'skip' || !Array.isArray(f.data)) { skippedFiles.push(f.name); continue; }
      (kind === 'extended' ? extended : short).push(f);
    }
    const used = extended.length ? extended : short;
    if (extended.length) for (const f of short) skippedFiles.push(f.name);
    const raw = [];
    for (const f of used) for (const r of f.data) raw.push(r);
    const result = normalizeRows(raw);
    result.report.usedFiles = used.map((f) => f.name);
    result.report.skippedFiles = skippedFiles;
    result.report.format = extended.length ? 'extended' : short.length ? 'short' : 'none';
    return result;
  }

  // ─── ZAKRESY

  function startOfDay(ms) {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  /**
   * Zakres dat. `anchor` = moment, od którego liczymy wstecz (domyślnie ostatni
   * odsłuch w danych — eksport Spotify bywa sprzed kilku tygodni, a liczenie
   * od „dziś” dawałoby puste 7 dni).
   * id: '7d' | '28d' | '6m' | 'year' (z parametrem year) | 'all'
   * Zwraca { from, to } (to = wyłącznie, epoch ms).
   */
  function rangeBounds(id, anchor, opts = {}) {
    // Granice dni z kalendarza, nie co 24 h: przy zmianie czasu doba ma 23 albo 25 godzin.
    const a = new Date(anchor);
    const dayAt = (n) => new Date(a.getFullYear(), a.getMonth(), a.getDate() + n).getTime();
    const end = dayAt(1); // koniec dnia kotwicy
    switch (id) {
      // 7 dni = kroczące 7×24 h kończące się na ostatnim odsłuchu (jak w stats.fm), nie dni kalendarzowe.
      case '7d': return { from: anchor + 1 - 7 * DAY_MS, to: anchor + 1 };
      case '28d': return { from: dayAt(-27), to: end };
      case '6m': {
        const d = new Date(end);
        return { from: new Date(d.getFullYear(), d.getMonth() - 6, d.getDate()).getTime(), to: end };
      }
      case 'year': {
        const y = opts.year ?? new Date(anchor).getFullYear();
        return { from: new Date(y, 0, 1).getTime(), to: new Date(y + 1, 0, 1).getTime() };
      }
      case 'custom': {
        // opts.from / opts.to to ms początku dnia „od” i początku dnia po „do” (zakres [from, to)).
        if (Number.isFinite(opts.from) && Number.isFinite(opts.to) && opts.to > opts.from) return { from: opts.from, to: opts.to };
        return { from: dayAt(-27), to: end };
      }
      default:
        return { from: opts.first ?? 0, to: end };
    }
  }

  /** Wiersze muszą być posortowane po t. Wyszukiwanie binarne. */
  function lowerIndex(rows, t) {
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid].t < t) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  function sliceRange(rows, from, to) {
    return rows.slice(lowerIndex(rows, from), lowerIndex(rows, to));
  }

  function yearsIn(rows) {
    if (!rows.length) return [];
    const a = new Date(rows[0].t).getFullYear();
    const b = new Date(rows[rows.length - 1].t).getFullYear();
    const out = [];
    for (let y = b; y >= a; y--) out.push(y);
    return out;
  }

  // ─── TOPKI

  /** Ten sam utwór bywa pod kilkoma URI (singiel i album) — łączymy po nazwie i wykonawcy. */
  // Klucz liczy się raz na odsłuch i jest wspólnym napisem dla wszystkich odsłuchów utworu: przy stu tysiącach
  // wierszy to różnica kilku sekund na telefonie. Symbol nie trafia do zapisu (IndexedDB, JSON).
  const TRACK_KEY = Symbol('track'), ALBUM_KEY = Symbol('album');
  const shared = new Map();
  const share = (k) => { const s = shared.get(k); if (s !== undefined) return s; shared.set(k, k); return k; };

  // Dopisek w nawiasie albo po myślniku, który oznacza to samo nagranie: remaster, goście, edycja radiowa.
  // Koncertowe, akustyczne i remiksy to osobne utwory.
  const SAME_TAG = /^\s*(?:(?:\d{4}\s+)?(?:digital(?:ly)?\s+)?re-?master\w*|feat\.?|ft\.|with\s|prod\.?|bonus|deluxe|explicit|radio (?:edit|version|mix)|single (?:version|edit)|album version)/i;
  const OTHER_TAG = /live|acoustic|akust|koncert|remix|unplugged|instrumental|demo/i;
  const isSame = (tag) => SAME_TAG.test(tag) && !OTHER_TAG.test(tag);
  /** Tytuł bez wersji, gości i znaków: „Hit (feat. X) - Remastered 2011” = „hit”. */
  function baseTitle(s) {
    const cut = String(s || '')
      .replace(/\s*[([]([^)\]]*)[)\]]/g, (all, tag) => (isSame(tag) ? '' : all))
      .split(/\s+-\s+/).filter((part, i) => !i || !isSame(part)).join(' - ')
      .replace(/\s+(?:feat|ft)\.?\s[^-([]*/i, ' ');
    const norm = (x) => x.toLowerCase().replace(/ł/g, 'l').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return norm(cut) || norm(String(s || '')) || String(s || '').toLowerCase();
  }
  const titleKeys = new Map(); // zapis „tytuł + wykonawca” → wspólny klucz, żeby tytuł czyścić raz
  function trackKey(r) {
    if (r[TRACK_KEY]) return r[TRACK_KEY];
    const raw = `${r.track}\u0000${r.artist}`;
    let k = titleKeys.get(raw);
    if (!k) titleKeys.set(raw, (k = share(`${baseTitle(r.track)}\u0000${r.artist}`)));
    return (r[TRACK_KEY] = k);
  }

  const KEYERS = {
    artist: (r) => r.artist,
    track: trackKey,
    album: (r) => r[ALBUM_KEY] || (r[ALBUM_KEY] = share(`${r.album}\u0000${r.artist}`))
  };

  /** Dolicza wiersze [from, to) do mapy — osobno, żeby dało się liczyć po kawałku. */
  function addRows(map, rows, kind, from, to) {
    const keyOf = KEYERS[kind];
    for (let i = from; i < to; i++) {
      const r = rows[i], key = keyOf(r);
      let e = map.get(key);
      if (!e) {
        e = { key, name: kind === 'artist' ? r.artist : kind === 'track' ? r.track : r.album, artist: r.artist, album: r.album, uri: kind === 'track' ? r.uri : undefined, ms: 0, plays: 0 };
        map.set(key, e);
      }
      e.ms += r.ms;
      if (r.ms >= MIN_STREAM_MS) e.plays++;
      // Kilka zapisów jednego utworu: pokazujemy najkrótszy tytuł i liczymy wersje.
      if (kind === 'track' && r.track !== e.name) {
        (e.titles || (e.titles = new Set([e.name.toLowerCase()]))).add(r.track.toLowerCase());
        if (r.track.length < e.name.length) e.name = r.track;
      }
    }
    return map;
  }
  const aggregate = (rows, kind) => addRows(new Map(), rows, kind, 0, rows.length);
  /** Wykonuje obliczenie rozpisane na kroki do końca. */
  const drain = (steps) => { let s = steps.next(); while (!s.done) s = steps.next(); return s.value; };
  const CHUNK = 8000;

  /** Top N wykonawców/utworów/albumów. sortBy: 'ms' (czas) | 'plays' (odtworzenia). */
  // Pamięć podręczna: ta sama tablica wierszy + rodzaj + sortowanie = ten sam wynik (strona pyta wielokrotnie).
  const topCache = new WeakMap();
  const rowsCache = (rows) => { let m = topCache.get(rows); if (!m) topCache.set(rows, (m = new Map())); return m; };
  function ranked(map, sortBy) {
    const list = [...map.values()];
    const primary = sortBy === 'plays' ? 'plays' : 'ms';
    const secondary = primary === 'ms' ? 'plays' : 'ms';
    return list.sort((a, b) => b[primary] - a[primary] || b[secondary] - a[secondary] || a.name.localeCompare(b.name));
  }
  function top(rows, kind, { sortBy = 'ms', limit = 10 } = {}) {
    const perRows = rowsCache(rows);
    const ck = `${kind}|${sortBy}`;
    let list = perRows.get(ck);
    if (!list) perRows.set(ck, (list = ranked(aggregate(rows, kind), sortBy)));
    return limit ? list.slice(0, limit) : list.slice();
  }
  /** To samo co top() dla obu sortowań, ale krokami (rozgrzewka w wolnych chwilach). */
  function* topSteps(rows, kind) {
    const perRows = rowsCache(rows);
    if (perRows.has(`${kind}|ms`) && perRows.has(`${kind}|plays`)) return;
    const map = new Map();
    for (let i = 0; i < rows.length; i += CHUNK) { addRows(map, rows, kind, i, Math.min(rows.length, i + CHUNK)); yield; }
    for (const sortBy of ['ms', 'plays']) { if (!perRows.has(`${kind}|${sortBy}`)) perRows.set(`${kind}|${sortBy}`, ranked(map, sortBy)); yield; }
  }

  const countsCache = new WeakMap();
  function counts(rows) {
    let c = countsCache.get(rows);
    if (c) return c;
    let ms = 0, plays = 0;
    const artists = new Set(), tracks = new Set(), albums = new Set();
    for (const r of rows) {
      ms += r.ms;
      if (r.ms >= MIN_STREAM_MS) plays++;
      artists.add(r.artist);
      tracks.add(trackKey(r));
      if (r.album) albums.add(KEYERS.album(r));
    }
    c = { ms, plays, artists: artists.size, tracks: tracks.size, albums: albums.size };
    countsCache.set(rows, c);
    return c;
  }
  function summary(rows, from, to) {
    const c = counts(rows);
    const days = Math.max(1, Math.round((to - from) / DAY_MS));
    return { ...c, minutesPerDay: c.ms / 60_000 / days };
  }

  // ─── OSIE CZASU

  /** Początek kubełka: dzień, tydzień (od poniedziałku) albo miesiąc — w czasie lokalnym. */
  // Wiersze zwykle idą po kolei w czasie, więc zapamiętanie ostatniego kubełka oszczędza tysiące obiektów Date.
  let lastBucket = { unit: null, lo: 0, hi: -1 };
  function bucketStart(ms, unit) {
    const c = lastBucket;
    if (c.unit === unit && ms >= c.lo && ms < c.hi) return c.lo;
    const lo = bucketStartRaw(ms, unit);
    lastBucket = { unit, lo, hi: nextBucket(lo, unit) };
    return lo;
  }
  function bucketStartRaw(ms, unit) {
    const d = new Date(ms);
    if (unit === 'month') return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    if (unit === 'week') {
      const dow = (d.getDay() + 6) % 7; // pon = 0
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow).getTime();
    }
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  function nextBucket(ms, unit) {
    const d = new Date(ms);
    if (unit === 'month') return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
    if (unit === 'week') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7).getTime();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  }

  function bucketList(from, to, unit) {
    const out = [];
    for (let b = bucketStart(from, unit); b < to; b = nextBucket(b, unit)) out.push(b);
    return out;
  }

  /** Sensowna domyślna agregacja dla długości zakresu. */
  function defaultUnit(from, to) {
    const days = (to - from) / DAY_MS;
    if (days <= 62) return 'day';
    if (days <= 8 * 366) return 'week';
    return 'month';
  }

  /**
   * Minuty słuchania w kubełkach dla wskazanych serii.
   * series: [{ key, match: (row) => boolean }]
   * Zwraca { buckets: [epoch ms], series: [{ key, values: [minuty] }] }
   */
  function timeline(rows, from, to, unit, series) {
    const buckets = bucketList(from, to, unit);
    const index = new Map(buckets.map((b, i) => [b, i]));
    const values = series.map(() => new Array(buckets.length).fill(0));
    for (const r of rows) {
      if (r.t < from || r.t >= to) continue;
      const i = index.get(bucketStart(r.t, unit));
      if (i === undefined) continue;
      for (let s = 0; s < series.length; s++) {
        if (series[s].match(r)) values[s][i] += r.ms / 60_000;
      }
    }
    return {
      buckets,
      series: series.map((s, i) => ({ key: s.key, values: values[i].map((v) => Math.round(v * 10) / 10) }))
    };
  }

  /** Szczegóły wykonawcy: suma, pierwszy/ostatni odsłuch, top utwory. */
  function artistDetails(rows, artist) {
    const own = rows.filter((r) => r.artist === artist);
    const s = summary(own, 0, 1);
    return {
      artist,
      ms: s.ms,
      plays: s.plays,
      tracks: s.tracks,
      first: own.length ? own[0].t : null,
      last: own.length ? own[own.length - 1].t : null,
      topTracks: top(own, 'track', { limit: 10 })
    };
  }

  const yearTops = new WeakMap(); // rows -> Map('rok|sortBy' -> ranking); przeliczanie wszystkich lat przy każdym kliknięciu byłoby wolne

  /**
   * Profil wykonawcy: miejsce w topce każdego roku (rank = null, gdy w danym roku nie leciał),
   * najlepszy miesiąc, ulubiony album i pełna lista utworów. null, gdy wykonawcy nie ma w historii.
   */
  function artistProfile(rows, artist, { sortBy = 'ms' } = {}) {
    const own = rows.filter((r) => r.artist === artist);
    if (!own.length) return null;
    let cache = yearTops.get(rows);
    if (!cache) yearTops.set(rows, (cache = new Map()));
    const years = [];
    const lastYear = new Date(rows[rows.length - 1].t).getFullYear();
    for (let y = lastYear; y >= new Date(own[0].t).getFullYear(); y--) {
      const id = `${y}|${sortBy}`;
      if (!cache.has(id)) cache.set(id, top(sliceRange(rows, new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime()), 'artist', { sortBy, limit: 0 }));
      const list = cache.get(id);
      const i = list.findIndex((a) => a.name === artist);
      years.push({ year: y, rank: i < 0 ? null : i + 1, of: list.length, ms: i < 0 ? 0 : list[i].ms, plays: i < 0 ? 0 : list[i].plays });
    }
    const metric = sortBy === 'plays' ? 'plays' : 'ms';
    const months = new Map();
    for (const r of own) {
      const t = bucketStart(r.t, 'month');
      let m = months.get(t);
      if (!m) months.set(t, (m = { month: t, ms: 0, plays: 0 }));
      m.ms += r.ms;
      if (r.ms >= MIN_STREAM_MS) m.plays++;
    }
    const bestMonth = [...months.values()].reduce((a, b) => (b[metric] > a[metric] ? b : a));
    const album = top(own.filter((r) => r.album), 'album', { sortBy, limit: 1 })[0] || null;
    return { years, bestMonth, album, tracks: top(own, 'track', { sortBy, limit: 0 }) };
  }

  function allArtists(rows) {
    return top(rows, 'artist', { limit: 0 }).map((a) => a.name);
  }

  /**
   * Ranking wykonawców w każdym kubełku (tydzień/miesiąc).
   * Zwraca:
   *   buckets  — początki kubełków,
   *   leaders  — dla każdego kubełka { name, ms } nr 1 (albo null, gdy nic nie grało),
   *   kings    — [{ name, weeks }] kto ile razy był nr 1 (malejąco),
   *   series   — [{ key, values }] pozycje 1..depth (null = poza topką) dla `limit` wykonawców,
   *              którzy najczęściej byli nr 1 (dobierani dalej wg łącznego czasu).
   */
  /**
   * outside: true → zamiast null (poza top `depth`) zwraca depth + 1, żeby linia schodziła na dół wykresu
   * zamiast się urywać; null zostaje tylko dla okresów bez żadnych odsłuchów.
   */
  function rankTimeline(rows, from, to, unit, { depth = 10, limit = 6, sortBy = 'ms', outside = false } = {}) {
    const buckets = bucketList(from, to, unit);
    const index = new Map(buckets.map((b, i) => [b, i]));
    const per = buckets.map(() => new Map());
    for (const r of rows) {
      if (r.t < from || r.t >= to) continue;
      const i = index.get(bucketStart(r.t, unit));
      if (i === undefined) continue;
      let e = per[i].get(r.artist);
      if (!e) per[i].set(r.artist, (e = { ms: 0, plays: 0 }));
      e.ms += r.ms;
      if (r.ms >= MIN_STREAM_MS) e.plays++;
    }
    const metric = sortBy === 'plays' ? 'plays' : 'ms';
    const other = metric === 'ms' ? 'plays' : 'ms';
    const rankings = per.map((m) =>
      [...m.entries()].sort((a, b) => b[1][metric] - a[1][metric] || b[1][other] - a[1][other] || a[0].localeCompare(b[0])));
    const leaders = rankings.map((list) => (list.length ? { name: list[0][0], ms: list[0][1].ms, plays: list[0][1].plays } : null));

    const kingCount = new Map();
    for (const l of leaders) if (l) kingCount.set(l.name, (kingCount.get(l.name) || 0) + 1);
    const kings = [...kingCount.entries()].map(([name, weeks]) => ({ name, weeks })).sort((a, b) => b.weeks - a.weeks || a.name.localeCompare(b.name));

    const chosen = kings.slice(0, limit).map((k) => k.name);
    if (chosen.length < limit) {
      for (const a of top(rows.filter((r) => r.t >= from && r.t < to), 'artist', { sortBy, limit: limit * 2 })) {
        if (chosen.length >= limit) break;
        if (!chosen.includes(a.name)) chosen.push(a.name);
      }
    }
    const series = chosen.map((name) => ({
      key: name,
      values: rankings.map((list) => {
        const pos = list.findIndex(([n]) => n === name);
        if (pos >= 0 && pos < depth) return pos + 1;
        return outside && list.length ? depth + 1 : null;
      })
    }));
    return { buckets, leaders, kings, series };
  }

  /**
   * Kiedy słuchasz: minuty w każdej godzinie doby (0–23) i w każdym dniu tygodnia (pon = 0), czas lokalny.
   * Zwraca też najlepszą godzinę i najlepszy dzień (null, gdy brak odsłuchów).
   */
  function listeningHours(rows) {
    const hours = new Array(24).fill(0);
    const days = new Array(7).fill(0);
    let total = 0;
    for (const r of rows) {
      const d = new Date(r.t);
      hours[d.getHours()] += r.ms;
      days[(d.getDay() + 6) % 7] += r.ms;
      total += r.ms;
    }
    const argmax = (a) => (total ? a.indexOf(Math.max(...a)) : null);
    return { hours, days, total, peakHour: argmax(hours), peakDay: argmax(days) };
  }

  /**
   * Rekordy z całej historii, tygodniami (poniedziałek–niedziela):
   *  - leaders: kto ile tygodni był nr 1 (łącznie) i jaka była jego najdłuższa seria z rzędu,
   *  - longest: najdłuższa seria tygodni z rzędu na szczycie,
   *  - peaks: tygodnie z największym słuchaniem jednej pozycji (minuty).
   * kind: 'artist' | 'track'. Tydzień bez żadnych odsłuchów przerywa serię.
   */
  /**
   * Pozycja wybranych wykonawców/utworów w rankingu każdego okresu (1 = nr 1).
   * Poza top `depth` → depth+1 („dalej”); okres bez odsłuchów → null.
   * Zwraca też lidera każdego okresu (do dymka).
   */
  function rankSeries(rows, from, to, unit, kind, keys, { depth = 10, sortBy = 'ms', window: win = 1 } = {}) {
    const keyOf = KEYERS[kind];
    const buckets = bucketList(from, to, unit);
    const index = new Map(buckets.map((b, i) => [b, i]));
    const per = buckets.map(() => new Map());
    for (const r of rows) {
      if (r.t < from || r.t >= to) continue;
      const i = index.get(bucketStart(r.t, unit));
      if (i === undefined) continue;
      const k = keyOf(r);
      let e = per[i].get(k);
      if (!e) per[i].set(k, (e = { name: kind === 'artist' ? r.artist : kind === 'track' ? r.track : r.album, artist: r.artist, ms: 0, plays: 0 }));
      e.ms += r.ms;
      if (r.ms >= MIN_STREAM_MS) e.plays++;
    }
    // Średnia ruchoma: ranking okresu liczony z okna `win` okresów wokół niego (ten sam odcinek wstecz i naprzód).
    const w = Math.max(1, Math.floor(win) || 1);
    const merged = w === 1 ? per : per.map((_, i) => {
      const m = new Map();
      const lo = Math.max(0, i - Math.floor((w - 1) / 2));
      const hi = Math.min(per.length - 1, i + Math.ceil((w - 1) / 2));
      for (let j = lo; j <= hi; j++) {
        for (const [k, e] of per[j]) {
          const c = m.get(k);
          if (c) { c.ms += e.ms; c.plays += e.plays; } else m.set(k, { ...e });
        }
      }
      return m;
    });
    const metric = sortBy === 'plays' ? 'plays' : 'ms';
    const other = metric === 'ms' ? 'plays' : 'ms';
    const rankings = merged.map((m) => [...m.entries()].sort((a, b) => b[1][metric] - a[1][metric] || b[1][other] - a[1][other] || a[0].localeCompare(b[0])));
    const leaders = rankings.map((list) => (list.length ? { ...list[0][1], key: list[0][0] } : null));
    const series = keys.map((key) => ({
      key,
      values: rankings.map((list) => {
        if (!list.length) return null;
        const pos = list.findIndex(([k]) => k === key);
        return pos >= 0 && pos < depth ? pos + 1 : depth + 1;
      })
    }));
    return { buckets, leaders, series };
  }

  /**
   * Dane do „Wyścigu”: suma każdego wykonawcy (utworu, albumu — kind) na koniec kolejnych tygodni (przy krótkiej historii: dni).
   * mode: 'total' = od początku historii, 'year' i 'half' = z ostatniego roku i pół roku przed daną chwilą.
   * Zwraca { times: [epoch ms], artists: [{ key, name, artist, album, values, framesInTop }] } — tylko ci, którzy choć raz byli w top `depth`.
   */
  function raceFrames(rows, { sortBy = 'ms', mode = 'total', kind = 'artist', depth = 10 } = {}) {
    if (!rows.length) return { times: [], artists: [] };
    const keyOf = KEYERS[kind];
    const from = rows[0].t, end = rows[rows.length - 1].t;
    const unit = end - from < 120 * DAY_MS ? 'day' : 'week';
    const windowLen = mode === 'total' ? Infinity : Math.floor((unit === 'day' ? 365 : 52) / (mode === 'half' ? 2 : 1));
    const buckets = bucketList(from, end + 1, unit);
    const index = new Map(buckets.map((b, i) => [b, i]));
    const ids = new Map();
    const first = []; // nr -> pierwszy wiersz (stąd nazwa i okładka)
    const added = buckets.map(() => new Map()); // okres -> (nr wykonawcy -> ile doszło)
    for (const r of rows) {
      const v = sortBy === 'plays' ? (r.ms >= MIN_STREAM_MS ? 1 : 0) : r.ms;
      if (!v || (kind === 'album' && !r.album)) continue;
      const key = keyOf(r);
      let id = ids.get(key);
      if (id === undefined) { id = first.length; ids.set(key, id); first.push(r); }
      const m = added[index.get(bucketStart(r.t, unit))];
      m.set(id, (m.get(id) || 0) + v);
    }
    /** Przechodzi po okresach z aktualnymi sumami wszystkich wykonawców. */
    const walk = (visit) => {
      const sums = new Float64Array(first.length);
      for (let i = 0; i < buckets.length; i++) {
        for (const [id, v] of added[i]) sums[id] += v;
        if (i >= windowLen) for (const [id, v] of added[i - windowLen]) sums[id] -= v;
        visit(sums, i);
      }
    };
    const inTop = new Map();
    walk((sums) => {
      const best = [];
      for (let id = 0; id < sums.length; id++) {
        const v = sums[id];
        if (v <= 0 || (best.length === depth && v <= sums[best[depth - 1]])) continue;
        let p = best.length;
        while (p > 0 && sums[best[p - 1]] < v) p--;
        best.splice(p, 0, id);
        if (best.length > depth) best.pop();
      }
      for (const id of best) inTop.set(id, (inTop.get(id) || 0) + 1);
    });
    const picked = [...inTop.keys()];
    const values = picked.map(() => new Float64Array(buckets.length));
    walk((sums, i) => picked.forEach((id, k) => { values[k][i] = sums[id]; }));
    return {
      times: buckets.map((b) => Math.min(end, nextBucket(b, unit) - 1)),
      artists: picked.map((id, k) => ({
        key: keyOf(first[id]), name: first[id][kind], artist: first[id].artist, album: first[id].album, values: values[k], framesInTop: inTop.get(id)
      }))
    };
  }

  /** Średnia ruchoma wartości (okno `win` okresów wokół każdego; na brzegach tyle, ile jest). */
  function smooth(values, win) {
    const w = Math.max(1, Math.floor(win) || 1);
    if (w === 1) return values.slice();
    return values.map((_, i) => {
      const lo = Math.max(0, i - Math.floor((w - 1) / 2));
      const hi = Math.min(values.length - 1, i + Math.ceil((w - 1) / 2));
      let sum = 0;
      for (let j = lo; j <= hi; j++) sum += values[j];
      return Math.round((sum / (hi - lo + 1)) * 10) / 10;
    });
  }

  const records = (rows, kind, opts) => drain(recordsSteps(rows, kind, opts));
  function* recordsSteps(rows, kind, { limit = 5, sortBy = 'ms' } = {}) {
    const keyOf = kind === 'artist' ? (r) => r.artist : (r) => trackKey(r);
    const nameOf = kind === 'artist' ? (r) => r.artist : (r) => r.track;
    const weeks = new Map(); // początek tygodnia -> Map(key -> {name, artist, ms, plays})
    let done = 0;
    for (const r of rows) {
      if (++done % CHUNK === 0) yield;
      const w = bucketStart(r.t, 'week');
      let m = weeks.get(w);
      if (!m) weeks.set(w, (m = new Map()));
      const k = keyOf(r);
      let e = m.get(k);
      if (!e) m.set(k, (e = { name: nameOf(r), artist: r.artist, ms: 0, plays: 0 }));
      e.ms += r.ms;
      if (r.ms >= MIN_STREAM_MS) e.plays++;
    }
    const metric = sortBy === 'plays' ? 'plays' : 'ms';
    const starts = [...weeks.keys()].sort((a, b) => a - b);
    const stat = new Map(); // key -> { name, artist, weeks, longest, longestFrom, run, runFrom }
    const peaks = [];
    let best = null;
    let prevWeek = null, prevKey = null, prevLeader = null;
    let seen = 0;
    for (const w of starts) {
      if (++seen % 40 === 0) yield;
      let leaderKey = null, leader = null;
      for (const [k, e] of weeks.get(w)) {
        peaks.push({ key: k, name: e.name, artist: e.artist, week: w, ms: e.ms, plays: e.plays });
        if (!leader || e[metric] > leader[metric] || (e[metric] === leader[metric] && e.ms > leader.ms)) { leader = e; leaderKey = k; }
      }
      let st = stat.get(leaderKey);
      if (!st) stat.set(leaderKey, (st = { key: leaderKey, name: leader.name, artist: leader.artist, weeks: 0, longest: 0, longestFrom: w, run: 0, runFrom: w }));
      const continues = prevKey === leaderKey && prevWeek != null && nextBucket(prevWeek, 'week') === w;
      if (continues) st.run++;
      else { st.run = 1; st.runFrom = w; }
      st.weeks++;
      if (st.run > st.longest) { st.longest = st.run; st.longestFrom = st.runFrom; }
      if (!best || st.longest > best.weeks) best = { key: leaderKey, name: st.name, artist: st.artist, weeks: st.longest, from: st.longestFrom };
      prevKey = leaderKey;
      prevWeek = w;
      prevLeader = leader;
    }
    yield;
    const cur = prevKey != null ? stat.get(prevKey) : null;
    const current = cur ? { key: prevKey, name: cur.name, artist: cur.artist, run: cur.run, week: prevWeek, ms: prevLeader.ms, plays: prevLeader.plays } : null;
    const leaders = [...stat.values()].sort((a, b) => b.weeks - a.weeks || b.longest - a.longest || a.name.localeCompare(b.name)).slice(0, limit)
      .map((x) => ({ key: x.key, name: x.name, artist: x.artist, weeks: x.weeks, longest: x.longest, longestFrom: x.longestFrom }));
    peaks.sort((a, b) => b[metric] - a[metric] || b.ms - a.ms || a.week - b.week);
    return { totalWeeks: starts.length, leaders, longest: best, current, peaks: peaks.slice(0, limit) };
  }

  /**
   * Łączy dwa zbiory odsłuchów (np. stary eksport + nowszy) bez duplikatów.
   * Odsłuch to ten sam, gdy zgadza się czas, wykonawca, utwór i czas odtwarzania.
   */
  function mergeRows(oldRows, newRows) {
    const key = (r) => `${r.t}|${r.artist}|${r.track}|${r.ms}`;
    const seen = new Map(oldRows.map((r, i) => [key(r), i]));
    const out = oldRows.slice();
    let enriched = 0;
    for (const r of newRows) {
      const k = key(r);
      const at = seen.get(k);
      if (at !== undefined) {
        // Ten sam odsłuch: jeśli nowy eksport ma pola (skip, urządzenie…), których stary nie miał, dopisujemy je.
        // uri traktujemy osobno: '' (np. ze starego zapisu na GitHubie, zob. cloud.js) znaczy „nieznane”,
        // tak samo jak undefined — żeby ponowne wgranie pełnego eksportu zawsze dopisywało adresy Spotify.
        const old = out[at];
        const add = {};
        for (const e of EXTRA_KEYS) if (r[e] !== undefined && old[e] === undefined) add[e] = r[e];
        if (r.uri && !old.uri) add.uri = r.uri;
        if (Object.keys(add).length) {
          out[at] = { ...old, ...add };
          enriched++;
        }
        continue;
      }
      seen.set(k, out.length);
      out.push(r);
    }
    out.sort((a, b) => a.t - b.t);
    out.enriched = enriched;
    return out;
  }

  // ─── UTWÓR / ALBUM

  /** Szczegóły utworu lub albumu (kind: 'track' | 'album', key jak w top()). */
  function itemDetails(rows, kind, key) {
    const keyOf = KEYERS[kind];
    const own = rows.filter((r) => keyOf(r) === key);
    if (!own.length) return null;
    const s = summary(own, 0, 1);
    const days = new Map();
    let skips = 0;
    let skipKnown = 0;
    let skipFwd = 0;
    for (const r of own) {
      if (r.skip !== undefined) { skipKnown++; if (r.skip) skipFwd++; }
      if (r.ms < MIN_STREAM_MS) { skips++; continue; }
      const d = startOfDay(r.t);
      days.set(d, (days.get(d) || 0) + 1);
    }
    let bestDay = null;
    for (const [day, plays] of days) if (!bestDay || plays > bestDay.plays) bestDay = { day, plays };
    const f = own[0];
    return {
      kind,
      key,
      name: kind === 'track' ? f.track : f.album,
      artist: f.artist,
      album: f.album,
      ms: s.ms,
      plays: s.plays,
      skips,
      skipKnown,
      skipFwd,
      days: days.size,
      first: f.t,
      last: own[own.length - 1].t,
      bestDay,
      tracks: kind === 'album' ? top(own, 'track', { limit: 0 }) : null,
      rows: own
    };
  }

  // ─── PORÓWNANIE ZE ZNAJOMYM

  /**
   * Porównanie dwóch historii: zgodność gustu (0–100: wspólna część udziałów wykonawców w czasie słuchania),
   * wspólni wykonawcy i utwory (od najbardziej wspólnych), kto słucha więcej.
   */
  function compareUsers(aRows, bRows, { limit = 10 } = {}) {
    const side = (rows) => {
      const map = aggregate(rows, 'artist');
      let ms = 0;
      for (const e of map.values()) ms += e.ms;
      return { map, ms, tracks: aggregate(rows, 'track'), sum: summary(rows, 0, 1) };
    };
    const a = side(aRows);
    const b = side(bRows);
    const shared = (am, bm, aTot, bTot) => {
      const out = [];
      for (const [k, ea] of am) {
        const eb = bm.get(k);
        if (!eb) continue;
        const sa = aTot ? ea.ms / aTot : 0;
        const sb = bTot ? eb.ms / bTot : 0;
        out.push({ key: k, name: ea.name, artist: ea.artist, album: ea.album, a: { ms: ea.ms, plays: ea.plays, share: sa }, b: { ms: eb.ms, plays: eb.plays, share: sb }, overlap: Math.min(sa, sb) });
      }
      return out.sort((x, y) => y.overlap - x.overlap || (y.a.ms + y.b.ms) - (x.a.ms + x.b.ms));
    };
    const artists = shared(a.map, b.map, a.ms, b.ms);
    let tA = 0, tB = 0;
    for (const e of a.tracks.values()) tA += e.ms;
    for (const e of b.tracks.values()) tB += e.ms;
    const tracks = shared(a.tracks, b.tracks, tA, tB);
    const score = Math.round(artists.reduce((acc, x) => acc + x.overlap, 0) * 100);
    return {
      score,
      a: { ms: a.sum.ms, plays: a.sum.plays, artists: a.map.size },
      b: { ms: b.sum.ms, plays: b.sum.plays, artists: b.map.size },
      sharedArtists: artists.length,
      artists: limit ? artists.slice(0, limit) : artists,
      tracks: limit ? tracks.slice(0, limit) : tracks
    };
  }

  // ─── PORÓWNANIE OKRESÓW

  /**
   * Topki z dwóch okresów: `a` (wcześniejszy) i `b` (późniejszy). Pozycje w drugim okresie liczymy
   * z pełnego rankingu, więc wiadomo, skąd ktoś awansował i dokąd spadł.
   * status w `b`: 'new' (w okresie a w ogóle nie słuchany), 'up', 'down', 'same'; `entered` = nie było go w topce.
   * status w `a`: `dropped` = wypadł z topki, `otherRank` = pozycja w b (null = brak odsłuchów).
   */
  function compareRanks(aRows, bRows, kind, { sortBy = 'ms', limit = 10 } = {}) {
    const listA = top(aRows, kind, { sortBy, limit: 0 });
    const listB = top(bRows, kind, { sortBy, limit: 0 });
    const ranks = (list) => new Map(list.map((e, i) => [e.key, i + 1]));
    const inA = ranks(listA), inB = ranks(listB);
    const a = listA.slice(0, limit).map((e, i) => {
      const otherRank = inB.get(e.key) ?? null;
      return { ...e, rank: i + 1, otherRank, dropped: otherRank === null || otherRank > limit };
    });
    const b = listB.slice(0, limit).map((e, i) => {
      const prevRank = inA.get(e.key) ?? null;
      const move = prevRank === null ? null : prevRank - (i + 1);
      const status = move === null ? 'new' : move > 0 ? 'up' : move < 0 ? 'down' : 'same';
      return { ...e, rank: i + 1, prevRank, move, status, entered: prevRank === null || prevRank > limit };
    });
    return { a, b, dropped: a.filter((e) => e.dropped), entered: b.filter((e) => e.entered) };
  }

  // ─── TYP SŁUCHACZA

  /**
   * Typ słuchacza z godzin (czas lokalny) i dni tygodnia: nocny marek (22–5), poranny ptaszek (5–10),
   * dzienny słuchacz (10–18), wieczorny (18–22); dodatkowo weekendowiec, gdy sob+niedz to ≥ 40% czasu.
   * Zwraca null, gdy za mało danych (poniżej 30 minut).
   */
  function listenerType({ hours, days, total }) {
    if (!total || total < 30 * 60_000) return null;
    const sum = (list) => list.reduce((a, h) => a + hours[h], 0);
    const parts = [
      { id: 'night', label: 'Nocny marek', range: '22:00–5:00', v: sum([22, 23, 0, 1, 2, 3, 4]) },
      { id: 'morning', label: 'Poranny ptaszek', range: '5:00–10:00', v: sum([5, 6, 7, 8, 9]) },
      { id: 'day', label: 'Dzienny słuchacz', range: '10:00–18:00', v: sum([10, 11, 12, 13, 14, 15, 16, 17]) },
      { id: 'evening', label: 'Wieczorny słuchacz', range: '18:00–22:00', v: sum([18, 19, 20, 21]) }
    ];
    // Pory mają różną długość (7/5/8/4 h), więc o typie decyduje przewaga nad „równym” rozkładem.
    const len = { night: 7, morning: 5, day: 8, evening: 4 };
    for (const p of parts) { p.share = p.v / total; p.lift = p.share / (len[p.id] / 24); }
    const best = parts.slice().sort((a, b) => b.lift - a.lift)[0];
    const weekend = (days[5] + days[6]) / total;
    return { ...best, weekend, isWeekender: weekend >= 0.4 };
  }

  // ─── ODKRYCIA

  const DISCOVERY_WARMUP_MS = 30 * DAY_MS;
  const firstSeenCache = new WeakMap();

  /** Kiedy po raz pierwszy odtworzono (≥ 30 s) wykonawcę/utwór: Map(klucz → { t, row }). */
  function firstSeen(rows, kind) {
    let per = firstSeenCache.get(rows);
    if (!per) { per = new Map(); firstSeenCache.set(rows, per); }
    let map = per.get(kind);
    if (!map) {
      map = new Map();
      const keyOf = KEYERS[kind];
      for (const r of rows) {
        if (r.ms < MIN_STREAM_MS) continue;
        const k = keyOf(r);
        if (!map.has(k)) map.set(k, { t: r.t, row: r });
      }
      per.set(kind, map);
    }
    return map;
  }

  /**
   * Odkrycia: wykonawcy/utwory, które pierwszy raz odtworzyłeś w [from, to).
   * Pierwsze 30 dni całej historii się nie liczą (wtedy „nowe” jest wszystko).
   * rows = cała historia, slice = odsłuchy z zakresu. Lista posortowana po czasie słuchania w zakresie.
   */
  function discoveries(rows, slice, from, to, kind, { unit = 'week', limit = 0 } = {}) {
    if (!rows.length) return { count: 0, list: [], buckets: [], values: [], warmupUntil: null, warmup: false };
    const first = firstSeen(rows, kind);
    const warmupUntil = rows[0].t + DISCOVERY_WARMUP_MS;
    const lo = Math.max(from, warmupUntil);
    const found = new Map();
    for (const [key, f] of first) {
      if (f.t >= lo && f.t < to) found.set(key, f);
    }
    const keyOf = KEYERS[kind];
    const agg = new Map();
    for (const r of slice) {
      const k = keyOf(r);
      if (!found.has(k)) continue;
      let e = agg.get(k);
      if (!e) {
        const f = found.get(k).row;
        e = { key: k, name: kind === 'artist' ? f.artist : f.track, artist: f.artist, album: f.album, first: found.get(k).t, ms: 0, plays: 0 };
        agg.set(k, e);
      }
      e.ms += r.ms;
      if (r.ms >= MIN_STREAM_MS) e.plays++;
    }
    const all = [...agg.values()].sort((a, b) => b.ms - a.ms || b.plays - a.plays || a.name.localeCompare(b.name));
    const buckets = bucketList(from, to, unit);
    const values = new Array(buckets.length).fill(0);
    const idx = new Map(buckets.map((b, i) => [b, i]));
    for (const f of found.values()) {
      const i = idx.get(bucketStart(f.t, unit));
      if (i !== undefined) values[i]++;
    }
    return { count: found.size, list: limit ? all.slice(0, limit) : all, buckets, values, warmupUntil, warmup: from < warmupUntil };
  }

  // ─── OBSESJE I ZAPOMNIANE HITY

  /**
   * Obsesje: utwory odtworzone (≥ 30 s) co najmniej `minPlays` razy w ciągu `days` kolejnych dni
   * kalendarzowych. Dla każdego utworu zostaje jego najmocniejsze takie okno.
   * Zwraca [{ key, name, artist, album, plays, from, to, total }] (from/to = początek pierwszego i ostatniego dnia z odsłuchem).
   */
  function obsessions(rows, { days = 5, minPlays = 8, limit = 10 } = {}) {
    const per = new Map(); // key -> { row, days: [początek dnia każdego odtworzenia, rosnąco] }
    for (const r of rows) {
      if (r.ms < MIN_STREAM_MS) continue;
      const k = trackKey(r);
      let e = per.get(k);
      if (!e) per.set(k, (e = { row: r, days: [] }));
      e.days.push(bucketStart(r.t, 'day'));
    }
    const out = [];
    for (const [key, e] of per) {
      const d = e.days;
      if (d.length < minPlays) continue;
      let best = 0, bestFrom = 0, bestTo = 0, lo = 0;
      for (let hi = 0; hi < d.length; hi++) {
        // Math.round: doba przy zmianie czasu ma 23 albo 25 godzin.
        while (Math.round((d[hi] - d[lo]) / DAY_MS) >= days) lo++;
        if (hi - lo + 1 > best) { best = hi - lo + 1; bestFrom = d[lo]; bestTo = d[hi]; }
      }
      if (best < minPlays) continue;
      out.push({ key, name: e.row.track, artist: e.row.artist, album: e.row.album, plays: best, from: bestFrom, to: bestTo, total: d.length });
    }
    out.sort((a, b) => b.plays - a.plays || b.to - a.to || a.name.localeCompare(b.name));
    return limit ? out.slice(0, limit) : out;
  }

  /**
   * Zapomniane hity: utwory z co najmniej `minPlays` odtworzeniami w całej historii,
   * niesłuchane (≥ 30 s) od `idleDays` dni licząc od `anchor`.
   * `tooShort` = historia krótsza niż ten okres, więc nic jeszcze nie może być „zapomniane”.
   */
  function forgotten(rows, anchor, { idleDays = 365, minPlays = 10, limit = 10 } = {}) {
    const cutoff = anchor - idleDays * DAY_MS;
    if (!rows.length || rows[0].t > cutoff) return { list: [], count: 0, tooShort: true };
    const per = new Map();
    for (const r of rows) {
      if (r.ms < MIN_STREAM_MS) continue;
      const k = trackKey(r);
      let e = per.get(k);
      if (!e) per.set(k, (e = { key: k, name: r.track, artist: r.artist, album: r.album, plays: 0, ms: 0, last: r.t }));
      e.plays++;
      e.ms += r.ms;
      e.last = r.t;
    }
    const list = [...per.values()].filter((e) => e.plays >= minPlays && e.last < cutoff)
      .sort((a, b) => b.plays - a.plays || b.ms - a.ms || a.name.localeCompare(b.name));
    return { list: limit ? list.slice(0, limit) : list, count: list.length, tooShort: false };
  }

  // ─── PRZEWINIĘCIA, URZĄDZENIA, KRAJE

  /** Odsłuchy z eksportu, w których wiadomo, czy przewinięto: { known, skipped }. */
  function skipStats(rows) {
    let known = 0;
    let skipped = 0;
    for (const r of rows) if (r.skip !== undefined) { known++; if (r.skip) skipped++; }
    return { known, skipped };
  }

  /**
   * Najczęściej przewijane utwory lub wykonawcy (kind: 'track' | 'artist').
   * Liczą się tylko odsłuchy, w których wiadomo, czy przewinięto. Pozycja musi mieć
   * co najmniej `minKnown` takich odsłuchów i `minSkipped` przewinięć.
   */
  function mostSkipped(rows, kind, { minKnown = 5, minSkipped = 3, limit = 10 } = {}) {
    const keyOf = KEYERS[kind];
    const map = new Map();
    for (const r of rows) {
      if (r.skip === undefined) continue;
      const k = keyOf(r);
      let e = map.get(k);
      if (!e) map.set(k, (e = { key: k, name: kind === 'artist' ? r.artist : r.track, artist: r.artist, album: r.album, known: 0, skipped: 0 }));
      e.known++;
      if (r.skip) e.skipped++;
    }
    const list = [...map.values()].filter((e) => e.known >= minKnown && e.skipped >= minSkipped);
    for (const e of list) e.rate = e.skipped / e.known;
    list.sort((a, b) => b.rate - a.rate || b.skipped - a.skipped || a.name.localeCompare(b.name));
    return limit ? list.slice(0, limit) : list;
  }

  /**
   * Podział czasu słuchania wg pola 'plat' (urządzenie) lub 'cc' (kraj).
   * Odsłuchy bez pola są pomijane w udziałach; `known` i `total` mówią, ile ich było.
   */
  function breakdown(rows, field) {
    const map = new Map();
    let known = 0;
    let ms = 0;
    for (const r of rows) {
      const id = r[field];
      // „ZZ” = Spotify nie zna kraju.
      if (!id || (field === 'cc' && id === 'ZZ')) continue;
      known++;
      ms += r.ms;
      let e = map.get(id);
      if (!e) map.set(id, (e = { id, ms: 0, plays: 0 }));
      e.ms += r.ms;
      if (r.ms >= MIN_STREAM_MS) e.plays++;
    }
    const list = [...map.values()].sort((a, b) => b.ms - a.ms || a.id.localeCompare(b.id));
    for (const e of list) e.share = ms ? e.ms / ms : 0;
    return { list, known, total: rows.length };
  }

  const API = {
    baseTitle,
    firstSeen,
    topSteps, recordsSteps,
    itemDetails,
    compareUsers,
    keyOf: (kind, r) => KEYERS[kind](r),
    rankSeries,
    raceFrames,
    smooth,
    mergeRows,
    records,
    listeningHours,
    compareRanks,
    listenerType,
    discoveries,
    skipStats,
    mostSkipped,
    breakdown,
    obsessions,
    forgotten,
    platformKind,
    rankTimeline,
    MIN_STREAM_MS,
    trackKey,
    classifyFile,
    isPodcastRow,
    normalizeRows,
    combineFiles,
    rangeBounds,
    sliceRange,
    yearsIn,
    top,
    summary,
    bucketStart,
    bucketList,
    defaultUnit,
    timeline,
    artistDetails,
    artistProfile,
    allArtists
  };

  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.SpotiAnalytics = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
