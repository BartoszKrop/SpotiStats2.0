/*
 * SpotiStats — „co z tego wynika”: szacowanie minut z automatu, trwałość odkryć, krzywa życia utworu,
 * moment przewinięcia, albumy w całości, wyjazdy, zwroty akcji w wyścigu, polecenia dla znajomego, białe plamy.
 * Czyste funkcje, bez DOM (jak analytics.js). Przeglądarka: window.SpotiInsights, Node: module.exports.
 */
(function (root) {
  'use strict';

  const A = root.SpotiAnalytics || (typeof require === 'function' ? require('./analytics.js') : null);
  const DAY_MS = 86_400_000;
  const { MIN_STREAM_MS, trackKey } = A;
  const isPlay = (r) => r.ms >= MIN_STREAM_MS;
  const median = (list) => {
    if (!list.length) return null;
    const s = list.slice().sort((a, b) => a - b), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };

  // ─── MINUTY Z AUTOMATU

  /**
   * Automat zna tylko pełną długość utworu, eksport — faktyczny czas słuchania. Żeby świeże tygodnie nie
   * wyglądały na mocniejsze, skracamy odsłuchy z automatu do typowej części utworu, jakiej słuchasz.
   * Udział liczymy z odsłuchów eksportu ≥ 30 s (tylko takie zwraca API): osobno dla utworu, z domieszką
   * średniej ogólnej, gdy odsłuchów jest mało. Zwraca nowe wiersze z est: 1 (albo te same, gdy brak podstaw).
   */
  function calibrateLive(exportRows, liveRows, { minSample = 20, prior = 5 } = {}) {
    if (!exportRows.length || !liveRows.length) return liveRows;
    const full = new Map(); // utwór -> pełna długość
    for (const r of liveRows) { const k = trackKey(r); if (r.ms > (full.get(k) || 0)) full.set(k, r.ms); }
    const seen = new Map(); // utwór -> odsłuchy z eksportu
    for (const r of exportRows) {
      if (!isPlay(r)) continue;
      const k = trackKey(r);
      const e = seen.get(k);
      if (e) { e.n++; e.sum += r.ms; if (r.ms > e.max) e.max = r.ms; } else seen.set(k, { n: 1, sum: r.ms, max: r.ms });
    }
    let n = 0, sum = 0;
    const parts = new Map();
    for (const [k, e] of seen) {
      // Bez długości z API pełnym utworem jest najdłuższy odsłuch, ale dopiero przy kilku próbach.
      const len = full.get(k) || (e.n >= 4 ? e.max : 0);
      if (!len) continue;
      const share = Math.min(e.n, e.sum / len);
      n += e.n; sum += share;
      if (full.has(k)) parts.set(k, { n: e.n, share });
    }
    if (n < minSample) return liveRows;
    const typical = sum / n;
    return liveRows.map((r) => {
      const p = parts.get(trackKey(r)) || { n: 0, share: 0 };
      const ratio = (p.share + prior * typical) / (p.n + prior);
      return { ...r, ms: Math.max(Math.min(r.ms, MIN_STREAM_MS), Math.round(r.ms * Math.min(1, ratio))), est: 1 };
    });
  }

  // ─── CO ZOSTAŁO Z ODKRYĆ

  /**
   * Odkrycia według roku: ilu wykonawców nadal słuchasz po 3 miesiącach.
   * Odkrycie = pierwszy odsłuch i co najmniej `minPlays` odtworzeń w ciągu `days` dni (pojedyncze przypadki
   * z cudzych playlist się nie liczą). Zostaje, kto po `days` dniach leciał jeszcze w co najmniej 2 różne dni.
   * Najnowsze odkrycia, które nie mają jeszcze `days` + 30 dni, czekają (waiting).
   */
  function keptDiscoveries(rows, { days = 90, minPlays = 3 } = {}) {
    if (!rows.length) return { years: [], waiting: 0 };
    const end = rows[rows.length - 1].t;
    const warm = rows[0].t + 30 * DAY_MS;
    const map = new Map();
    for (const r of rows) {
      if (!isPlay(r)) continue;
      let e = map.get(r.artist);
      if (!e) map.set(r.artist, (e = { name: r.artist, first: r.t, early: 0, earlyMs: 0, later: 0, laterMs: 0, laterDays: new Set(), last: r.t }));
      e.last = r.t;
      if (r.t < e.first + days * DAY_MS) { e.early++; e.earlyMs += r.ms; } else { e.later++; e.laterMs += r.ms; e.laterDays.add(A.bucketStart(r.t, 'day')); }
    }
    const years = new Map();
    let waiting = 0;
    for (const e of map.values()) {
      if (e.first < warm || e.early < minPlays) continue;
      if (e.first + (days + 30) * DAY_MS > end) { waiting++; continue; }
      const y = new Date(e.first).getFullYear();
      let g = years.get(y);
      if (!g) years.set(y, (g = { year: y, found: 0, kept: [], gone: [] }));
      g.found++;
      const it = { name: e.name, first: e.first, last: e.last, earlyPlays: e.early, laterPlays: e.later, laterMs: e.laterMs, earlyMs: e.earlyMs };
      (e.laterDays.size >= 2 ? g.kept : g.gone).push(it);
    }
    const list = [...years.values()].sort((a, b) => b.year - a.year);
    for (const g of list) {
      g.kept.sort((a, b) => b.laterMs - a.laterMs || a.name.localeCompare(b.name));
      g.gone.sort((a, b) => b.earlyPlays - a.earlyPlays || a.name.localeCompare(b.name));
      g.rate = g.kept.length / g.found;
    }
    return { years: list, waiting };
  }

  // ─── KRZYWA ŻYCIA UTWORU

  /**
   * rows = odsłuchy jednego utworu, end = koniec danych. Szczyt to najmocniejsze `win` dni.
   * Utwór się znudził, gdy po szczycie przyszło pierwsze `win` dni z najwyżej 20% odtworzeń ze szczytu;
   * `comeback` = później znów osiągnął połowę szczytu. null, gdy odtworzeń jest za mało na historię.
   */
  function lifeCurve(rows, end, { win = 28, minPlays = 8 } = {}) {
    const t = rows.filter(isPlay).map((r) => r.t);
    if (t.length < minPlays) return null;
    const span = win * DAY_MS;
    let peak = { n: 0, from: t[0], to: t[0] };
    for (let lo = 0, hi = 0; hi < t.length; hi++) {
      while (t[hi] - t[lo] >= span) lo++;
      if (hi - lo + 1 > peak.n) peak = { n: hi - lo + 1, from: t[lo], to: t[hi] };
    }
    if (peak.n < 4) return null; // słuchany po trochu przez lata — nie ma tu żadnego szczytu
    const limit = Math.floor(peak.n * 0.2);
    const after = t.filter((x) => x > peak.to);
    // Okno [s, s + win) po szczycie; kandydaci na początek: tuż po szczycie i tuż po każdym kolejnym odsłuchu.
    let faded = null;
    for (const s of [peak.to, ...after]) {
      if (s + span > end) break;
      let n = 0;
      for (const x of after) if (x > s && x <= s + span) n++;
      if (n <= limit) { faded = s; break; }
    }
    let comeback = null;
    if (faded !== null) {
      const later = after.filter((x) => x > faded + span);
      for (let lo = 0, hi = 0; hi < later.length; hi++) {
        while (later[hi] - later[lo] >= span) lo++;
        if (hi - lo + 1 >= Math.max(4, peak.n / 2)) { comeback = later[lo]; break; }
      }
    }
    return {
      first: t[0], peak, faded, comeback, plays: t.length,
      riseDays: Math.round((peak.from - t[0]) / DAY_MS),
      lifeDays: Math.max(1, Math.round(((faded === null ? end : faded) - peak.from) / DAY_MS))
    };
  }

  /** Ile dni zwykle trzyma Cię hit: mediana życia utworów, które już się znudziły. */
  function typicalHitLife(rows, { minPlays = 12 } = {}) {
    if (!rows.length) return { days: null, count: 0 };
    const per = new Map();
    for (const r of rows) { if (!isPlay(r)) continue; const k = trackKey(r); const l = per.get(k); if (l) l.push(r); else per.set(k, [r]); }
    const end = rows[rows.length - 1].t;
    const lives = [];
    for (const l of per.values()) {
      if (l.length < minPlays) continue;
      const c = lifeCurve(l, end);
      if (c && c.faded !== null && c.peak.n >= 8) lives.push(c.lifeDays);
    }
    return { days: lives.length >= 5 ? Math.round(median(lives)) : null, count: lives.length };
  }

  // ─── KIEDY ODPUSZCZASZ

  /**
   * Po jakim czasie przewijasz (tylko odsłuchy z informacją o przewinięciu).
   * full: utwór -> pełna długość; bez niej za pełny uznajemy najdłuższy odsłuch utworu (przy ≥ 3 odsłuchach).
   * almost = utwory porzucane w ostatniej ćwiartce, ale nie na samym wybrzmieniu (75–97% długości).
   */
  const SKIP_STEPS = [[0, 10, 'do 10 s'], [10, 30, '10–30 s'], [30, 60, '30–60 s'], [60, 120, '1–2 min'], [120, Infinity, 'później']];
  function skipMoments(rows, allRows = rows, { minAlmost = 2 } = {}) {
    const skips = rows.filter((r) => r.skip === 1);
    const steps = SKIP_STEPS.map(([from, to, label]) => ({ from, to, label, n: 0 }));
    if (!skips.length) return { count: 0, medianMs: null, steps, almost: [] };
    const len = new Map();
    for (const r of allRows) { const k = trackKey(r); const e = len.get(k); if (e) { e.n++; if (r.ms > e.max) e.max = r.ms; } else len.set(k, { n: 1, max: r.ms }); }
    const almost = new Map();
    for (const r of skips) {
      steps.find((s) => r.ms / 1000 >= s.from && r.ms / 1000 < s.to).n++;
      const k = trackKey(r), l = len.get(k);
      if (!l || l.n < 3 || l.max < 90_000) continue;
      const share = r.ms / l.max;
      if (share < 0.75 || share > 0.97) continue;
      let e = almost.get(k);
      if (!e) almost.set(k, (e = { key: k, name: r.track, artist: r.artist, album: r.album, n: 0, left: 0 }));
      e.n++; e.left += l.max - r.ms;
    }
    const list = [...almost.values()].filter((e) => e.n >= minAlmost);
    for (const e of list) e.left = e.left / e.n;
    list.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
    return { count: skips.length, medianMs: median(skips.map((r) => r.ms)), steps, almost: list };
  }

  // ─── ALBUM: CAŁOŚĆ CZY SINGLE

  /**
   * Czy album leci w całości, czy wracasz do paru utworów. Całościowy odsłuch = ciąg utworów z jednego albumu
   * (przerwy do 30 min), w którym poleciały co najmniej 4 różne i co najmniej 60% tych, które z niego znasz.
   * kind: 'whole' (≥ 40% czasu w takich ciągach), 'few' (≥ 65% odtworzeń to dwa utwory), 'mix' (reszta).
   */
  function albumHabits(rows, { minPlays = 12, minTracks = 4 } = {}) {
    const key = (r) => A.keyOf('album', r);
    const map = new Map();
    for (const r of rows) {
      if (!isPlay(r) || !r.album) continue;
      const k = key(r);
      let e = map.get(k);
      if (!e) map.set(k, (e = { key: k, name: r.album, artist: r.artist, album: r.album, ms: 0, plays: 0, tracks: new Map(), runs: 0, runMs: 0 }));
      e.ms += r.ms; e.plays++;
      const tk = trackKey(r);
      const t = e.tracks.get(tk);
      if (t) t.plays++; else e.tracks.set(tk, { key: tk, name: r.track, plays: 1 });
    }
    let run = null;
    const close = () => {
      if (!run) return;
      const e = map.get(run.k);
      if (run.set.size >= Math.max(4, Math.ceil(e.tracks.size * 0.6))) { e.runs++; e.runMs += run.ms; }
      run = null;
    };
    for (const r of rows) {
      if (!isPlay(r)) continue;
      const k = r.album ? key(r) : '';
      if (!run || run.k !== k || r.t - run.t > r.ms + 30 * 60_000) { close(); if (k) run = { k, set: new Set(), ms: 0, t: r.t }; }
      if (run) { run.set.add(trackKey(r)); run.ms += r.ms; run.t = r.t; }
    }
    close();
    const out = [];
    for (const e of map.values()) {
      if (e.plays < minPlays || e.tracks.size < minTracks) continue;
      const top = [...e.tracks.values()].sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name));
      const wholeShare = e.runMs / e.ms;
      const topShare = (top[0].plays + top[1].plays) / e.plays;
      const kind = wholeShare >= 0.4 ? 'whole' : topShare >= 0.65 ? 'few' : 'mix';
      out.push({ key: e.key, name: e.name, artist: e.artist, album: e.album, ms: e.ms, plays: e.plays, known: e.tracks.size, runs: e.runs, wholeShare, topShare, top: top.slice(0, 2), kind });
    }
    return out.sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name));
  }

  // ─── WYJAZDY

  /**
   * Wyjazdy z kraju połączenia. Dom = kraj z największą liczbą minut w danym roku. Wyjazd = kolejne odsłuchy
   * z tego samego obcego kraju; krótki powrót „do domu” (do 36 h, np. VPN) nie przerywa wyjazdu.
   * Zostają te z co najmniej 2 dniami słuchania i 8 odtworzeniami. Od najnowszego.
   */
  function trips(rows, { minDays = 2, minPlays = 8, gapH = 36 } = {}) {
    const known = rows.filter((r) => r.cc && r.cc !== 'ZZ');
    if (!known.length) return { known: 0, list: [] };
    const perYear = new Map();
    for (const r of known) {
      const y = new Date(r.t).getFullYear();
      let m = perYear.get(y);
      if (!m) perYear.set(y, (m = new Map()));
      m.set(r.cc, (m.get(r.cc) || 0) + r.ms);
    }
    const home = new Map([...perYear].map(([y, m]) => [y, [...m].sort((a, b) => b[1] - a[1])[0][0]]));
    const open = new Map(); // kraj -> trwający wyjazd
    const all = [];
    for (const r of known) {
      if (r.cc === home.get(new Date(r.t).getFullYear())) continue;
      let c = open.get(r.cc);
      // Dłuższa cisza za granicą to nadal ten sam wyjazd, o ile w tym czasie nie słuchano nigdzie indziej.
      if (c && r.t - c.to > gapH * 3_600_000) {
        const last = c.to;
        const between = known.slice(lower(known, last + 1), lower(known, r.t)).length;
        if (between || r.t - last > 5 * DAY_MS) c = null;
      }
      if (!c) { c = { cc: r.cc, from: r.t, to: r.t, rows: [] }; open.set(r.cc, c); all.push(c); }
      c.to = r.t;
      c.rows.push(r);
    }
    const list = [];
    for (const c of all) {
      const days = new Set(c.rows.filter(isPlay).map((r) => A.bucketStart(r.t, 'day')));
      const plays = c.rows.filter(isPlay).length;
      if (days.size < minDays || plays < minPlays) continue;
      list.push({
        cc: c.cc, from: c.from, to: c.to, plays, ms: c.rows.reduce((a, r) => a + r.ms, 0),
        artist: A.top(c.rows, 'artist', { limit: 1 })[0], tracks: A.top(c.rows, 'track', { sortBy: 'plays', limit: 5 })
      });
    }
    return { known: known.length, list: list.sort((a, b) => b.from - a.from) };
  }
  function lower(rows, t) { let lo = 0, hi = rows.length; while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m].t < t) lo = m + 1; else hi = m; } return lo; }

  // ─── ZWROTY AKCJI W WYŚCIGU

  /**
   * Zmiany lidera w danych z raceFrames. Nowy lider liczy się, gdy utrzyma się co najmniej `hold` klatek,
   * a pierwsze `skip` klatek pomijamy (na starcie każdy chwilę prowadzi).
   */
  function raceTurns(data, { hold = 4, skip = 8 } = {}) {
    const n = data.times.length;
    const leader = [];
    for (let i = 0; i < n; i++) {
      let best = null, v = 0;
      for (const a of data.artists) if (a.values[i] > v) { v = a.values[i]; best = a; }
      leader.push(best);
    }
    const out = [];
    let cur = leader[Math.min(skip, n - 1)];
    for (let i = skip + 1; i < n; i++) {
      if (!leader[i] || leader[i] === cur) continue;
      let k = i;
      while (k < n && leader[k] === leader[i]) k++;
      if (k - i >= hold || k === n) { out.push({ i, t: data.times[i], name: leader[i].name, prev: cur.name }); cur = leader[i]; }
      i = k - 1;
    }
    return out;
  }

  // ─── MUZYCZNY SWAT

  /**
   * Co `from` może polecić `to`: utwory często grane przez jedną osobę, których druga nigdy nie włączyła,
   * choć słucha tego samego wykonawcy. Najwyżej `perArtist` na wykonawcę, żeby lista była różnorodna.
   */
  function matchmaker(from, to, { minPlays = 5, minArtistPlays = 5, perArtist = 2, limit = 20 } = {}) {
    const known = new Set();
    const artists = new Map();
    for (const r of to) { known.add(trackKey(r)); if (isPlay(r)) artists.set(r.artist, (artists.get(r.artist) || 0) + 1); }
    const list = A.top(from, 'track', { sortBy: 'plays', limit: 0 })
      .filter((t) => t.plays >= minPlays && !known.has(t.key) && (artists.get(t.artist) || 0) >= minArtistPlays)
      .map((t) => ({ ...t, theirPlays: artists.get(t.artist) }));
    list.sort((a, b) => b.plays * Math.log2(b.theirPlays + 1) - a.plays * Math.log2(a.theirPlays + 1) || a.name.localeCompare(b.name));
    const used = new Map();
    const out = [];
    for (const t of list) {
      const n = used.get(t.artist) || 0;
      if (n >= perArtist) continue;
      used.set(t.artist, n + 1);
      out.push(t);
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * Wspólna playlista: ok. połowa to utwory, które grają obie osoby, reszta po równo polecenia w obie strony.
   * Najwyżej `perArtist` utwory jednego wykonawcy. from: 'both' | 'a' | 'b' (czyje to jest).
   */
  function sharedPlaylist(a, b, { limit = 25, perArtist = 2 } = {}) {
    const other = new Map(A.top(b, 'track', { sortBy: 'plays', limit: 0 }).map((t) => [t.key, t]));
    const both = A.top(a, 'track', { sortBy: 'plays', limit: 0 })
      .filter((t) => t.plays >= 2 && other.has(t.key) && other.get(t.key).plays >= 2)
      .map((t) => ({ t, w: Math.min(t.plays, other.get(t.key).plays) }))
      .sort((x, y) => y.w - x.w || x.t.name.localeCompare(y.t.name)).map((x) => x.t);
    const lists = { both, a: matchmaker(a, b, { limit: 100 }), b: matchmaker(b, a, { limit: 100 }) };
    const used = new Map(), taken = new Set(), out = [], at = { both: 0, a: 0, b: 0 };
    const take = (from) => {
      for (const list = lists[from]; at[from] < list.length;) {
        const t = list[at[from]++];
        const n = used.get(t.artist) || 0;
        if (n >= perArtist || taken.has(t.key)) continue;
        used.set(t.artist, n + 1); taken.add(t.key); out.push({ ...t, from });
        return true;
      }
      return false;
    };
    const half = Math.ceil(limit / 2);
    while (out.length < half && take('both'));
    // Polecenia na zmianę; gdy którejś strony zabraknie, dopełniają pozostałe listy.
    const turn = ['a', 'b'];
    let i = 0, miss = 0;
    while (out.length < limit && miss < 2) {
      if (take(turn[i++ % 2])) miss = 0; else miss++;
    }
    while (out.length < limit && take('both'));
    return out;
  }
  /**
   * Stan danych i połączeń: eksport, automat, odtwarzanie, kopia na GitHubie.
   * level: 'ok' | 'warn' | 'bad'; action = nazwa przycisku naprawy (null, gdy nic nie trzeba robić).
   */
  function dataStatus({ now, lastExport = 0, importedAt = 0, account = null, tokenDays = null, lifetime = 182, player = false, cloudToken = 'none' }) {
    const day = 86_400_000, out = [];
    const add = (id, level, text, action = null) => out.push({ id, level, text, action });
    const date = (t) => new Date(t).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' });
    if (!lastExport) add('export', 'bad', 'Nie ma jeszcze eksportu ze Spotify.', 'Dodaj eksport');
    else if (now - lastExport > 180 * day) add('export', 'warn', `Sięga do ${date(lastExport)}, czyli ponad pół roku wstecz.`, 'Dodaj nowszy');
    else add('export', 'ok', `Sięga do ${date(lastExport)}.`);

    const sync = account && account.lastSync ? Date.parse(account.lastSync) : 0;
    const until = account && account.connectedAt ? date(Date.parse(account.connectedAt) + lifetime * day) : '';
    if (!account || !account.connectedAt) add('auto', 'warn', 'Niepodłączony, więc nowe odsłuchy nie dociągają się same.', 'Włącz automat');
    else if (account.error === 'invalid_grant' || (tokenDays !== null && tokenDays >= lifetime)) add('auto', 'bad', 'Logowanie do Spotify wygasło.', 'Zaloguj ponownie');
    else if (account.error) add('auto', 'bad', `Ostatnia synchronizacja się nie udała: ${account.error}`, 'Sprawdź');
    else if (sync && now - sync > 6 * 3_600_000) add('auto', 'bad', `Nie synchronizował się od ${Math.floor((now - sync) / 3_600_000)} godz.`, 'Sprawdź');
    else if (tokenDays !== null && tokenDays > lifetime - 14) add('auto', 'warn', `Logowanie wygasa ${until}.`, 'Odnów');
    else add('auto', 'ok', `${sync ? `Ostatnio ${Math.max(0, Math.round((now - sync) / 60_000))} min temu` : 'Podłączony'}. Logowanie ważne do ${until}.`);

    if (player) add('player', 'ok', 'Połączone: możesz robić playlisty i grać na urządzeniu.');
    else add('player', 'warn', 'Niepołączone, więc nie ma playlist ani grania na urządzeniu.', 'Połącz');

    const copy = account && account.export ? account.export.importedAt : 0;
    if (cloudToken === 'bad') add('cloud', 'bad', 'GitHub nie przyjmuje zapisanego tokenu.', 'Wklej nowy');
    else if (!copy) add('cloud', 'warn', 'Nie ma kopii, eksport jest tylko na tym urządzeniu.', lastExport ? 'Zapisz' : null);
    else if (importedAt > copy + 1000) add('cloud', 'warn', `Kopia z ${date(copy)} jest starsza niż eksport tutaj.`, 'Zapisz');
    else add('cloud', 'ok', `Kopia z ${date(copy)}${cloudToken === 'ok' ? ', token działa' : ''}.`);
    return out;
  }
  /** Wspólni wykonawcy i kto odkrył ich pierwszy (tylko tacy, których obie osoby naprawdę słuchają). */
  function whoWasFirst(a, b, { minPlays = 5, limit = 10 } = {}) {
    const stat = (rows) => { const m = new Map(); for (const r of rows) { if (!isPlay(r)) continue; const e = m.get(r.artist); if (e) e.n++; else m.set(r.artist, { n: 1, t: r.t }); } return m; };
    const ma = stat(a), mb = stat(b);
    const list = [];
    for (const [name, x] of ma) {
      const y = mb.get(name);
      if (!y || x.n < minPlays || y.n < minPlays) continue;
      // Kto miał wykonawcę od początku swoich danych, mógł znać go wcześniej: takiego porównania nie rozstrzygamy.
      const late = x.t <= y.t ? y.t - b[0].t : x.t - a[0].t;
      if (late < 30 * DAY_MS) continue;
      list.push({ name, a: x.t, b: y.t, first: x.t <= y.t ? 'a' : 'b', days: Math.round(Math.abs(x.t - y.t) / DAY_MS), weight: Math.min(x.n, y.n) });
    }
    list.sort((p, q) => q.weight - p.weight || p.name.localeCompare(q.name));
    return { a: list.filter((x) => x.first === 'a').length, b: list.filter((x) => x.first === 'b').length, list: limit ? list.slice(0, limit) : list };
  }

  // ─── BIAŁE PLAMY

  /** Tytuł bez wersji, gości i znaków: „Hit (feat. X) - Remastered 2011” = „hit”. */
  function baseTitle(s) {
    const cut = String(s || '').replace(/\s*[([](?:feat|ft|with|prod|remaster|deluxe|bonus|explicit|radio edit|album version)[^)\]]*[)\]]/gi, '')
      .replace(/\s+-\s+(?:remaster\w*|\d{4} remaster\w*|bonus|deluxe|radio edit|single version|album version|explicit|feat|ft)\b.*$/i, '')
      .replace(/\s+(?:feat|ft)\.?\s.*$/i, '');
    const norm = (x) => x.toLowerCase().replace(/ł/g, 'l').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return norm(cut) || norm(String(s || ''));
  }

  /** Albumy warte sprawdzenia: ulubione (wg czasu), z których znasz co najmniej `minTracks` utworów. */
  function favouriteAlbums(rows, opts) {
    const steps = favouriteAlbumSteps(rows, opts);
    let s = steps.next();
    while (!s.done) s = steps.next();
    return s.value;
  }
  function* favouriteAlbumSteps(rows, { minTracks = 4, limit = 15 } = {}) {
    const known = new Map();
    let done = 0;
    for (const r of rows) { if (++done % 8000 === 0) yield; if (!r.album || !isPlay(r)) continue; const k = A.keyOf('album', r); let s = known.get(k); if (!s) known.set(k, (s = new Set())); s.add(baseTitle(r.track)); }
    return A.top(rows, 'album', { limit: 0 }).filter((a) => a.album && (known.get(a.key) || { size: 0 }).size >= minTracks).slice(0, limit);
  }

  /**
   * Utwory z albumu, których nie ma nigdzie w historii tego wykonawcy (także na innym wydaniu ani jako singiel).
   * titles = pełna lista utworów albumu.
   */
  function missingTracks(rows, artist, titles) {
    const heard = new Set();
    for (const r of rows) if (r.artist === artist) heard.add(baseTitle(r.track));
    const seen = new Set();
    const all = titles.filter((t) => { const b = baseTitle(t); if (seen.has(b)) return false; seen.add(b); return true; });
    return { total: all.length, missing: all.filter((t) => !heard.has(baseTitle(t))) };
  }

  /**
   * „Co po czym”: utwory włączane zaraz po danym (przerwa do gap ms). Przewinięcia pomijamy, powtórki tego samego
   * utworu liczymy osobno (again). total = ile razy cokolwiek po nim poleciało. Czas wiersza to koniec odsłuchu.
   */
  function playedAfter(rows, key, { limit = 3, minTimes = 2, gap = 10 * 60_000 } = {}) {
    const next = new Map();
    let total = 0, again = 0;
    for (let i = 0; i < rows.length; i++) {
      if (!isPlay(rows[i]) || A.trackKey(rows[i]) !== key) continue;
      let j = i + 1;
      while (j < rows.length && !isPlay(rows[j])) j++;
      const r = rows[j];
      if (!r || r.t - r.ms - rows[i].t > gap) continue;
      total++;
      const k = A.trackKey(r);
      if (k === key) { again++; continue; }
      const e = next.get(k);
      if (e) e.times++; else next.set(k, { key: k, name: r.track, artist: r.artist, album: r.album, uri: r.uri, times: 1 });
    }
    const list = [...next.values()].filter((e) => e.times >= minTimes).sort((a, b) => b.times - a.times || (a.name < b.name ? -1 : 1)).slice(0, limit);
    return { total, again, list };
  }

  const API = { dataStatus, sharedPlaylist, favouriteAlbumSteps, playedAfter, calibrateLive, keptDiscoveries, lifeCurve, typicalHitLife, skipMoments, albumHabits, trips, raceTurns, matchmaker, whoWasFirst, baseTitle, favouriteAlbums, missingTracks };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.SpotiInsights = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
