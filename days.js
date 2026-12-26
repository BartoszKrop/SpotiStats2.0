/*
 * SpotiStats — dni i lata: podsumowanie roku, serie dni ze słuchaniem.
 * Czyste funkcje, bez DOM (jak analytics.js). Przeglądarka: window.SpotiDays, Node: module.exports.
 */
(function (root) {
  'use strict';

  const A = root.SpotiAnalytics || (typeof require === 'function' ? require('./analytics.js') : null);
  const DAY_MS = 86_400_000;

  /** Numer dnia w kalendarzu lokalnym. Kolejne dni różnią się o 1 także przy zmianie czasu. */
  const dayIndex = (ms) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS; };
  /** Początek dnia (czas lokalny) z numeru dnia. */
  const dayStart = (i) => { const d = new Date(i * DAY_MS); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime(); };

  const dayCache = new WeakMap();
  /** Map(numer dnia -> { ms, plays }) dla posortowanych wierszy. */
  function dailyTotals(rows) {
    let map = dayCache.get(rows);
    if (map) return map;
    map = new Map();
    let start = NaN, e = null;
    for (const r of rows) {
      const s = A.bucketStart(r.t, 'day');
      if (s !== start) {
        start = s;
        const i = dayIndex(s);
        e = map.get(i);
        if (!e) map.set(i, (e = { ms: 0, plays: 0 }));
      }
      e.ms += r.ms;
      if (r.ms >= A.MIN_STREAM_MS) e.plays++;
    }
    dayCache.set(rows, map);
    return map;
  }

  /** Najdłuższa seria kolejnych dni z co najmniej jednym odtworzeniem; from/to to numery dni. */
  function longestStreak(totals) {
    let best = { days: 0, from: null, to: null }, run = 0, prev = null;
    for (const [i, e] of [...totals].sort((a, b) => a[0] - b[0])) {
      if (!e.plays) continue;
      run = prev !== null && i === prev + 1 ? run + 1 : 1;
      prev = i;
      if (run > best.days) best = { days: run, from: i - run + 1, to: i };
    }
    return best;
  }

  /** Lata, które mają dość odsłuchów na podsumowanie, od najnowszego. */
  function recapYears(rows, minPlays = 50) {
    const n = new Map();
    for (const r of rows) if (r.ms >= A.MIN_STREAM_MS) { const y = new Date(A.bucketStart(r.t, 'month')).getFullYear(); n.set(y, (n.get(y) || 0) + 1); }
    return [...n].filter(([, c]) => c >= minPlays).map(([y]) => y).sort((a, b) => b - a);
  }

  /** Od listopada podsumowujemy bieżący rok, wcześniej ostatni pełny (jeśli jest). */
  function featuredYear(years, now) {
    const d = new Date(now), y = d.getFullYear();
    if (d.getMonth() < 10 && years[0] === y && years.length > 1) return years[1];
    return years[0] ?? null;
  }

  /**
   * Podsumowanie okresu [from, end). Gdy dane urywają się przed jego końcem, `partial` = true. `before` to początek
   * poprzedniego takiego samego okresu (rok albo miesiąc wcześniej); porównujemy te same dni
   * (prev = null, gdy historia nie sięga jego początku).
   */
  function periodRecap(rows, from, end, { sortBy = 'ms', before = null } = {}) {
    const slice = A.sliceRange(rows, from, end);
    if (!slice.length) return null;
    const partial = rows[rows.length - 1].t < end - DAY_MS;
    const last = new Date(partial ? slice[slice.length - 1].t : end - DAY_MS);
    const to = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).getTime();
    const sum = A.summary(slice, from, to);

    let prev = null;
    if (before !== null && rows[0].t < before + Math.min(14 * DAY_MS, (end - from) / 4)) {
      // Trwający okres porównujemy z tymi samymi dniami poprzedniego.
      const b = new Date(before), days = dayIndex(to) - dayIndex(from);
      const stop = partial ? Math.min(from, new Date(b.getFullYear(), b.getMonth(), b.getDate() + days).getTime()) : from;
      const ms = A.sliceRange(rows, before, stop).reduce((a, r) => a + r.ms, 0);
      if (ms > 0) prev = { year: b.getFullYear(), month: b.getMonth(), ms, change: (sum.ms - ms) / ms };
    }
    const totals = dailyTotals(slice);
    let bestDay = null;
    for (const [i, e] of totals) if (!bestDay || e.ms > bestDay.ms) bestDay = { i, ms: e.ms };
    const dayRows = A.sliceRange(slice, dayStart(bestDay.i), dayStart(bestDay.i + 1));
    const dayArtist = A.top(dayRows, 'artist', { limit: 1 })[0];

    const artists = A.top(slice, 'artist', { sortBy, limit: 5 });
    const tracks = A.top(slice, 'track', { sortBy, limit: 5 });
    const disc = A.discoveries(rows, slice, from, to, 'artist', { limit: 1 });
    const hours = A.listeningHours(slice);
    return {
      year: new Date(from).getFullYear(), from, to, partial, est: slice.some((r) => r.est),
      ...sum, prev,
      artistShare: sum.ms ? artists[0].ms / sum.ms : 0,
      topArtists: artists, topTracks: tracks,
      bestDay: { t: dayStart(bestDay.i), ms: bestDay.ms, artist: dayArtist.name },
      activeDays: [...totals.values()].filter((e) => e.plays).length,
      streak: longestStreak(totals),
      // W pierwszym roku historii „nowe” byłoby prawie wszystko.
      fresh: disc.warmupUntil > from + 45 * DAY_MS || !disc.list.length ? null : { count: disc.count, best: disc.list[0] },
      type: A.listenerType(hours), peakHour: hours.peakHour
    };
  }

  function yearRecap(rows, year, opts = {}) {
    const from = new Date(year, 0, 1).getTime();
    const r = periodRecap(rows, from, new Date(year + 1, 0, 1).getTime(), { ...opts, before: new Date(year - 1, 0, 1).getTime() });
    if (!r) return null;
    const months = new Array(12).fill(0);
    for (const x of A.sliceRange(rows, from, r.to)) months[new Date(A.bucketStart(x.t, 'month')).getMonth()] += x.ms;
    return { ...r, months, peakMonth: months.indexOf(Math.max(...months)) };
  }
  function monthRecap(rows, year, month, opts = {}) {
    const r = periodRecap(rows, new Date(year, month, 1).getTime(), new Date(year, month + 1, 1).getTime(), { ...opts, before: new Date(year, month - 1, 1).getTime() });
    return r && { ...r, month };
  }

  const monthCache = new WeakMap();
  /** Miesiące z muzyką, od najnowszego: { year, month, ms, plays, artist } (artist = najdłużej słuchany w tym miesiącu). */
  function monthList(rows) {
    let list = monthCache.get(rows);
    if (list) return list;
    const map = new Map();
    for (const r of rows) {
      const k = A.bucketStart(r.t, 'month');
      let e = map.get(k);
      if (!e) map.set(k, (e = { t: k, ms: 0, plays: 0, artists: new Map() }));
      e.ms += r.ms;
      if (r.ms >= A.MIN_STREAM_MS) e.plays++;
      e.artists.set(r.artist, (e.artists.get(r.artist) || 0) + r.ms);
    }
    list = [...map.values()].sort((a, b) => b.t - a.t).map((e) => {
      const d = new Date(e.t);
      return { year: d.getFullYear(), month: d.getMonth(), ms: e.ms, plays: e.plays, artist: [...e.artists].sort((a, b) => b[1] - a[1])[0][0] };
    });
    monthCache.set(rows, list);
    return list;
  }
  /** Miesiące warte podsumowania: co najmniej godzina muzyki. */
  const recapMonths = (rows) => monthList(rows).filter((m) => m.ms >= 3_600_000);
  /** Kapsuła czasu: najczęściej włączane utwory miesiąca. */
  function monthTracks(rows, year, month, limit = 25) {
    const slice = A.sliceRange(rows, new Date(year, month, 1).getTime(), new Date(year, month + 1, 1).getTime());
    return A.top(slice, 'track', { sortBy: 'plays', limit }).filter((t) => t.plays);
  }

  /**
   * „W ten dzień”: ten sam dzień i miesiąc we wcześniejszych latach, od najnowszego. ref = dzień, od którego
   * patrzymy (ms); later = także późniejsze lata (ago ujemne). Lata bez odtworzeń tego dnia pomijamy; 29 lutego wypada tylko w latach przestępnych.
   */
  function onThisDay(rows, ref, { limit = 5, later = false } = {}) {
    const out = [];
    if (!rows.length) return out;
    const d = new Date(ref), month = d.getMonth(), day = d.getDate();
    const own = d.getFullYear();
    for (let y = later ? new Date(rows[rows.length - 1].t).getFullYear() : own - 1; y >= new Date(rows[0].t).getFullYear(); y--) {
      if (y === own) continue;
      const from = new Date(y, month, day);
      if (from.getDate() !== day) continue;
      const slice = A.sliceRange(rows, from.getTime(), new Date(y, month, day + 1).getTime()).filter((r) => r.ms >= A.MIN_STREAM_MS);
      if (!slice.length) continue;
      out.push({
        year: y, ago: own - y, t: from.getTime(), plays: slice.length, ms: slice.reduce((a, r) => a + r.ms, 0),
        tracks: A.top(slice, 'track', { sortBy: 'plays', limit })
      });
    }
    return out;
  }

  /**
   * Okres do porównania z [from, to): tyle samo dni tuż przed nim, a dla roku liczonego od 1 stycznia te same
   * dni rok wcześniej. Końcówkę bez danych (stary eksport, przyszłe dni) obcinamy po obu stronach.
   * Zwraca { from, to, curTo } albo null, gdy historia nie sięga początku tego okresu.
   */
  function previousBounds(rows, range, from, to) {
    if (range === 'all' || !rows.length) return null;
    const last = rows[rows.length - 1].t;
    const curTo = range === '7d' ? to : Math.min(to, dayStart(dayIndex(last) + 1));
    if (curTo <= from) return null;
    const a = new Date(from), b = new Date(curTo);
    let prev;
    if (range === '7d') prev = { from: from - (to - from), to: from };
    else if (range === '6m') prev = { from: new Date(a.getFullYear(), a.getMonth() - 6, a.getDate()).getTime(), to: from };
    else if (a.getMonth() === 0 && a.getDate() === 1 && curTo - from > 32 * DAY_MS && curTo - from < 367 * DAY_MS) {
      prev = { from: new Date(a.getFullYear() - 1, 0, 1).getTime(), to: new Date(b.getFullYear() - 1, b.getMonth(), b.getDate()).getTime() };
    } else prev = { from: dayStart(dayIndex(from) - (dayIndex(curTo) - dayIndex(from))), to: from };
    return rows[0].t < prev.from + DAY_MS ? { ...prev, curTo } : null;
  }

  /** Seria trwająca dziś (albo do wczoraj, bo dzień się jeszcze nie skończył); 0, gdy przerwana. */
  function currentStreak(totals, now) {
    const has = (i) => { const e = totals.get(i); return Boolean(e && e.plays); };
    let i = dayIndex(now), n = 0;
    if (!has(i)) i--;
    while (has(i)) { n++; i--; }
    return n;
  }

  /**
   * Rok jako dni: cells[miesiąc][dzień - 1] = { i, ms, plays, level }. Poziom 0 to cisza, 1–4 to ćwiartki
   * dni ze słuchaniem w tym roku, więc skala pasuje i do małych, i do dużych słuchaczy. Dni sprzed historii
   * i po ostatnim odsłuchu mają level = null.
   */
  function calendarYear(rows, year) {
    const totals = dailyTotals(rows);
    const first = dayIndex(rows[0].t), last = dayIndex(rows[rows.length - 1].t);
    const cells = Array.from({ length: 12 }, (_, m) => Array.from({ length: new Date(year, m + 1, 0).getDate() }, (_, d) => {
      const i = Date.UTC(year, m, d + 1) / DAY_MS, e = totals.get(i);
      return { i, ms: e ? e.ms : 0, plays: e ? e.plays : 0, level: i < first || i > last ? null : 0 };
    }));
    const flat = cells.flat(), heard = flat.filter((c) => c.plays);
    const sorted = heard.map((c) => c.ms).sort((a, b) => a - b);
    const cut = [0.25, 0.5, 0.75].map((q) => sorted[Math.floor(q * sorted.length)]);
    for (const c of heard) c.level = 1 + cut.filter((v) => c.ms >= v).length;
    const best = heard.reduce((a, c) => (!a || c.ms > a.ms ? c : a), null);
    return { year, cells, active: heard.length, known: flat.filter((c) => c.level !== null).length, best, streak: longestStreak(new Map(flat.map((c) => [c.i, c]))) };
  }

  /**
   * Gdy porównujemy zakończony rok `year` z trwającym `other`, utnij go do tego samego dnia i miesiąca,
   * na którym kończą się dane. Zwraca koniec (wyłącznie) albo null, gdy nie ma czego ucinać.
   */
  function sameSpan(year, other, anchor, now) {
    const a = new Date(anchor);
    if (!Number.isFinite(year) || other !== a.getFullYear() || other !== new Date(now).getFullYear() || year >= other) return null;
    if (a.getMonth() === 11 && a.getDate() === 31) return null;
    return new Date(year, a.getMonth(), Math.min(a.getDate(), new Date(year, a.getMonth() + 1, 0).getDate()) + 1).getTime();
  }

  const API = { periodRecap, monthRecap, monthList, recapMonths, monthTracks, sameSpan, currentStreak, calendarYear, previousBounds, onThisDay, dayIndex, dayStart, dailyTotals, longestStreak, recapYears, featuredYear, yearRecap };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.SpotiDays = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
