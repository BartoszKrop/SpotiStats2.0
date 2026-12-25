/*
 * SpotiStats — logika strony.
 *  • import .zip / .json z eksportu Spotify (JSZip)
 *  • zapis w IndexedDB (dane zostają między wizytami)
 *  • topki, wykresy w czasie, widok wykonawcy
 * Zwykły skrypt (nie moduł), żeby działało też z file://.
 */
(function () {
  'use strict';

  const A = window.SpotiAnalytics;
  const C = window.SpotiCharts;
  const I = window.SpotiInsights;

  const IDB_NAME = 'SpotiStats';
  const IDB_VERSION = 2;
  const IDB_STORE = 'history';
  const PREFS_KEY = 'ss_prefs';
  const PROFILE_KEY = 'ss_profile'; // zalogowane konto (wybór na ekranie „Kto słucha?”)
  /** Konto nr 1 zostaje pod starym kluczem, żeby nie zgubić wczytanego już eksportu. */
  const idbKey = (slot) => (slot === 1 ? 'me' : `konto-${slot}`);
  const SPOTIFY_GREEN = '#1ed760';

  // Kolejność kolorów serii (paleta na ciemne tło, sprawdzona pod kątem daltonizmu).
  const SERIES_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
  const MAX_VISIBLE = SERIES_COLORS.length;
  const DEFAULT_VISIBLE = 5;

  const MONTHS_SHORT = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

  // ─────────────────────────────────────────────────────── STAN
  const state = {
    rows: [],
    exportRows: [],
    liveRows: [],
    liveStatus: null,
    liveAdded: 0,
    meta: null,
    range: '28d',
    tab: 'home', // zakładka dolnego menu: home | discover | habits | time | friends
    customFrom: '', // własny zakres: daty RRRR-MM-DD (lokalnie)
    customTo: '',
    year: null,
    sortBy: 'ms',
    topKind: 'artist',
    topUnit: null, // null = automatycznie
    visible: new Map(), // key -> kolor (dla wykresu top 10)
    visibleFor: '',
    artist: '',
    artistSpan: 'range', // wykres wykonawcy domyślnie trzyma się wybranego okresu
    artistUnit: null,
    artistMore: false, // karta wykonawcy: 10 utworów albo wszystkie
    recordsKind: 'artist',
    keptYear: null, // „Co zostało z odkryć”: wybrany rok
    taTab: 'artists', // zakładka Top: wykonawcy / utwory / albumy
    discoverKind: 'artist',
    listLevel: {}, // które „Pokaż więcej” rozwinięto: nazwa listy -> stopień z listSteps()
    skipKind: 'track',
    saveWarning: '',
    importNote: '',
    cloudMsg: null, // { text, warn } — komunikat o zapisie na GitHubie
    cloudBusy: false,
    playerMsg: null, // { text, warn } — komunikat w panelu „Odtwarzanie Spotify”
    playerBusy: false,
    playerWho: null, // { display_name } konta zalogowanego do odtwarzania
    playerDevices: null, // z /me/player/devices, null = jeszcze nie pobrano
    topSmooth: 'avg', // 'avg' = średnia ruchoma (domyślnie), 'exact' = dokładnie
    topWindow: null, // długość okna średniej w okresach; null = domyślna dla jednostki
    recentCount: 0, // 0 = tyle, ile na start (telefon 3, komputer 10)
    timeView: 'trend', // zakładka „W czasie”: 'trend' = ranking, 'compare' = dwa okresy
    raceMode: 'total', // Wyścig: 'total' = od początku, 'year' i 'half' = z ostatnich 12 i 6 miesięcy
    raceKind: 'artist', // kto się ściga: 'artist', 'track' albo 'album'
    topMode: 'ms', // Ranking w czasie: 'ms' = minuty, 'rank' = pozycja w rankingu
    compare: [], // dodatkowi wykonawcy na wykresie w karcie wykonawcy
    compareHidden: new Set(), // null = automatycznie (tygodnie do roku, dłużej miesiące)
    slot: 1,
    profile: null, // zalogowane konto; null = pokaż ekran wyboru
    accounts: null, // z konta.json (null = jeszcze nie wczytane / brak sieci)
    liveCache: new Map(), // slot -> znormalizowane wiersze z automatu
    images: new Map(), // nazwa wykonawcy małymi literami -> url zdjęcia (z automatu)
    music: { albumy: {}, wykonawcy: {} }, // lata wydania i gatunki (muzyka.json)
    covers: new Map(), // „wykonawca|album” małymi literami -> url okładki
    item: null, // otwarta karta utworu/albumu: { kind, key }
    itemUnit: null,
    friend: null, // konto znajomego do porównania
    friendRows: new Map(), // slot -> wiersze znajomego (albo Promise w trakcie wczytywania)
    imagesReady: new Set() // adresy zdjęć już wczytanych (tylko te pokazujemy — bez migania)
  };

  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      for (const k of ['range', 'year', 'sortBy', 'topKind', 'artist', 'slot', 'topMode', 'topSmooth', 'topWindow', 'customFrom', 'customTo', 'timeView']) if (p[k] != null) state[k] = p[k];
      const prof = Number(localStorage.getItem(PROFILE_KEY));
      state.profile = prof >= 1 && prof <= 5 ? prof : null;
      const q = Number(new URLSearchParams(location.search).get('konto'));
      if (q >= 1 && q <= 5) { state.profile = q; localStorage.setItem(PROFILE_KEY, String(q)); }
      if (state.profile) state.slot = state.profile;
    } catch { /* brak dostępu do localStorage — trudno */ }
  }
  function savePrefs() {
    try {
      const { range, year, sortBy, topKind, artist, artistSpan, slot, topMode, topSmooth, topWindow, customFrom, customTo, timeView } = state;
      localStorage.setItem(PREFS_KEY, JSON.stringify({ range, year, sortBy, topKind, artist, artistSpan, slot, topMode, topSmooth, topWindow, customFrom, customTo, timeView }));
    } catch { /* ignoruj */ }
  }

  // ─────────────────────────────────────────────────────── INDEXEDDB
  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idb(mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, mode);
      const req = fn(tx.objectStore(IDB_STORE));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  const saveData = (slot, data) => idb('readwrite', (s) => s.put(data, idbKey(slot)));
  const loadData = (slot) => idb('readonly', (s) => s.get(idbKey(slot)));
  const clearData = (slot) => idb('readwrite', (s) => s.delete(idbKey(slot)));

  // ─────────────────────────────────────────────────────── IMPORT
  async function readFiles(fileList) {
    const files = [];
    const errors = [];
    for (const file of fileList) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.zip')) {
        if (typeof JSZip === 'undefined') { errors.push(`${file.name}: brak obsługi ZIP (nie wczytano jszip.min.js)`); continue; }
        let zip;
        try { zip = await JSZip.loadAsync(file); } catch { errors.push(`${file.name}: nie da się otworzyć archiwum ZIP`); continue; }
        for (const entry of Object.values(zip.files)) {
          if (entry.dir || A.classifyFile(entry.name) === 'skip') continue;
          try { files.push({ name: entry.name, data: JSON.parse(await entry.async('text')) }); }
          catch { errors.push(`${entry.name}: uszkodzony JSON`); }
        }
      } else if (lower.endsWith('.json')) {
        try { files.push({ name: file.name, data: JSON.parse(await file.text()) }); }
        catch { errors.push(`${file.name}: uszkodzony JSON`); }
      } else {
        errors.push(`${file.name}: nieobsługiwany typ pliku`);
      }
    }
    return { files, errors };
  }

  async function handleImport(fileList) {
    if (!fileList || !fileList.length) return;
    const status = document.getElementById('import-status');
    status.textContent = 'Wczytuję pliki…';
    status.classList.remove('import-status--error');
    try {
      const { files, errors } = await readFiles([...fileList]);
      const { rows, report } = A.combineFiles(files);
      if (!rows.length) {
        status.classList.add('import-status--error');
        status.textContent = report.format === 'none'
          ? 'Nie znalazłem plików z historią słuchania (Streaming_History_Audio_*.json albo StreamingHistory_music_*.json). Sprawdź, czy to eksport „Rozszerzonej historii strumieniowania”.'
          : 'W plikach nie ma żadnych odsłuchów muzyki.';
        if (errors.length) status.textContent += ` Błędy: ${errors.join('; ')}`;
        return;
      }
      // Nowszy eksport dokłada się do wcześniejszych danych (bez dublowania) — nie trzeba trzymać starych plików.
      const prev = state.exportRows.length && !(state.meta && state.meta.demo) ? state.exportRows : null;
      const finalRows = prev ? A.mergeRows(prev, rows) : rows;
      const added = prev ? finalRows.length - prev.length : 0;
      const enriched = prev ? finalRows.enriched || 0 : 0;
      if (prev && !added && !enriched) {
        status.textContent = '';
        setCloudMsg('Ten eksport nie zawiera nic nowego — dotychczasowe dane zostały bez zmian.');
        return;
      }
      state.importNote = prev ? `Dołączono ${nf.format(added)} nowych odsłuchów do wcześniejszych (razem ${nf.format(finalRows.length)}).${enriched ? ` Uzupełniono ${nf.format(enriched)} odsłuchów o dane z eksportu (przewinięcia, urządzenie).` : ''}` : '';
      const meta = { ...report, errors, importedAt: Date.now(), ...(prev ? { merged: true, added } : {}) };
      setData(finalRows, meta);
      status.textContent = '';
      state.saveWarning = '';
      if (state.importNote) setCloudMsg(state.importNote);
      try {
        await saveData(state.slot, { rows: finalRows, meta });
        // Sprawdzamy, czy przeglądarka faktycznie zapamiętała dane (okienka innych aplikacji potrafią je gubić).
        const back = await loadData(state.slot);
        if (!back || !back.rows || back.rows.length !== finalRows.length) throw new Error('niezapisane');
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      } catch {
        state.saveWarning = 'Ta przeglądarka nie zapamiętała wgranego eksportu, więc po zamknięciu strony trzeba będzie go wgrać ponownie. Otwórz stronę w Safari/Chrome (nie z okienka innej aplikacji) i wgraj plik jeszcze raz.';
      }
      render();
      if (getToken() && !state.saveWarning) cloudSend();
    } catch (err) {
      status.classList.add('import-status--error');
      status.textContent = `Błąd: ${err.message}`;
    }
  }

  // ─────────────────────────────────────────────────────── ANIMACJE
  const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Podpis danych — animujemy wejście tylko gdy się zmienił (nie przy przerysowaniu po zdjęciach czy obrocie). */
  const dataSig = () => `${state.slot}|${state.range}|${state.customFrom}|${state.customTo}|${state.year}|${state.sortBy}|${state.meta && state.meta.demo ? 'demo' : ''}`;
  function enter(el, sig) {
    if (!el || el.dataset.sig === sig) return;
    const first = el.dataset.sig == null;
    el.dataset.sig = sig;
    if (reduceMotion() || first && !state.rows.length) return;
    el.classList.remove('is-entering');
    void el.offsetWidth; // restart animacji
    el.classList.add('is-entering');
    // Zdjęcie się doczyta → lista przerysuje się — wtedy już bez ponownej animacji.
    clearTimeout(el._enterTimer);
    el._enterTimer = setTimeout(() => el.classList.remove('is-entering'), 900);
  }
  /** Liczby w kafelkach „dobiegają” do nowej wartości. */
  const kpiPrev = new Map();
  function countUp(root) {
    root.querySelectorAll('[data-count]').forEach((el) => {
      const to = Number(el.dataset.count);
      const key = el.dataset.key;
      const fromV = kpiPrev.has(key) ? kpiPrev.get(key) : to;
      kpiPrev.set(key, to);
      const suffix = el.dataset.suffix || '';
      if (fromV === to || reduceMotion()) { el.textContent = nf.format(to) + suffix; return; }
      const t0 = performance.now();
      const dur = 550;
      const step = (now) => {
        if (!el.isConnected) return;
        const p = Math.min(1, (now - t0) / dur);
        const e = 1 - Math.pow(1 - p, 3);
        el.textContent = nf.format(Math.round(fromV + (to - fromV) * e)) + suffix;
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  // ─────────────────────────────────────────────────────── FORMATOWANIE
  const nf = new Intl.NumberFormat('pl-PL');
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const minutes = (ms) => Math.round(ms / 60_000);
  function fmtDate(ms) {
    const d = new Date(ms);
    return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  }
  function fmtSpan(from, to) {
    const a = new Date(from), b = new Date(to - 1);
    if (a.getFullYear() === b.getFullYear()) {
      const left = a.getMonth() === b.getMonth() ? `${a.getDate()}` : `${a.getDate()} ${MONTHS_SHORT[a.getMonth()]}`;
      return `${left} – ${fmtDate(b.getTime())}`;
    }
    return `${fmtDate(from)} – ${fmtDate(b.getTime())}`;
  }

  // ─────────────────────────────────────────────────────── ZAKRES
  // Ten sam zakres = ta sama tablica, więc obliczenia (topki, podsumowania) liczą się tylko raz.
  const sliceMemo = new Map();
  let sliceMemoRows = null;
  function sliceOf(rows, from, to) {
    if (rows !== state.rows) return A.sliceRange(rows, from, to);
    if (sliceMemoRows !== rows) { sliceMemo.clear(); sliceMemoRows = rows; }
    const k = `${from}|${to}`;
    let sl = sliceMemo.get(k);
    if (!sl) {
      sl = A.sliceRange(rows, from, to);
      if (sliceMemo.size > 12) sliceMemo.clear();
      sliceMemo.set(k, sl);
    }
    return sl;
  }

  const pad2 = (n) => String(n).padStart(2, '0');
  const isoDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  const parseDay = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : NaN; };
  /** Walidacja własnego zakresu; zwraca komunikat błędu albo null. */
  function validateCustom(fromS, toS) {
    const f = parseDay(fromS), t = parseDay(toS);
    if (!Number.isFinite(f) || !Number.isFinite(t)) return 'Wybierz obie daty: „Od” i „Do”.';
    if (f > t) return 'Data „Od” nie może być późniejsza niż „Do”.';
    const today = parseDay(isoDay(Date.now()));
    if (f > today || t > today) return 'Daty nie mogą być z przyszłości.';
    if (f < new Date(2008, 0, 1).getTime()) return 'Wybierz datę po 2008 roku.';
    return null;
  }
  function customBounds() {
    if (validateCustom(state.customFrom, state.customTo)) return null;
    const t = parseDay(state.customTo);
    return { from: parseDay(state.customFrom), to: new Date(new Date(t).getFullYear(), new Date(t).getMonth(), new Date(t).getDate() + 1).getTime() };
  }

  function currentBounds() {
    const rows = state.rows;
    const anchor = rows[rows.length - 1].t;
    const c = customBounds();
    if (state.range === 'custom' && !c) state.range = '28d'; // zapisane daty są nieprawidłowe
    return A.rangeBounds(state.range, anchor, { year: state.year, first: A.bucketStart(rows[0].t, 'day'), from: c && c.from, to: c && c.to });
  }

  function allowedUnits(from, to) {
    const days = (to - from) / 86_400_000;
    return { day: days <= 400, week: days >= 14, month: days >= 60 };
  }
  function pickUnit(chosen, from, to) {
    const allowed = allowedUnits(from, to);
    if (chosen && allowed[chosen]) return chosen;
    return A.defaultUnit(from, to);
  }
  function syncSeg(id, attr, value, allowed) {
    document.querySelectorAll(`#${id} button`).forEach((b) => {
      b.classList.toggle('is-active', b.dataset[attr] === value);
      b.setAttribute('aria-pressed', String(b.dataset[attr] === value));
      if (allowed) b.disabled = !allowed[b.dataset[attr]];
    });
  }

  // ─────────────────────────────────────────────────────── AWATARY I KONTA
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
  /* Brakujące zdjęcia i okładki dociągane z publicznego API Deezera (tylko nazwy wykonawców/albumów). */
  const isDemo = () => !!(state.meta && state.meta.demo);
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
    return `<a class="listen-btn${text ? ' listen-btn--text' : ''} ${cls}" data-kind="${kind}"${playAttrs} href="${esc(spotifyUrlFor(kind, data))}" target="_blank" rel="noopener noreferrer" title="Posłuchaj na Spotify" aria-label="Posłuchaj na Spotify: ${esc(label)}" onclick="event.stopPropagation()">
      <svg class="ico" aria-hidden="true"><use href="#i-play"/></svg>${text ? '<span>Posłuchaj</span>' : ''}</a>`;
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

  function accountOf(slot) {
    return (state.accounts || []).find((a) => a.slot === slot) || { slot, name: null };
  }
  // ─────────────────────────────────────────────────────── PROFIL (nazwa, zdjęcie, tło)
  const profKey = (slot) => `ss_prof_${slot}`;
  function localProfile(slot) {
    try { return JSON.parse(localStorage.getItem(profKey(slot)) || 'null'); } catch { return null; }
  }
  /** Nowszy z dwóch: zapisany w tej przeglądarce albo pobrany z GitHuba. */
  function profileOf(slot) {
    const loc = localProfile(slot);
    const rem = accountOf(slot).profile || null;
    if (loc && (!rem || (loc.updatedAt || 0) >= (rem.updatedAt || 0))) return loc;
    return rem || {};
  }
  /** Awatar konta: własne zdjęcie albo kolorowe inicjały. */
  function accountAvatar(slot, name, cls = '') {
    const img = profileOf(slot).avatar;
    if (!img) return avatar(name, cls);
    return `<span class="avatar avatar--img ${cls}" aria-hidden="true"><img class="is-in" src="${esc(img)}" alt="" decoding="async" /></span>`;
  }

  function accountName(slot) {
    const a = accountOf(slot);
    const pn = profileOf(slot).name;
    if (pn) return pn;
    if (a.name) return a.name;
    if (a.connectedAt || a.export) return slot === 1 ? 'Ty' : `Konto ${slot}`;
    return slot === 1 ? 'Ty' : null;
  }
  function slotHasData(slot) {
    return Boolean(accountOf(slot).connectedAt || accountOf(slot).export) || slot === state.slot && state.exportRows.length > 0;
  }

  /** Pasek boczny / nagłówek: tylko zalogowana osoba; klik = zmiana konta (ekran „Kto słucha?”). */
  function renderAccounts() {
    const list = document.getElementById('account-list');
    const slot = state.slot;
    const name = accountName(slot) || `Nowa osoba`;
    const a = accountOf(slot);
    const sub = a.connectedAt ? (a.error ? 'automat: błąd' : 'automat działa') : a.export ? 'eksport na GitHubie' : state.exportRows.length ? 'eksport w tej przeglądarce' : 'brak danych';
    list.innerHTML = `<li><button type="button" class="account is-active" data-logout title="Zmień konto / wyloguj">
        ${accountName(slot) ? accountAvatar(slot, name, 'avatar--sm') : '<span class="avatar avatar--sm avatar--empty" aria-hidden="true">+</span>'}
        <span class="account-text"><span class="account-name">${esc(name)}</span><span class="account-sub">${sub}</span></span>
        <span class="account-switch" aria-hidden="true">Zmień</span>
      </button></li>`;
  }

  // ─────────────────────────────────────────────────────── KTO SŁUCHA? (wybór konta)
  let localSlots = new Set();
  async function scanLocalSlots() {
    const found = new Set();
    await Promise.all([1, 2, 3, 4, 5].map(async (n) => {
      try { const d = await loadData(n); if (d && d.rows && d.rows.length && !(d.meta && d.meta.demo)) found.add(n); } catch { /* brak IndexedDB */ }
    }));
    localSlots = found;
  }
  function whoSlots() {
    return [1, 2, 3, 4, 5].filter((n) => accountName(n) || localSlots.has(n) || n === 1);
  }
  function renderWho() {
    const el = document.getElementById('who');
    if (!el || el.classList.contains('hidden')) return;
    const slots = whoSlots();
    const free = [1, 2, 3, 4, 5].find((n) => !slots.includes(n));
    const people = slots.map((n) => {
      const name = accountName(n) || (n === 1 ? 'Ty' : `Konto ${n}`);
      const a = accountOf(n);
      const sub = a.connectedAt ? 'automat działa' : a.export || localSlots.has(n) ? 'eksport' : 'brak danych';
      return `<li><button type="button" class="who-card" data-login="${n}">${accountAvatar(n, name, 'avatar--who')}<span class="who-name">${esc(name)}</span><span class="who-sub">${sub}</span></button></li>`;
    });
    if (free) people.push(`<li><button type="button" class="who-card who-card--add" data-login="${free}"><span class="avatar avatar--who avatar--empty" aria-hidden="true">+</span><span class="who-name">Dodaj osobę</span><span class="who-sub">wolne miejsce ${free} z 5</span></button></li>`);
    document.getElementById('who-list').innerHTML = people.join('');
    document.getElementById('who-loading').classList.toggle('hidden', !state.booting);
  }
  function showWho() {
    closeMenu();
    closeDialog('data-panel');
    if (sheetOpen()) closeSheet(true);
    document.getElementById('who').classList.remove('hidden');
    document.body.classList.add('who-open');
    window.scrollTo(0, 0);
    renderWho();
    scanLocalSlots().then(renderWho);
  }
  function login(slot) {
    state.tab = 'home';
    state.profile = slot;
    try { localStorage.setItem(PROFILE_KEY, String(slot)); } catch { /* ignoruj */ }
    const who = document.getElementById('who');
    who.classList.add('is-leaving');
    setTimeout(() => { who.classList.add('hidden'); who.classList.remove('is-leaving'); document.body.classList.remove('who-open'); }, reduceMotion() ? 0 : 220);
    state.compare = [];
    setCloudMsg('');
    if (slot !== state.slot || !state.rows.length) loadSlot(slot); else render();
  }
  function logout() {
    state.profile = null;
    try { localStorage.removeItem(PROFILE_KEY); } catch { /* ignoruj */ }
    if (new URLSearchParams(location.search).has('konto')) history.replaceState(null, '', location.pathname);
    showWho();
  }

  // ─────────────────────────────────────────────────────── RENDER
  /** Eksport (z IndexedDB) + odsłuchy dociągnięte automatem, tylko te nowsze niż koniec eksportu. */
  function setData(rows, meta) {
    state.exportRows = rows;
    state.meta = meta;
    recombine();
  }

  function recombine() {
    const exp = state.exportRows;
    const exportEnd = exp.length ? exp[exp.length - 1].t : -Infinity;
    const live = state.liveCache.get(state.slot) || [];
    // Demo nie miesza się z prawdziwymi danymi.
    const extra = state.meta && state.meta.demo ? [] : I.calibrateLive(exp, live.filter((r) => r.t > exportEnd));
    state.liveAdded = extra.length;
    const rows = extra.length ? exp.concat(extra) : exp; // obie listy posortowane, a extra jest później
    state.rows = rows;
    const years = A.yearsIn(rows);
    if (!years.includes(state.year)) state.year = years[0];
    state.visibleFor = '';
    render();
    warmUp(rows);
  }

  function render() {
    const has = state.rows.length > 0;
    // Zanim dojdą dane z GitHuba, pokazujemy ładowanie — a nie ekran „wgraj plik”, który by tylko mignął.
    const loading = !has && (state.booting || state.cloudLoading === state.slot);
    document.getElementById('state-loading').classList.toggle('hidden', !loading);
    document.getElementById('loading-text').textContent = state.cloudLoading === state.slot ? 'Wczytuję eksport z GitHuba…' : 'Wczytuję Twoją historię…';
    document.getElementById('state-empty').classList.toggle('hidden', has || loading);
    document.getElementById('state-data').classList.toggle('hidden', !has);
    document.getElementById('topbar-actions').classList.toggle('hidden', !has);
    document.body.classList.toggle('has-data', has);
    renderAccounts();
    renderLiveBanner();
    renderCloud();
    // Bez danych nagłówek profilu tylko by powtarzał tytuł ekranu importu / ładowania.
    document.getElementById('hero').classList.toggle('hidden', !has);
    if (!has) { renderEmpty(); renderHero(null); return; }

    const m = state.meta || {};
    const parts = [`${nf.format(state.rows.length)} odsłuchów`];
    if (state.liveAdded) parts.push(`w tym ${nf.format(state.liveAdded)} z automatu${state.rows[state.rows.length - 1].est ? ' (minuty szacowane)' : ''}`);
    if (m.podcasts) parts.push(`${nf.format(m.podcasts)} podcastów pominiętych`);
    if (m.duplicates) parts.push(`${nf.format(m.duplicates)} duplikatów usuniętych`);
    if (m.importedAt && !m.demo) {
      const onGh = state.accounts && accountOf(state.slot).export && accountOf(state.slot).export.importedAt === m.importedAt;
      parts.push(m.fromCloud ? `eksport z GitHuba (wgrany ${fmtDate(m.importedAt)})`
        : `eksport zapisany w tej przeglądarce (wgrany ${fmtDate(m.importedAt)})${onGh ? ' i na GitHubie' : ', jeszcze nie na GitHubie'}`);
    }
    document.getElementById('data-info').textContent = parts.join(' · ');
    document.getElementById('data-info').title = m.usedFiles ? `Wczytane pliki:\n${m.usedFiles.join('\n')}` : '';

    syncRangeChips();
    document.querySelectorAll('.sort-group button').forEach((p) => {
      p.classList.toggle('is-active', p.dataset.sort === state.sortBy);
      p.setAttribute('aria-pressed', String(p.dataset.sort === state.sortBy));
    });
    syncSeg('ta-tabs', 'tab', state.taTab);
    document.getElementById('sec-top').dataset.tab = state.taTab;

    const { from, to } = currentBounds();
    const slice = sliceOf(state.rows, from, to);
    const lastTs = state.rows[state.rows.length - 1].t;
    let label = fmtSpan(from, to);
    // Dopisek tylko, gdy dane są nieświeże (np. sam eksport sprzed tygodni) — inaczej to szum.
    if (state.range !== 'year' && state.range !== 'all' && state.range !== 'custom' && Date.now() - lastTs > 2 * 86_400_000) label += ` · do ostatniego odsłuchu (${fmtDate(lastTs)})`;
    document.getElementById('range-label').textContent = label;

    renderTabShell();
    renderHero(A.summary(slice, from, to));
    TABS[state.tab].render(slice, from, to);
    renderArtist(from, to);
    if (state.item && sheetOpen() && state.sheetMode === 'item') renderItem();
    if (searchUi) searchUi.refresh(); // doczytane zdjęcia
  }

  // ─────────────────────────────────────────────────────── ZAKŁADKI (dolne menu / pasek boczny)
  // Rysuje się tylko otwarta zakładka: ukryte sekcje nie mają szerokości (wykresy), a telefon ma mniej do policzenia.
  const TABS = {
    home: { name: 'Przegląd', secs: ['sec-top', 'sec-records', 'sec-recent'], render: (s, f, t) => { if (recap) recap.syncMenu(); if (nowUi) nowUi.sync(); renderKpis(A.summary(s, f, t), s, f, t); renderTops(s); renderRecords(s, f, t); renderRecent(); } },
    discover: { name: 'Odkrycia', lead: 'Czego słuchasz i co nowego wpadło Ci w ucho', secs: ['sec-genres', 'sec-decades', 'sec-discover', 'sec-kept', 'sec-gaps', 'sec-obsess'], render: (s, f, t) => { musicUi.genres(s); musicUi.decades(s); renderDiscover(s, f, t); renderKept(); renderGaps(); renderObsess(s); } },
    habits: { name: 'Nawyki', lead: 'Jak, kiedy i gdzie słuchasz', secs: ['sec-when', 'sec-sessions', 'sec-cal', 'sec-habits', 'sec-albums', 'sec-trips'], render: (s) => { renderWhen(s); musicUi.sessions(s); if (daysUi) daysUi.renderCalendar(); renderHabits(s); renderAlbums(s); renderTrips(); } },
    time: { name: 'W czasie', lead: 'Jak zmienia się Twoja topka', secs: ['sec-race', 'sec-time'], render: (s, f, t) => { renderRace(); renderTime(s, f, t); } },
    friends: { name: 'Znajomi', lead: 'Co Was łączy i co możecie sobie polecić', secs: ['sec-friend'], render: (s, f, t) => renderFriend(s, f, t) }
  };
  const tabOf = (id) => Object.keys(TABS).find((k) => TABS[k].secs.includes(id));
  function renderTabShell() {
    const tab = TABS[state.tab];
    const home = state.tab === 'home';
    const off = getHidden();
    document.body.dataset.tab = state.tab;
    document.querySelectorAll('[data-go]').forEach((b) => {
      const on = b.dataset.go === state.tab;
      b.classList.toggle('is-active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    document.getElementById('hero').classList.toggle('hidden', !home);
    if (!home) document.getElementById('now-strip').classList.add('hidden');
    document.getElementById('kpi-row').classList.toggle('hidden', !home);
    document.getElementById('page-head').classList.toggle('hidden', home);
    document.getElementById('page-title').textContent = tab.name;
    document.getElementById('page-lead').textContent = tab.lead || '';
    for (const id of ORDER_DEFAULT) document.getElementById(id).classList.toggle('hidden', !tab.secs.includes(id) || off.has(id));
    document.getElementById('tab-empty').classList.toggle('hidden', tab.secs.some((id) => !off.has(id)));
  }
  const tabScroll = {};
  function goTab(id) {
    if (!TABS[id]) return;
    if (id === state.tab) { window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' }); return; }
    tabScroll[state.tab] = window.scrollY;
    state.tab = id;
    render();
    const box = document.getElementById('state-data');
    box.classList.remove('tab-in');
    void box.offsetWidth;
    box.classList.add('tab-in');
    window.scrollTo({ top: tabScroll[id] || 0, behavior: 'instant' });
  }
  function wireTabs() {
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) goTab(b.dataset.go); });
  }

  const RANGE_NAMES = { custom: 'w wybranym zakresie', '7d': 'w ostatnich 7 dniach', '28d': 'w ostatnich 28 dniach', '6m': 'w ostatnim półroczu', all: 'od początku' };

  function renderHero(sum) {
    const name = state.meta && state.meta.demo ? 'Dane przykładowe' : accountName(state.slot) || `Wolne miejsce ${state.slot}`;
    document.getElementById('hero-name').textContent = name;
    const demo = state.meta && state.meta.demo;
    const prof = demo ? {} : profileOf(state.slot);
    const av = prof.avatar
      ? `<button type="button" id="hero-avatar" class="avatar avatar--xl avatar--img hero-avatar-btn" data-edit-profile title="Edytuj profil"><img class="is-in" src="${esc(prof.avatar)}" alt="" /></button>`
      : `<button type="button" id="hero-avatar" class="avatar avatar--xl hero-avatar-btn" style="--h:${hueOf(name)}" data-edit-profile title="Edytuj profil">${esc(initials(name))}</button>`;
    const avEl = document.getElementById('hero-avatar');
    if (avEl.dataset.sig !== av) { avEl.outerHTML = av; document.getElementById('hero-avatar').dataset.sig = av; }
    // Tło: własne zdjęcie → zdjęcie Twojego nr 1 (rozmyte) → spokojny gradient.
    document.querySelector('.menu-item[data-edit-profile]').classList.toggle('hidden', Boolean(demo));
    const hero = document.getElementById('hero');
    let cover = prof.cover || '';
    let blurred = false;
    if (!cover && sum && state.rows.length) {
      const { from, to } = currentBounds();
      const topA = A.top(sliceOf(state.rows, from, to), 'artist', { sortBy: state.sortBy, limit: 1 })[0];
      const img = topA && (state.images.get(topA.name.toLowerCase()) || (art && !isDemo() ? art.artist(topA.name) : null));
      if (img) { cover = img; blurred = true; }
    }
    hero.classList.toggle('has-cover', Boolean(cover));
    hero.classList.toggle('cover-blur', blurred);
    const bg = hero.querySelector('.hero-bg');
    const want = cover ? `url("${cover.replace(/"/g, '%22')}")` : '';
    if (bg.dataset.src !== want) { bg.dataset.src = want; if (want) bg.style.setProperty('--cover', want); else bg.style.removeProperty('--cover'); }
    const when = state.range === 'year' ? `w ${state.year} roku` : RANGE_NAMES[state.range];
    document.getElementById('hero-sub').textContent = sum
      ? `${sum.ms < 5_400_000 ? `${nf.format(minutes(sum.ms))} min` : `${nf.format(Math.round(sum.ms / 3_600_000))} godz.`} muzyki ${when}`
      : 'Brak danych dla tego konta';
  }

  function renderKpis(s, slice, from, to) {
    // Zmiana względem poprzedniego okresu; bez niej, gdy historia tak daleko nie sięga.
    const pb = window.SpotiDays.previousBounds(state.rows, state.range, from, to);
    const prev = pb ? A.summary(sliceOf(state.rows, pb.from, pb.to), pb.from, pb.to) : null;
    const change = (n, before) => {
      if (!before) return '';
      const pct = Math.round(((n - before) / before) * 100);
      const text = pct > 999 ? '>999%' : `${nf.format(Math.abs(pct))}%`;
      return `<div class="kpi-delta ${pct > 0 ? 'is-up' : pct < 0 ? 'is-down' : ''}" title="Poprzednio: ${nf.format(before)}">${pct > 0 ? '▲ ' : pct < 0 ? '▼ ' : ''}${esc(text)}</div>`;
    };
    const num = (label, n) => `<div class="kpi-value" data-count="${n}" data-key="${label}">${nf.format(kpiPrev.has(label) ? kpiPrev.get(label) : n)}</div>`;
    const kpi = (label, n, key) => `<div class="kpi-card"><div class="kpi-label">${label}</div>${num(label, n)}${prev ? change(n, prev[key]) : ''}</div>`;
    const days = (to - from) / 86_400_000;
    const unit = days <= 62 ? 'day' : days <= 500 ? 'week' : 'month';
    const line = A.timeline(slice, from, to, unit, [{ key: 'ms', match: () => true }]).series[0].values;
    const max = Math.max(1, ...line);
    // Automat zna tylko długość utworu, więc jego minuty są szacowane (calibrateLive).
    const est = slice.some((r) => r.est);
    const row = document.getElementById('kpi-row');
    row.innerHTML = `<div class="kpi-card kpi-lead${est ? ' is-est' : ''}"${est ? ' title="Świeże odsłuchy z automatu nie mówią, ile utworu poleciało. Ich minuty szacujemy z Twojej typowej długości odsłuchu."' : ''}>
        <div><div class="kpi-label">Minuty</div>${num('Minuty', minutes(s.ms))}<div class="kpi-sub">śr. ${nf.format(Math.round(s.minutesPerDay))} min dziennie</div>${prev ? change(minutes(s.ms), minutes(prev.ms)) : ''}</div>
        <div class="kpi-spark" aria-hidden="true">${line.map((v) => `<i style="height:${Math.max(v ? 4 : 1.5, (v / max) * 100).toFixed(1)}%"></i>`).join('')}</div>
      </div>${kpi('Odtworzenia', s.plays, 'plays')}${kpi('Wykonawcy', s.artists, 'artists')}${kpi('Utwory', s.tracks, 'tracks')}${kpi('Albumy', s.albums, 'albums')}
      ${prev || est ? `<p class="kpi-note">${[prev ? `Zmiana względem okresu ${fmtSpan(pb.from, pb.to)}` : '', est ? '≈ minuty świeżych odsłuchów są szacowane' : ''].filter(Boolean).join(' · ')}</p>` : ''}`;
    countUp(row);
  }

  const valueOf = (it) => (state.sortBy === 'plays' ? `${nf.format(it.plays)} odtw.` : `${nf.format(minutes(it.ms))} min`);

  /** Druga z miar: odtworzenia przy sortowaniu po minutach i odwrotnie. */
  const otherValueOf = (it) => (state.sortBy === 'plays' ? `${nf.format(minutes(it.ms))} min` : `${nf.format(it.plays)} odtw.`);

  /** Pozycje z poprzedniego, równie długiego okresu (do strzałek ▲▼). Dla „cały czas” brak porównania. */
  function previousRanks(kind) {
    const { from, to } = currentBounds();
    const pb = window.SpotiDays.previousBounds(state.rows, state.range, from, to);
    if (!pb) return null;
    const prev = sliceOf(state.rows, pb.from, pb.to);
    if (!prev.length) return null;
    const map = new Map();
    A.top(prev, kind, { sortBy: state.sortBy, limit: 0 }).forEach((it, i) => map.set(it.key, i + 1));
    return map;
  }
  /** Zmiana pozycji względem poprzedniego okresu: ▲2, ▼1, „nowy”. */
  function delta(prev, it, i) {
    if (!prev) return '';
    const before = prev.get(it.key);
    if (before == null) return '<span class="delta delta--new" title="Nie było w poprzednim okresie">nowy</span>';
    const d = before - (i + 1);
    if (!d) return ''; // bez zmian: kreska przy każdej pozycji byłaby szumem
    return `<span class="delta ${d > 0 ? 'delta--up' : 'delta--down'}" title="Poprzednio miejsce ${before}">${d > 0 ? '▲' : '▼'}${Math.abs(d)}</span>`;
  }

  // ─────────────────────────────────────────────────────── „POKAŻ WIĘCEJ”
  const isPhone = () => window.matchMedia('(max-width: 900px)').matches;
  /** Ile pozycji pokazują kolejne stopnie listy. Na telefonie zaczynamy od 3, żeby strona była krótka. */
  function listSteps(list) {
    const phone = isPhone();
    if (list === 'top-artist') return phone ? [9, 27] : [9, 33]; // podium i pełne rzędy: po 3 na telefonie, po 6 na komputerze
    if (list === 'top-track') return phone ? [7, 25] : [10, 25];
    if (list === 'records') return phone ? [3, 5] : [5];
    if (list === 'compare') return phone ? [3, 10] : [10];
    if (['obsess', 'forgot', 'skip', 'kept', 'gone', 'alwhole', 'alfew', 'gaps', 'trips', 'swatA', 'swatB', 'first', 'frA', 'frT', 'sesLong', 'sesStart'].includes(list)) return phone ? [3, 10, 25] : [5, 25];
    if (list === 'genres') return phone ? [5, 20] : [8, 20];
    const last = list === 'discover' ? 40 : 25;
    return phone ? [3, 10, last] : [10, last];
  }
  const listLevel = (list) => Math.min(state.listLevel[list] || 0, listSteps(list).length - 1);
  const listLimit = (list) => listSteps(list)[listLevel(list)];
  function moreButtons(list, total) {
    const steps = listSteps(list);
    const level = listLevel(list);
    const btn = (dir, text) => `<button type="button" class="more-btn" data-list="${list}" data-dir="${dir}">${text}</button>`;
    const html = (level < steps.length - 1 && total > steps[level] ? btn('more', 'Pokaż więcej') : '')
      + (level > 0 && total > steps[0] ? btn('less', 'Pokaż mniej') : '');
    return html ? `<div class="more-wrap">${html}</div>` : '';
  }
  /** Rozwija lub zwija listę. Animują się tylko nowe wiersze; po zwinięciu wracamy do początku sekcji. */
  function resizeList(section, rerender, collapse) {
    const lists = () => [...section.querySelectorAll('ol, .artist-grid')];
    const before = lists().map((l) => l.children.length);
    rerender();
    if (collapse) {
      if (section.getBoundingClientRect().top < 0) section.scrollIntoView({ block: 'start' });
      return;
    }
    lists().forEach((l, i) => [...l.children].slice(before[i]).forEach((row, k) => {
      row.classList.add('is-added');
      row.style.setProperty('--d', `${Math.min(k, 8) * 25}ms`);
    }));
  }

  /** Lista w stylu tracklisty: numer, okładka, tytuł + wykonawca, wartość. */
  function trackList(items, kind, prev, subOf = (it) => it.artist) {
    if (!items.length) return '<p class="no-data">Brak odsłuchów w tym zakresie.</p>';
    return `<ol class="tracklist">${items.map((it, i) => {
      return `<li class="track-row" data-artist="${esc(it.artist)}" data-item="${kind}" data-key="${encodeURIComponent(it.key)}" tabindex="0" role="button" title="Szczegóły: ${esc(it.name)}">
        <span class="track-rank">${i + 1}${delta(prev, it, i)}</span>
        ${coverAvatar(kind === 'album' ? it.name : `${it.name} ${it.artist}`, it.artist, kind === 'album' ? it.name : it.album, 'avatar--cover', kind === 'album' ? '' : it.name)}
        <span class="track-text"><span class="track-name">${esc(it.name)}</span><span class="track-sub">${esc(subOf(it))}</span></span>
        <span class="track-val" title="${otherValueOf(it)}">${valueOf(it)}</span>
        ${listenLink(kind, { name: it.name, artist: it.artist, album: it.album, uri: it.uri })}
      </li>`;
    }).join('')}</ol>`;
  }

  function renderTops(slice) {
    const topOf = (kind) => {
      const all = A.top(slice, kind, { sortBy: state.sortBy, limit: 0 });
      return { items: all.slice(0, listLimit(`top-${kind}`)), more: moreButtons(`top-${kind}`, all.length) };
    };
    const artists = topOf('artist');
    const allTracks = A.top(slice, 'track', { sortBy: state.sortBy, limit: 0 });
    const { from, to } = currentBounds();
    const albums = topOf('album');
    musicUi.shelf(A.top(slice, 'album', { sortBy: state.sortBy, limit: 24 }), valueOf, state.sortBy);
    topUi.artists(artists.items, previousRanks('artist'), state.sortBy);
    document.getElementById('top-artists-more').innerHTML = artists.more;
    topUi.tracks(allTracks.slice(0, listLimit('top-track')), allTracks.length, previousRanks('track'), state.sortBy, slice, from, to);
    document.getElementById('top-albums').innerHTML = trackList(albums.items, 'album', previousRanks('album')) + albums.more;
    ['top-artists', 'top-tracks', 'top-albums'].forEach((id) => enter(document.getElementById(id), dataSig()));
  }

  // ─────────────────────────────────────────────────────── REKORDY
  /** Polska odmiana: plural(5, 'album', 'albumy', 'albumów'). */
  const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
  const plWeeks = (n) => `${nf.format(n)} ${n === 1 ? 'tydzień' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'tygodnie' : 'tygodni'}`;
  const fmtWeek = (ms) => `tydzień od ${fmtDate(ms)}`;
  let recordsCache = { rows: null, from: null, to: null, sortBy: null, data: {} };
  function recordsFor(kind, slice, from, to) {
    const c = recordsCache;
    if (c.rows !== state.rows || c.from !== from || c.to !== to || c.sortBy !== state.sortBy) recordsCache = { rows: state.rows, from, to, sortBy: state.sortBy, data: {} };
    return (recordsCache.data[kind] ||= A.records(slice, kind, { limit: 5, sortBy: state.sortBy }));
  }
  let lastRecordsArgs = null;
  function renderRecords(slice, from, to) {
    if (slice) lastRecordsArgs = [slice, from, to]; else if (lastRecordsArgs) [slice, from, to] = lastRecordsArgs; else return;
    document.querySelectorAll('#records-kind button').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.kind === state.recordsKind);
      b.setAttribute('aria-pressed', String(b.dataset.kind === state.recordsKind));
    });
    const kind = state.recordsKind;
    const r = recordsFor(kind, slice, from, to);
    const el = document.getElementById('records-body');
    if (!r.totalWeeks) { el.innerHTML = '<p class="no-data">Brak odsłuchów.</p>'; return; }
    const av = (it, cls) => (kind === 'artist' ? artistAvatar(it.name, cls) : coverAvatar(`${it.name} ${it.artist}`, it.artist, it.album, cls, it.name));
    const sub = (it) => (kind === 'track' ? `<span class="track-sub">${esc(it.artist)}</span>` : '');
    const itm = (it) => (kind === 'track' && it.key ? ` data-item="track" data-key="${encodeURIComponent(it.key)}"` : '');
    const hero = r.longest;
    let now = r.current;
    // Tydzień przełomu roku, który w większości należy już do następnego roku (jak w tygodniach ISO), pomijamy.
    const edge = A.bucketStart(to - 1, 'week');
    if (to <= Date.now() && to - edge < 4 * 86_400_000 && now && now.week === edge) {
      const c = recordsCache.data;
      c[`${kind}|cut`] ||= A.records(slice.filter((x) => x.t < edge), kind, { limit: 1, sortBy: state.sortBy });
      if (c[`${kind}|cut`].current) now = c[`${kind}|cut`].current;
    }
    // „W tym tygodniu” tylko gdy okres obejmuje dziś; dla przeszłego okresu (np. rok 2025) to ostatni tydzień tego okresu.
    let lastWeek = A.bucketStart(Math.min(to - 1, state.rows[state.rows.length - 1].t), 'week');
    if (lastWeek === edge && to - edge < 4 * 86_400_000 && to <= Date.now()) lastWeek = A.bucketStart(edge - 1, 'week');
    const thisWeek = A.bucketStart(Date.now(), 'week');
    const periodName = state.range === 'year' ? `${state.year} roku` : state.range === 'all' ? 'danych' : 'okresu';
    const nowLabel = !now ? '' : now.week === thisWeek && to > Date.now() ? 'Nr 1 w tym tygodniu'
      : now.week === lastWeek ? `Nr 1 w ostatnim tygodniu ${periodName}` : `Ostatni nr 1 ${state.range === 'year' ? `w ${state.year}` : 'w tym okresie'}`;
    const nowSub = now ? `${now.run > 1 ? `${plWeeks(now.run)} z rzędu · ` : ''}${state.sortBy === 'plays' ? `${nf.format(now.plays)} odtw.` : `${nf.format(minutes(now.ms))} min`} w tygodniu od ${fmtDate(now.week)}` : '';
    const same = now && now.key === hero.key && now.run === hero.weeks; // trwa właśnie najdłuższa seria
    const pic = (x) => (kind === 'track' ? coverAvatar(`${x.name} ${x.artist}`, x.artist, x.album || '', 'avatar--cover', x.name) : artistAvatar(x.name, 'avatar--cover avatar--round'));
    const leaders = r.leaders.slice(0, listLimit('records')).map((l, i) => `<li class="rec-row" data-artist="${esc(l.artist)}"${itm(l)} tabindex="0" role="button">
        <span class="track-rank">${i + 1}</span>${pic(l)}
        <span class="track-text"><span class="track-name">${esc(l.name)}</span><span class="track-sub">${kind === 'track' ? `${esc(l.artist)} · ` : ''}najdłużej ${l.longest} z rzędu</span></span>
        <span class="rec-val"><b>${plWeeks(l.weeks)}</b></span></li>`).join('');
    const peaks = r.peaks.slice(0, listLimit('records')).map((p, i) => `<li class="rec-row" data-artist="${esc(p.artist)}"${itm(p)} tabindex="0" role="button">
        <span class="track-rank">${i + 1}</span>${pic(p)}
        <span class="track-text"><span class="track-name">${esc(p.name)}</span><span class="track-sub">${kind === 'track' ? `${esc(p.artist)} · ` : ''}${fmtWeek(p.week)}</span></span>
        <span class="rec-val"><b>${state.sortBy === 'plays' ? `${nf.format(p.plays)} odtw.` : `${nf.format(minutes(p.ms))} min`}</b><small>${state.sortBy === 'plays' ? `${nf.format(minutes(p.ms))} min` : `${nf.format(p.plays)} odtw.`}</small></span></li>`).join('');
    el.innerHTML = `
      <div class="rec-heroes">
      ${now ? `<button type="button" class="rec-hero rec-hero--now" data-artist="${esc(now.artist)}"${itm(now)}>
        <span class="rec-hero__label"><svg class="ico ico--sm" aria-hidden="true"><use href="#i-crown"/></svg> ${nowLabel}</span>
        <span class="rec-hero__main">${av(now, 'avatar--lg')}<span><span class="rec-hero__name">${esc(now.name)}</span>
          ${kind === 'track' ? `<span class="rec-hero__sub">${esc(now.artist)}</span>` : ''}
          <span class="rec-hero__sub">${nowSub}</span>${same && now.run > 1 ? '<span class="rec-hero__sub">To najdłuższa seria na nr 1.</span>' : ''}</span></span>
      </button>` : ''}
      ${same ? '' : `<button type="button" class="rec-hero" data-artist="${esc(hero.artist)}"${itm(hero)}>
        <span class="rec-hero__label"><svg class="ico ico--sm" aria-hidden="true"><use href="#i-trophy"/></svg> Najdłuższa seria na nr 1</span>
        <span class="rec-hero__main">${av(hero, 'avatar--lg')}<span><span class="rec-hero__name">${esc(hero.name)}</span>
          <span class="rec-hero__val">${plWeeks(hero.weeks)} z rzędu</span>
          <span class="rec-hero__sub">od ${fmtDate(hero.from)}</span></span></span>
      </button>`}
      </div>
      <div class="rec-col"><h3 class="sub-title">Najwięcej tygodni na nr 1</h3><ol class="rec-list">${leaders}</ol></div>
      <div class="rec-col"><h3 class="sub-title">Największe tygodnie</h3><ol class="rec-list">${peaks}</ol></div>
      ${moreButtons('records', Math.max(r.leaders.length, r.peaks.length))}`;
    enter(el, `${dataSig()}|${kind}`);
  }

  // ─────────────────────────────────────────────────────── KIEDY SŁUCHASZ
  const DAY_NAMES = ['Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob', 'Nd'];
  let whenData = null;
  function bars(values, labels, peak, labelEvery = 1, fmt) {
    const max = Math.max(1, ...values);
    return values.map((v, i) => `<div class="bar${i === peak ? ' is-peak' : ''}" data-i="${i}" aria-label="${esc(fmt(i, v))}" style="--d:${i * 14}ms">
      <span class="bar__fill" style="height:${Math.max(v ? 3 : 0, (v / max) * 100)}%"></span>
      <span class="bar__label">${i % labelEvery === 0 ? labels[i] : ''}</span></div>`).join('');
  }
  function renderWhen(slice) {
    const r = A.listeningHours(slice);
    const hourLabels = Array.from({ length: 24 }, (_, h) => String(h));
    const hh = (h) => `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`;
    document.getElementById('when-hours').innerHTML = bars(r.hours, hourLabels, r.peakHour, 3, (i, v) => `${hh(i)} · ${nf.format(minutes(v))} min`);
    document.getElementById('when-days').innerHTML = bars(r.days, DAY_NAMES, r.peakDay, 1, (i, v) => `${DAY_NAMES[i]} · ${nf.format(minutes(v))} min`);
    const share = (v, all) => (all ? ` · ${Math.round((v / all) * 100)}%` : '');
    const totalH = r.hours.reduce((a, b) => a + b, 0);
    document.getElementById('when-hours-out').innerHTML = r.total ? `Szczyt: <b>${hh(r.peakHour)}</b> · ${nf.format(minutes(r.hours[r.peakHour]))} min${share(r.hours[r.peakHour], totalH)}` : '';
    document.getElementById('when-days-out').innerHTML = r.total ? `Szczyt: <b>${DAY_NAMES[r.peakDay]}</b> · ${nf.format(minutes(r.days[r.peakDay]))} min${share(r.days[r.peakDay], totalH)}` : '';
    const typeEl = document.getElementById('when-type');
    const lt = A.listenerType(r);
    typeEl.classList.toggle('hidden', !lt);
    if (lt) {
      const pct = (x) => `${Math.round(x * 100)}%`;
      typeEl.innerHTML = `<b>${lt.label}</b> · ${pct(lt.share)} słuchania przypada na ${lt.range}${lt.isWeekender ? ` · <b>Weekendowiec</b>: ${pct(lt.weekend)} czasu w sobotę i niedzielę` : ''}`;
    }
    whenData = { r, hh, totalH, share };
    enter(document.getElementById('sec-when'), dataSig());
  }

  // ─────────────────────────────────────────────────────── ODKRYCIA
  function renderDiscover(slice, from, to) {
    if (slice) lastDiscoverArgs = [slice, from, to]; else if (lastDiscoverArgs) [slice, from, to] = lastDiscoverArgs; else return;
    document.querySelectorAll('#discover-kind button').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.kind === state.discoverKind);
      b.setAttribute('aria-pressed', String(b.dataset.kind === state.discoverKind));
    });
    const kind = state.discoverKind;
    // Najwyżej ok. 60 słupków — przy większej liczbie robią się z nich szpilki.
    const days = (to - from) / 86_400_000;
    let unit = pickUnit(null, from, to);
    if (unit === 'day' && days > 60) unit = 'week';
    if (unit === 'week' && days > 60 * 7) unit = 'month';
    const d = A.discoveries(state.rows, slice, from, to, kind, { unit });
    const el = document.getElementById('discover-body');
    const noun = kind === 'artist' ? ['nowy wykonawca', 'nowych wykonawców', 'nowych wykonawców'] : ['nowy utwór', 'nowe utwory', 'nowych utworów'];
    const plural = (n) => (n === 1 ? noun[0] : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? noun[1] : noun[2]);
    if (!d.count) {
      el.innerHTML = `<p class="no-data">${d.warmup && to <= d.warmupUntil ? 'Pierwsze 30 dni historii nie liczą się jako odkrycia.' : 'Brak odkryć w tym okresie.'}</p>`;
      enter(document.getElementById('sec-discover'), dataSig());
      return;
    }
    const rows = d.list.slice(0, listLimit('discover')).map((it, i) => {
      const attrs = kind === 'artist' ? `data-artist="${esc(it.name)}" title="Pokaż wykres: ${esc(it.name)}"` : `data-artist="${esc(it.artist)}" data-item="track" data-key="${encodeURIComponent(it.key)}" title="Szczegóły: ${esc(it.name)}"`;
      const av = kind === 'artist' ? artistAvatar(it.name, 'avatar--cover avatar--round') : coverAvatar(`${it.name} ${it.artist}`, it.artist, it.album, 'avatar--cover');
      return `<li class="track-row" ${attrs} tabindex="0" role="button">
        <span class="track-rank">${i + 1}</span>${av}
        <span class="track-text"><span class="track-name">${esc(it.name)}</span><span class="track-sub">${kind === 'track' ? `${esc(it.artist)} · ` : ''}od ${fmtDate(it.first)}</span></span>
        <span class="track-val">${nf.format(minutes(it.ms))} min</span></li>`;
    }).join('');
    el.innerHTML = `<p class="discover-count"><b>${nf.format(d.count)}</b> ${plural(d.count)}${d.warmup ? ' <small>(bez pierwszych 30 dni historii)</small>' : ''}</p>
      <div class="discover-cols"><div id="discover-chart" aria-label="Odkrycia w czasie"></div>
      <div><h3 class="sub-title">Najchętniej słuchane z nowych</h3><ol class="tracklist">${rows}</ol>
      ${moreButtons('discover', d.list.length)}</div></div>`;
    // „Pokaż więcej” przerysowuje listę — wykres rośnie od zera tylko przy nowych danych.
    const chartSig = `${dataSig()}|${kind}`;
    const fresh = el.dataset.chartSig !== chartSig;
    el.dataset.chartSig = chartSig;
    C.lineChart(document.getElementById('discover-chart'), { buckets: d.buckets, unit, bars: true, count: true, animate: fresh, height: isPhone() ? 170 : 220, series: [{ name: kind === 'artist' ? 'Nowi wykonawcy' : 'Nowe utwory', color: SPOTIFY_GREEN, values: d.values }] });
    enter(document.getElementById('sec-discover'), dataSig());
  }
  let lastDiscoverArgs = null;

  // ─────────────────────────────────────────────────────── OBSESJE I ZAPOMNIANE HITY
  const plDays = (n) => (n === 1 ? 'jeden dzień' : `${n} dni`);
  const obsessCache = new WeakMap(); // tablica odsłuchów -> wynik (render() bywa wołany wielokrotnie)
  function cached(cache, rows, make) {
    let v = cache.get(rows);
    if (!v) cache.set(rows, (v = make()));
    return v;
  }
  const forgottenHits = (rows) => cached(forgotCache, rows, () => A.forgotten(rows, rows[rows.length - 1].t, { limit: 0 }));
  const hitLife = (rows) => cached(hitLifeCache, rows, () => I.typicalHitLife(rows));
  const keptOf = (rows) => cached(keptCache, rows, () => I.keptDiscoveries(rows));
  const tripsOf = (rows) => cached(tripsCache, rows, () => I.trips(rows));
  /** Po pokazaniu strony liczy w przerwach to, co i tak będzie potrzebne w innych zakładkach. Małe kawałki, żeby nic nie przycinało. */
  function warmUp(rows) {
    if (rows.length < 20_000) return;
    const idle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 1500 }) : (f) => setTimeout(f, 60);
    const jobs = [];
    for (let i = 0; i < rows.length; i += 8000) jobs.push(() => { for (const r of rows.slice(i, i + 8000)) { A.keyOf('track', r); A.keyOf('album', r); } });
    for (const f of [forgottenHits, hitLife, keptOf, tripsOf]) jobs.push(() => f(rows));
    const next = () => { if (state.rows !== rows || !jobs.length) return; jobs.shift()(); idle(next); };
    setTimeout(() => idle(next), 700);
  }
  function pickedTrackRow(it, i, sub, val) {
    return `<li class="track-row" data-artist="${esc(it.artist)}" data-item="track" data-key="${encodeURIComponent(it.key)}" tabindex="0" role="button" title="Szczegóły: ${esc(it.name)}">
      <span class="track-rank">${i + 1}</span>${coverAvatar(`${it.name} ${it.artist}`, it.artist, it.album, 'avatar--cover')}
      <span class="track-text"><span class="track-name">${esc(it.name)}</span><span class="track-sub">${sub}</span></span>
      <span class="track-val">${val}</span></li>`;
  }
  let lastObsessSlice = null;
  const forgotCache = new WeakMap();
  function renderObsess(slice) {
    if (slice) lastObsessSlice = slice; else slice = lastObsessSlice;
    if (!slice) return;
    const obs = cached(obsessCache, slice, () => A.obsessions(slice, { limit: 0 }));
    const old = forgottenHits(state.rows);
    const block = (list, which, row, empty) => (list.length
      ? `<ol class="tracklist">${list.slice(0, listLimit(which)).map(row).join('')}</ol>${moreButtons(which, list.length)}`
      : `<p class="no-data">${empty}</p>`);
    document.getElementById('obsess-list').innerHTML = block(obs, 'obsess', (o, i) => {
      const n = Math.round((o.to - o.from) / 86_400_000) + 1;
      return pickedTrackRow(o, i, `${esc(o.artist)} · ${n === 1 ? fmtDate(o.from) : fmtSpan(o.from, o.to + 1)}`, `${nf.format(o.plays)} razy <small>w ${plDays(n)}</small>`);
    }, 'W tym okresie nic nie leciało aż tak w kółko.');
    document.getElementById('forgot-list').innerHTML = block(old.list, 'forgot', (f, i) => pickedTrackRow(f, i, `${esc(f.artist)} · ostatnio ${fmtDate(f.last)}`, `${nf.format(f.plays)} odtw.`),
      old.tooShort ? 'Twoja historia jest krótsza niż rok, więc nic nie zdążyło się jeszcze zapomnieć.' : 'Do wszystkich ulubionych wracałeś w ciągu ostatniego roku.');
    const life = hitLife(state.rows);
    const lifeEl = document.getElementById('obsess-life');
    lifeEl.classList.toggle('hidden', !life.days);
    if (life.days) lifeEl.innerHTML = `Hit trzyma Cię zwykle <b>${plSpan(life.days)}</b>, potem się nudzi <small>(mediana z ${nf.format(life.count)} utworów). Krzywą życia znajdziesz w karcie utworu.</small>`;
    enter(document.getElementById('sec-obsess'), dataSig());
  }

  const hitLifeCache = new WeakMap();
  /** Długość w ludzkich jednostkach: 9 dni, 5 tyg., 7 mies., 2,5 roku. */
  function plSpan(days) {
    if (days < 14) return plDays(days);
    if (days < 70) return `${Math.round(days / 7)} tyg.`;
    if (days < 700) return `${Math.round(days / 30.4)} mies.`;
    const y = Math.round(days / 36.525) / 10;
    return `${nf.format(y)} ${Number.isInteger(y) ? (y < 5 ? 'lata' : 'lat') : 'roku'}`;
  }

  // ─────────────────────────────────────────────────────── CO ZOSTAŁO Z ODKRYĆ
  const keptCache = new WeakMap();
  function renderKept() {
    const el = document.getElementById('kept-body');
    const k = keptOf(state.rows);
    if (!k.years.length) { el.innerHTML = '<p class="no-data">Za krótka historia: odkrycie musi mieć co najmniej 4 miesiące.</p>'; return; }
    const cur = k.years.find((y) => y.year === state.keptYear) || k.years.find((y) => y.found >= 5) || k.years[0];
    const total = k.years.reduce((s, y) => ({ found: s.found + y.found, kept: s.kept + y.kept.length }), { found: 0, kept: 0 });
    const row = (it, i, sub, val) => `<li class="track-row" data-artist="${esc(it.name)}" tabindex="0" role="button"><span class="track-rank">${i + 1}</span>${artistAvatar(it.name, 'avatar--cover avatar--round')}
      <span class="track-text"><span class="track-name">${esc(it.name)}</span><span class="track-sub">${sub}</span></span><span class="track-val">${val}</span></li>`;
    const col = (list, id, make, empty) => (list.length ? `<ol class="tracklist">${list.slice(0, listLimit(id)).map(make).join('')}</ol>${moreButtons(id, list.length)}` : `<p class="no-data">${empty}</p>`);
    el.innerHTML = `<p class="habits-big"><b>${pctOf(total.kept / total.found)}</b> odkrytych wykonawców zostaje z Tobą po 3 miesiącach <small>${nf.format(total.kept)} z ${nf.format(total.found)}</small></p>
      <div class="kept-years" role="group" aria-label="Rok odkrycia">${k.years.map((y) => `<button type="button" class="kept-year${y === cur ? ' is-active' : ''}" data-kept-year="${y.year}" aria-pressed="${y === cur}">
        <span>${y.year}</span><span class="kept-bar" aria-hidden="true"><i style="width:${(y.rate * 100).toFixed(1)}%"></i></span><span class="kept-val"><b>${pctOf(y.rate)}</b> ${nf.format(y.kept.length)} z ${nf.format(y.found)}</span></button>`).join('')}</div>
      <div class="duo"><div><h3 class="sub-title">Zostali z Tobą <small>odkryci w ${cur.year}</small></h3>${col(cur.kept, 'kept', (it, i) => row(it, i, `od ${fmtDate(it.first)}`, `${nf.format(minutes(it.laterMs))} min <small>po 3 mies.</small>`), 'Nikt nie został na dłużej.')}</div>
      <div><h3 class="sub-title">Szybko przeszło</h3>${col(cur.gone, 'gone', (it, i) => row(it, i, `ostatnio ${fmtDate(it.last)}`, `${nf.format(it.earlyPlays)} odtw. <small>na początku</small>`), 'Wszyscy zostali.')}</div></div>
      ${k.waiting ? `<p class="hint">Jeszcze ${nf.format(k.waiting)} ${plural(k.waiting, 'świeże odkrycie czeka', 'świeże odkrycia czekają', 'świeżych odkryć czeka')} na wynik.</p>` : ''}`;
    enter(document.getElementById('sec-kept'), `${state.slot}|${cur.year}|${state.rows.length}`);
  }

  // ─────────────────────────────────────────────────────── BIAŁE PLAMY
  // Listy utworów dociągają się po jednym albumie, gdy zakładka jest otwarta; wynik zostaje na urządzeniu.
  const gaps = { rows: null, albums: [], done: [], failed: 0, running: false };
  let tracklistOf = null;
  async function loadGaps() {
    if (gaps.running) return;
    gaps.running = true;
    const { rows } = gaps;
    try {
      tracklistOf ||= SpotiArt.createTracklists({ storage: localStorage });
      for (const al of gaps.albums) {
        let titles = null;
        try { titles = await tracklistOf(al.artist, al.name); } catch { if (gaps.rows === rows) gaps.failed++; }
        if (gaps.rows !== rows) return;
        gaps.done.push({ ...al, ...(titles ? I.missingTracks(rows, al.artist, titles) : { total: 0, missing: [] }) });
        if (gaps.failed >= 3 && !gaps.done.some((x) => x.total)) { gaps.albums = []; break; } // brak sieci: nie próbujemy dalej
        if (state.tab === 'discover') renderGaps();
      }
    } finally {
      gaps.running = false;
      if (state.tab === 'discover') renderGaps();
    }
  }
  function renderGaps() {
    const el = document.getElementById('gaps-body');
    if (isDemo()) { el.innerHTML = '<p class="no-data">Ta sekcja działa na prawdziwej historii, bo pyta o pełne listy utworów z albumów.</p>'; return; }
    if (gaps.rows !== state.rows) {
      Object.assign(gaps, { rows: state.rows, albums: I.favouriteAlbums(state.rows), done: [], failed: 0 });
      if (gaps.albums.length) loadGaps();
    }
    const found = gaps.done.filter((a) => a.missing.length);
    const full = gaps.done.filter((a) => a.total && !a.missing.length).length;
    const busy = gaps.running && gaps.done.length < gaps.albums.length;
    const open = new Set([...el.querySelectorAll('details[open]')].map((d) => d.dataset.album));
    const item = (a) => `<details class="fold" data-album="${esc(a.key)}"${open.has(a.key) ? ' open' : ''}><summary>${coverAvatar(a.name, a.artist, a.name, 'avatar--cover')}
        <span class="track-text"><span class="track-name">${esc(a.name)}</span><span class="track-sub">${esc(a.artist)}</span></span>
        <span class="fold-val"><b>${nf.format(a.missing.length)}</b><small>z ${nf.format(a.total)} nieznane</small></span></summary>
        <ul class="fold-list">${a.missing.map((t) => `<li><span>${esc(t)}</span>${listenLink('track', { name: t, artist: a.artist })}</li>`).join('')}</ul></details>`;
    el.innerHTML = `${found.length ? `<div class="folds">${found.slice(0, listLimit('gaps')).map(item).join('')}</div>${moreButtons('gaps', found.length)}` : ''}
      ${busy ? `<p class="who-loading"><span class="spinner spinner--sm" aria-hidden="true"></span>Sprawdzam albumy: ${gaps.done.length} z ${gaps.albums.length}</p>` : ''}
      ${!busy && gaps.failed ? '<p class="no-data">Nie udało się pobrać list utworów części albumów. <button type="button" class="link-btn" data-gaps-retry>Spróbuj ponownie</button></p>' : ''}
      ${!busy && !gaps.failed && !found.length ? `<p class="no-data">${full ? 'Znasz swoje ulubione albumy w całości.' : 'Nie znalazłem jeszcze albumu, z którego znasz co najmniej 4 utwory.'}</p>` : ''}
      ${!busy && found.length && full ? `<p class="hint">W całości znasz ${full === 1 ? '1 album' : `albumy: ${full}`} ze sprawdzonych.</p>` : ''}`;
  }

  // ─────────────────────────────────────────────────────── ALBUM: CAŁOŚĆ CZY SINGLE
  const albumsCache = new WeakMap();
  let lastAlbumsSlice = null;
  function renderAlbums(slice) {
    if (slice) lastAlbumsSlice = slice; else slice = lastAlbumsSlice;
    if (!slice) return;
    const el = document.getElementById('albums-body');
    const list = cached(albumsCache, slice, () => I.albumHabits(slice));
    if (!list.length) { el.innerHTML = '<p class="no-data">W tym okresie żaden album nie ma jeszcze 12 odtworzeń i 4 różnych utworów. Wybierz dłuższy okres.</p>'; return; }
    const of = (k) => list.filter((a) => a.kind === k);
    const whole = of('whole'), few = of('few');
    const row = (a, i, sub, val) => `<li class="track-row" data-artist="${esc(a.artist)}" data-item="album" data-key="${encodeURIComponent(a.key)}" tabindex="0" role="button"><span class="track-rank">${i + 1}</span>${coverAvatar(a.name, a.artist, a.name, 'avatar--cover')}
      <span class="track-text"><span class="track-name">${esc(a.name)}</span><span class="track-sub">${sub}</span></span><span class="track-val">${val}</span></li>`;
    const col = (title, l, id, make) => (l.length ? `<div><h3 class="sub-title">${title}</h3><ol class="tracklist">${l.slice(0, listLimit(id)).map(make).join('')}</ol>${moreButtons(id, l.length)}</div>` : '');
    const cols = col('Słuchasz w całości', whole, 'alwhole', (a, i) => row(a, i, esc(a.artist), `${nf.format(a.runs)} ${a.runs === 1 ? 'raz' : 'razy'} <small>ciągiem</small>`))
      + col('Dla dwóch utworów', few, 'alfew', (a, i) => row(a, i, a.top.map((t) => esc(t.name)).join(', '), `${pctOf(a.topShare)} <small>odtworzeń</small>`));
    el.innerHTML = `${cols ? `<div class="duo">${cols}</div>` : '<p class="no-data">W tym okresie żaden album nie leci ciągiem ani nie trzyma się na dwóch utworach.</p>'}
      <p class="hint">Sprawdzone albumy: ${nf.format(list.length)}${of('mix').length ? `, z czego pośrodku: ${nf.format(of('mix').length)} (różne utwory, ale nie po kolei)` : ''}.</p>`;
    enter(document.getElementById('sec-albums'), dataSig());
  }

  // ─────────────────────────────────────────────────────── ŚCIEŻKI DŹWIĘKOWE WYJAZDÓW
  const flagOf = (cc) => String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0)));
  const tripsCache = new WeakMap();
  const REUPLOAD = `<div class="habits-empty"><p><b>Wgraj ponownie pełny eksport ze Spotify.</b> Obecny zapis nie zawiera krajów. Odsłuchy się nie zdublują, dojdą tylko brakujące informacje. Potem wybierz „Zapisz na GitHubie” w menu ⋯ → Dane i konto, żeby były na każdym urządzeniu.</p>
    <label for="reimport-files" class="btn btn--primary btn--sm">Wybierz plik eksportu</label></div>`;
  function renderTrips() {
    const el = document.getElementById('trips-body');
    const t = tripsOf(state.rows);
    // Bez krajów w eksporcie sekcja nie ma czego pokazać; o ponowne wgranie prosi „Przewijanie i urządzenia”.
    const off = getHidden();
    document.getElementById('sec-trips').classList.toggle('hidden', off.has('sec-trips') || !t.known && !off.has('sec-habits'));
    if (!t.known) { el.innerHTML = REUPLOAD; return; }
    if (!t.list.length) { el.innerHTML = '<p class="no-data">Nie widać żadnego wyjazdu za granicę z muzyką.</p>'; return; }
    const open = new Set([...el.querySelectorAll('details[open]')].map((d) => d.dataset.trip));
    el.innerHTML = `<div class="folds">${t.list.slice(0, listLimit('trips')).map((x) => `<details class="fold" data-trip="${x.from}"${open.has(String(x.from)) ? ' open' : ''}><summary><span class="fold-flag" aria-hidden="true">${flagOf(x.cc)}</span>
        <span class="track-text"><span class="track-name">${esc(countryName(x.cc))}</span><span class="track-sub">${fmtSpan(x.from, x.to + 1)}</span></span>
        <span class="fold-val"><b>${esc(x.artist.name)}</b><small>${nf.format(minutes(x.ms))} min muzyki</small></span></summary>
        <ol class="tracklist">${x.tracks.map((it, i) => pickedTrackRow(it, i, esc(it.artist), `${nf.format(it.plays)} odtw.`)).join('')}</ol></details>`).join('')}</div>${moreButtons('trips', t.list.length)}`;
  }

  // ─────────────────────────────────────────────────────── PRZEWIJANIE, URZĄDZENIA, KRAJE
  const PLAT_NAMES = { phone: 'Telefon lub tablet', pc: 'Komputer', web: 'Przeglądarka', tv: 'Telewizor lub konsola', speaker: 'Głośnik', other: 'Inne' };
  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(['pl'], { type: 'region' }); } catch { /* stara przeglądarka: zostaje kod kraju */ }
  function countryName(cc) {
    try { return (regionNames && regionNames.of(cc)) || cc; } catch { return cc; }
  }
  const pctOf = (x) => (x > 0 && x < 0.01 ? '<1%' : `${Math.round(x * 100)}%`).replace('<', '&lt;');
  function shareBars(list, nameOf) {
    const shown = list.slice(0, 6);
    const rest = list.length - shown.length;
    return `<ul class="shares">${shown.map((e) => `<li title="${nf.format(e.plays)} odtw.">
        <span class="shares-name">${esc(nameOf(e.id))}</span><span class="shares-val"><b>${pctOf(e.share)}</b> ${nf.format(minutes(e.ms))} min</span>
        <span class="shares-track" aria-hidden="true"><i style="width:${Math.max(1, e.share * 100).toFixed(1)}%"></i></span></li>`).join('')}</ul>${rest ? `<p class="hint">Pozostałe kraje: ${rest}</p>` : ''}`;
  }
  const secs = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${nf.format(Math.round(ms / 6000) / 10)} min`);
  /** Po jakim czasie przewijasz i co porzucasz tuż przed końcem. */
  function skipWhen(w) {
    if (!w.count) return '';
    const max = Math.max(...w.steps.map((s) => s.n));
    return `<div class="habits-head"><h4>Kiedy odpuszczasz</h4><span class="section-hint">zwykle po ${secs(w.medianMs)}</span></div>
      <ul class="steps">${w.steps.map((s) => `<li><span>${s.label}</span><span class="shares-track" aria-hidden="true"><i class="${s.n === max ? '' : 'is-dim'}" style="width:${((s.n / max) * 100).toFixed(1)}%"></i></span><b>${pctOf(s.n / w.count)}</b></li>`).join('')}</ul>`;
  }
  const habitsCache = new WeakMap();
  const extrasCache = new WeakMap();
  const olderCache = new WeakMap();
  const hasExtras = (r) => r.skip !== undefined || Boolean(r.plat || r.cc);
  function olderHabits(slice) {
    if (slice.some(hasExtras)) return null;
    const rows = state.rows;
    let i = rows.length - 1;
    while (i >= 0 && !hasExtras(rows[i])) i--;
    if (i < 0) return null;
    const { from, to } = currentBounds();
    if (rows[i].t >= from) return null; // eksport jest nowszy niż ten okres, więc to po prostu pusty okres w historii
    const end = rows[i].t + 1;
    return { rows: A.sliceRange(rows, end - (to - from), end), from: end - (to - from), to: end };
  }
  let lastHabitsSlice = null;
  function renderHabits(slice) {
    if (slice) lastHabitsSlice = slice; else slice = lastHabitsSlice;
    if (!slice) return;
    const el = document.getElementById('habits-body');
    // Automat nie zna przewinięć, urządzeń ani krajów. Dla świeżego okresu pokazujemy więc ostatni równie długi z eksportu.
    const older = cached(olderCache, slice, () => ({ v: olderHabits(slice) })).v;
    if (older) slice = older.rows;
    const h = cached(habitsCache, slice, () => ({ skip: A.skipStats(slice), plat: A.breakdown(slice, 'plat'), cc: A.breakdown(slice, 'cc'), when: I.skipMoments(slice, state.rows), top: {} }));
    const known = Math.max(h.skip.known, h.plat.known, h.cc.known);
    if (!known) {
      const any = cached(extrasCache, state.rows, () => ({ v: state.rows.some(hasExtras) })).v;
      el.innerHTML = any
        ? '<p class="no-data">W tym okresie nie ma odsłuchów z eksportu, a automat nie zapisuje przewinięć, urządzeń ani krajów. Wybierz wcześniejszy okres albo dodaj nowszy eksport.</p>'
        : `<div class="habits-empty"><p><b>Wgraj ponownie pełny eksport ze Spotify.</b> Obecny zapis nie zawiera przewinięć, urządzeń ani krajów, więc nie widać też wyjazdów. Odsłuchy się nie zdublują, dojdą tylko brakujące informacje. Potem wybierz „Zapisz na GitHubie” w menu ⋯ → Dane i konto, żeby były na każdym urządzeniu.</p>
          <label for="reimport-files" class="btn btn--primary btn--sm">Wybierz plik eksportu</label></div>`;
      enter(document.getElementById('sec-habits'), dataSig());
      return;
    }
    const almost = h.when.almost;
    const kind = state.skipKind === 'almost' && !almost.length ? 'track' : state.skipKind;
    const top = kind === 'almost' ? almost : (h.top[kind] ||= A.mostSkipped(slice, kind, { limit: 25 }));
    const rows = top.slice(0, listLimit('skip')).map((it, i) => {
      if (kind === 'almost') return pickedTrackRow(it, i, `${esc(it.artist)} · ${secs(it.left)} przed końcem`, `${nf.format(it.n)} razy`);
      const val = `${pctOf(it.rate)} <small>${nf.format(it.skipped)} z ${nf.format(it.known)}</small>`;
      if (kind === 'track') return pickedTrackRow(it, i, esc(it.artist), val);
      return `<li class="track-row" data-artist="${esc(it.name)}" tabindex="0" role="button" title="Pokaż wykres: ${esc(it.name)}"><span class="track-rank">${i + 1}</span>${artistAvatar(it.name, 'avatar--cover avatar--round')}
        <span class="track-text"><span class="track-name">${esc(it.name)}</span></span><span class="track-val">${val}</span></li>`;
    }).join('');
    const none = '<p class="no-data">Brak tych danych w tym okresie.</p>';
    const seg = [['track', 'Utwory'], ['artist', 'Wykonawcy'], ...(almost.length ? [['almost', 'Pod koniec']] : [])].map(([k, l]) => `<button type="button" data-skip-kind="${k}" class="${k === kind ? 'is-active' : ''}" aria-pressed="${k === kind}">${l}</button>`).join('');
    el.innerHTML = `${older ? `<p class="habits-older"><svg class="ico" aria-hidden="true"><use href="#i-clock"/></svg><span>Dane z okresu <b>${fmtSpan(older.from, older.to)}</b>, bo tam kończy się Twój eksport. Automat nie zapisuje przewinięć, urządzeń ani krajów.</span></p>` : ''}<div class="duo">
        <div>
          <h3 class="sub-title">Przewijanie</h3>
          ${h.skip.known ? `<p class="habits-big"><b>${pctOf(h.skip.skipped / h.skip.known)}</b> odsłuchów przewijasz przed końcem <small>${nf.format(h.skip.skipped)} z ${nf.format(h.skip.known)}</small></p>
          <div class="habits-head"><h4>${kind === 'almost' ? 'Porzucane tuż przed końcem' : 'Najczęściej przewijane'}</h4><div class="seg seg--sm" role="group" aria-label="Co pokazać">${seg}</div></div>
          ${rows ? `<ol class="tracklist">${rows}</ol>${moreButtons('skip', top.length)}` : '<p class="no-data">Nic nie zostało przewinięte co najmniej 3 razy.</p>'}${skipWhen(h.when)}` : none}
        </div>
        <div>
          <h3 class="sub-title">Urządzenia</h3>${h.plat.known ? shareBars(h.plat.list, (id) => PLAT_NAMES[id] || id) : none}
          <h3 class="sub-title sub-title--next">Kraje</h3>${h.cc.known ? shareBars(h.cc.list, countryName) : none}
        </div>
      </div>
      <p class="hint habits-note">${!older && known < slice.length ? `Dane z eksportu: ${nf.format(known)} z ${nf.format(slice.length)} odsłuchów w tym okresie. Automat ich nie zapisuje. ` : ''}Ranking przewijanych obejmuje pozycje z co najmniej 5 odsłuchami i 3 przewinięciami. Udziały urządzeń i krajów liczymy z czasu słuchania.</p>`;
    enter(document.getElementById('sec-habits'), dataSig());
  }

  // ─────────────────────────────────────────────────────── OSTATNIO SŁUCHANE
  function agoLabel(ms) {
    const min = Math.floor((Date.now() - ms) / 60_000);
    if (min < 1) return 'przed chwilą';
    if (min < 60) return `${min} min temu`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h} godz. temu`;
    const d = new Date(ms);
    const midnight = (t) => { const x = new Date(t); return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
    const days = Math.round((midnight(Date.now()) - midnight(ms)) / 86_400_000); // dni kalendarzowe, nie doby
    if (days === 1) return `wczoraj ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (days < 7) return `${days} dni temu`;
    return fmtDate(ms);
  }
  function renderRecent() {
    const el = document.getElementById('recent-list');
    const more = document.getElementById('recent-more');
    const all = [];
    for (let i = state.rows.length - 1; i >= 0; i--) if (state.rows[i].ms >= 30_000) all.push(state.rows[i]);
    document.querySelector('[data-open-days]').classList.toggle('hidden', getHidden().has('sec-cal'));
    const base = isPhone() ? 3 : 10;
    const count = Math.max(state.recentCount, base);
    const out = all.slice(0, count);
    el.innerHTML = out.length ? `<ol class="tracklist">${out.map((r) => `<li class="track-row track-row--recent" data-artist="${esc(r.artist)}" data-item="track" data-key="${encodeURIComponent(A.keyOf('track', r))}" tabindex="0" role="button" title="Szczegóły: ${esc(r.track)}">
        ${coverAvatar(`${r.track} ${r.artist}`, r.artist, r.album, 'avatar--cover', r.track)}
        <span class="track-text"><span class="track-name">${esc(r.track)}</span><span class="track-sub">${esc(r.artist)}</span></span>
        <span class="track-val track-val--when">${agoLabel(r.t)}</span></li>`).join('')}</ol>` : '<p class="no-data">Brak odsłuchów.</p>';
    more.innerHTML = (all.length > out.length ? `<button type="button" class="more-btn" data-more-recent="more">Pokaż więcej (${out.length} z ${nf.format(all.length)})</button>` : '')
      + (count > base && out.length > base ? '<button type="button" class="more-btn" data-more-recent="less">Pokaż mniej</button>' : '');
    enter(el, `${state.slot}|${out.length ? out[0].t : 0}`);
  }

  // ─────────────────────────────────────────────────────── LEGENDY (wspólne)
  /** Legenda z przyciskami: klik włącza/wyłącza serię, najechanie podświetla ją na wykresie. */
  function legendHtml(items, { removable = false } = {}) {
    return items.map((it) => `<button type="button" class="legend-item${it.on ? '' : ' is-off'}" data-name="${esc(it.name)}" aria-pressed="${it.on}" title="${it.on ? 'Ukryj' : 'Pokaż'} na wykresie">
      <span class="swatch" style="${it.on ? `background:${it.color}` : ''}"></span>${it.rank ? `<span class="legend-rank">${it.rank}.</span> ` : ''}${esc(it.label || it.name)}${removable && it.removable ? '<span class="legend-x" data-remove title="Usuń z porównania" aria-label="Usuń">×</span>' : ''}</button>`).join('');
  }
  function wireLegendHighlight(legendId, chartId) {
    const legend = document.getElementById(legendId);
    const chart = () => document.getElementById(chartId)._chart;
    const on = (e) => {
      const b = e.target.closest('.legend-item:not(.is-off)');
      const c = chart();
      if (c) c.highlight(b ? b.dataset.name : null);
    };
    legend.addEventListener('pointerover', (e) => { if (e.pointerType !== 'touch') on(e); });
    // Fokus podświetla tylko przy nawigacji klawiaturą; kliknięcie/dotyk nie zostawia przygaszonego wykresu.
    legend.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) on(e); });
    legend.addEventListener('click', () => { const c = chart(); if (c) c.highlight(null); });
    legend.addEventListener('pointerleave', () => { const c = chart(); if (c) c.highlight(null); });
    legend.addEventListener('focusout', () => { const c = chart(); if (c) c.highlight(null); });
  }

  /** Kolory trzymają się danej pozycji (nie miejsca w rankingu), dopóki jest widoczna. */
  function ensureVisible(items, signature) {
    if (state.visibleFor === signature) {
      for (const key of [...state.visible.keys()]) if (!items.some((i) => i.key === key)) state.visible.delete(key);
      return;
    }
    state.visibleFor = signature;
    state.visible = new Map();
    items.slice(0, DEFAULT_VISIBLE).forEach((it, i) => state.visible.set(it.key, SERIES_COLORS[i]));
  }
  function freeColor() {
    const used = new Set(state.visible.values());
    return SERIES_COLORS.find((c) => !used.has(c));
  }

  const DEFAULT_WINDOW = { day: 7, week: 4, month: 3 };
  function windowFor(unit) {
    const n = Number(state.topWindow);
    return n >= 2 && n <= 12 ? Math.floor(n) : DEFAULT_WINDOW[unit] || 3;
  }

  function redrawTrend() {
    const { from, to } = currentBounds();
    renderTopChart(sliceOf(state.rows, from, to), from, to);
  }

  /** Ranking i porównanie dwóch okresów w jednym miejscu; rysuje się tylko wybrany widok. */
  function renderTime(slice, from, to) {
    if (state.timeView !== 'compare') state.timeView = 'trend';
    syncSeg('time-view', 'view', state.timeView);
    document.getElementById('sec-time').dataset.view = state.timeView;
    if (state.timeView === 'compare') renderCompare();
    else renderTopChart(slice, from, to);
  }

  function renderTopChart(slice, from, to) {
    const kind = state.topKind;
    // Pozycje tydzień po tygodniu przez pół roku i dłużej to „spaghetti” — domyślnie miesiące.
    const unit = pickUnit(state.topUnit || (state.topMode === 'rank' && (to - from) / 86_400_000 > 120 ? 'month' : null), from, to);
    syncSeg('top-kind', 'kind', kind);
    syncSeg('top-unit', 'unit', unit, allowedUnits(from, to));

    const items = A.top(slice, kind, { sortBy: state.sortBy, limit: 10 });
    ensureVisible(items, `${kind}|${state.range}|${state.customFrom}|${state.customTo}|${state.year}|${state.sortBy}`);

    const legend = document.getElementById('top-legend');
    legend.innerHTML = items.map((it, i) => {
      const color = state.visible.get(it.key);
      const name = kind === 'track' ? `${it.name} — ${it.artist}` : it.name;
      return `<button type="button" class="legend-item${color ? '' : ' is-off'}" data-key="${esc(it.key)}" data-name="${esc(name)}" aria-pressed="${Boolean(color)}" title="${color ? 'Ukryj' : 'Pokaż'} na wykresie">
        <span class="swatch" style="${color ? `background:${color}` : ''}"></span><span class="legend-rank">${i + 1}.</span> ${esc(name)}</button>`;
    }).join('');

    const shown = items.filter((it) => state.visible.has(it.key));
    const label = (it) => (kind === 'track' ? `${it.name} — ${it.artist}` : it.name);
    const mode = state.topMode;
    syncSeg('top-mode', 'mode', mode);
    const DEPTH = 10;
    const smoothOn = state.topSmooth !== 'exact';
    const win = smoothOn ? windowFor(unit) : 1;
    const unitPl = { day: 'dni', week: 'tygodni', month: 'miesięcy' }[unit];
    document.getElementById('trend-summary').textContent = `${mode === 'rank' ? 'Pozycja' : 'Minuty'} · ${kind === 'track' ? 'utwory' : 'wykonawcy'} · ${smoothOn && win > 1 ? `średnia z ${win} ${unitPl}` : 'dokładnie'}`;
    syncSeg('top-smooth', 'smooth', smoothOn ? 'avg' : 'exact');
    const wIn = document.getElementById('top-window');
    wIn.value = String(win);
    wIn.disabled = !smoothOn;
    document.getElementById('top-window-row').classList.toggle('is-off', !smoothOn);
    document.getElementById('top-window-out').textContent = `${win} ${unitPl}`;
    if (mode === 'rank') {
      const rk = A.rankSeries(slice, from, to, unit, kind, shown.map((it) => it.key), { depth: DEPTH, sortBy: state.sortBy, window: win });
      C.lineChart(document.getElementById('top-chart'), {
        buckets: rk.buckets,
        unit,
        rank: true,
        rankOut: true,
        maxRank: DEPTH + 1,
        height: 320,
        series: shown.map((it, i) => ({ name: label(it), color: state.visible.get(it.key), values: rk.series[i].values })),
        tipExtra: (i) => {
          const l = rk.leaders[i];
          if (!l) return '';
          const v = state.sortBy === 'plays' ? `${nf.format(l.plays)} odtw.` : `${nf.format(minutes(l.ms))} min`;
          return `<div class="chart-tip__lead">👑 ${esc(kind === 'track' ? `${l.name} — ${l.artist}` : l.name)} · ${v}</div>`;
        }
      });
    } else {
      const keyOf = kind === 'track' ? A.trackKey : (r) => r.artist;
      const tl = A.timeline(slice, from, to, unit, shown.map((it) => ({ key: it.key, match: (r) => keyOf(r) === it.key })));
      C.lineChart(document.getElementById('top-chart'), {
        buckets: tl.buckets,
        unit,
        series: shown.map((it, i) => ({ name: label(it), color: state.visible.get(it.key), values: smoothOn ? A.smooth(tl.series[i].values, win) : tl.series[i].values }))
      });
    }
    if (!items.length) document.getElementById('top-chart').innerHTML = '<p class="no-data">Brak odsłuchów w tym zakresie.</p>';
    else if (!shown.length) document.getElementById('top-chart').innerHTML = '<p class="no-data">Zaznacz kogoś w legendzie.</p>';
  }

  // ─────────────────────────────────────────────────────── KARTY: WSPÓLNE CZĘŚCI
  /** Kafelek statystyki: podpis, wartość i dopisek (html). Ten sam w karcie wykonawcy, utworu i albumu. */
  const stat = (label, value, sub = '') => `<div class="stat"><dt>${label}</dt><dd>${value}</dd>${sub ? `<dd class="stat-sub">${sub}</dd>` : ''}</div>`;
  /** Minuty i odtworzenia w kolejności zgodnej z sortowaniem: [główna wartość, dopisek]. */
  function msPlays(x) {
    const m = `${nf.format(minutes(x.ms))} min`;
    const p = `${nf.format(x.plays)} odtw.`;
    return state.sortBy === 'plays' ? [p, m] : [m, p];
  }
  const periodName = () => (state.range === 'year' ? `w ${state.year} roku` : RANGE_NAMES[state.range]);
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const monthLabel = (ms) => cap(new Date(ms).toLocaleDateString('pl-PL', { month: 'long', year: 'numeric' }));

  /** Karta przejmuje kolor zdjęcia/okładki. Bez dostępu do pikseli tłem jest samo rozmyte zdjęcie. */
  const tints = new Map(); // adres -> { h, s, l } | null
  async function tintSheet(url, name) {
    const slot = document.getElementById('sheet-slot');
    const id = url || `:${name}`;
    if (slot.dataset.tint === id) return;
    slot.dataset.tint = id;
    if (url && !tints.has(url)) {
      const color = await SpotiArt.imageColor(url);
      if (color) tints.set(url, color); // błąd sieci nie zapisuje się na stałe
      if (slot.dataset.tint !== id) return; // w międzyczasie otwarto inną kartę
    }
    const c = url ? tints.get(url) : { h: hueOf(name), s: 0.4, l: 0.26 };
    slot.classList.toggle('tint-blur', !c);
    slot.style.setProperty('--tint', c ? `hsl(${c.h} ${c.s * 100}% ${c.l * 100}%)` : '#333');
    if (c) slot.style.removeProperty('--tint-img');
    else slot.style.setProperty('--tint-img', `url("${url.replace(/"/g, '%22')}")`);
  }

  // ─────────────────────────────────────────────────────── WYŚCIG WYKONAWCÓW
  // Zawsze cała historia. Liczy się dopiero, gdy sekcja zbliża się do ekranu, i tylko gdy zmienią się dane.
  let raceNear = false;
  let raceFor = {};
  function renderRace() {
    if (!race) return;
    const { rows, sortBy, raceMode, raceKind } = state;
    syncSeg('race-mode', 'mode', raceMode);
    syncSeg('race-kind', 'kind', raceKind);
    // Przy historii krótszej niż okno widok pokazałby to samo co „Od początku”.
    const days = rows.length ? (rows[rows.length - 1].t - rows[0].t) / 86_400_000 : 0;
    document.getElementById('race-mode').classList.toggle('hidden', days < 184);
    document.querySelector('#race-mode [data-mode=year]').classList.toggle('hidden', days < 366);
    if (!raceNear || !rows.length) return;
    if (raceFor.rows === rows && raceFor.sortBy === sortBy && raceFor.raceMode === raceMode && raceFor.raceKind === raceKind) { race.refreshImages(); return; }
    const keepPosition = raceFor.slot === state.slot;
    raceFor = { rows, sortBy, raceMode, raceKind, slot: state.slot };
    const frames = A.raceFrames(rows, { sortBy, mode: raceMode, kind: raceKind });
    race.setData({ ...frames, turns: frames.times.length ? I.raceTurns(frames) : [] }, { keepPosition });
  }
  function wireRace() {
    const el = document.getElementById('sec-race');
    race = window.SpotiRace.create({
      el,
      colors: SERIES_COLORS,
      esc,
      reduceMotion,
      avatar: (it) => (state.raceKind === 'artist' ? artistAvatar(it.name, 'avatar--sm') : coverAvatar(state.raceKind === 'album' ? it.name : `${it.name} ${it.artist}`, it.artist, it.album, 'avatar--sm avatar--square')),
      attrs: (it) => (state.raceKind === 'artist' ? { artist: it.name } : { artist: it.artist, item: state.raceKind, key: encodeURIComponent(it.key) }),
      sub: (it) => (state.raceKind === 'artist' ? '' : it.artist),
      format: (v) => (state.sortBy === 'plays' ? `${nf.format(Math.round(v))} odtw.` : `${nf.format(minutes(v))} min`),
      onStop: () => { if (renderAfterRace) { renderAfterRace = false; scheduleRender(); } }
    });
    document.getElementById('race-mode').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]');
      if (!b || b.dataset.mode === state.raceMode) return;
      state.raceMode = b.dataset.mode;
      renderRace();
    });
    document.getElementById('race-kind').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-kind]');
      if (!b || b.dataset.kind === state.raceKind) return;
      state.raceKind = b.dataset.kind;
      renderRace();
    });
    el.querySelector('.race-stage').addEventListener('click', (e) => {
      const row = e.target.closest('[data-artist]');
      if (!row) return;
      race.pause();
      if (!pickItem(e)) selectArtist(row.dataset.artist, true);
    });
    if (!('IntersectionObserver' in window)) { raceNear = true; return; }
    const io = new IntersectionObserver((es) => {
      if (!es.some((x) => x.isIntersecting)) return;
      io.disconnect();
      raceNear = true;
      renderRace();
    }, { rootMargin: '600px 0px' });
    io.observe(el);
  }

  function renderArtist(rangeFrom, rangeTo) {
    if (!sheetOpen() || state.sheetMode !== 'artist') return; // zamkniętej karty nie ma po co liczyć
    const body = document.getElementById('artist-body');
    const input = document.getElementById('artist-search');
    if (document.activeElement !== input) input.value = state.artist;
    syncSeg('artist-span', 'span', state.artistSpan);

    if (!state.artist) {
      const first = A.top(sliceOf(state.rows, rangeFrom, rangeTo), 'artist', { limit: 1 })[0];
      if (first) state.artist = first.name;
      input.value = state.artist;
    }
    const details = A.artistDetails(state.rows, state.artist);
    const top = document.getElementById('artist-top');
    if (!details.first) {
      top.innerHTML = '';
      syncSeg('artist-unit', 'unit', '', { day: false, week: false, month: false });
      body.innerHTML = state.artist
        ? `<p class="no-data">Nie ma „${esc(state.artist)}” w Twojej historii. Wybierz z podpowiedzi.</p>`
        : '<p class="no-data">Wpisz wykonawcę albo kliknij go w topce.</p>';
      return;
    }

    // Porównanie: główny wykonawca + do 4 innych (bez duplikatów i bez nieistniejących).
    state.compare = state.compare.filter((n) => n !== state.artist);
    const compared = state.compare.map((n) => ({ name: n, d: A.artistDetails(state.rows, n) })).filter((c) => c.d.first);
    let from, to;
    if (state.artistSpan === 'range') ({ from, to } = { from: rangeFrom, to: rangeTo });
    else {
      from = A.bucketStart(Math.min(details.first, ...compared.map((c) => c.d.first)), 'day');
      to = A.bucketStart(state.rows[state.rows.length - 1].t, 'day') + 86_400_000;
    }
    const unit = pickUnit(state.artistUnit || 'week', from, to);
    syncSeg('artist-unit', 'unit', unit, allowedUnits(from, to));

    const profile = A.artistProfile(state.rows, state.artist, { sortBy: state.sortBy });
    const ranking = A.top(sliceOf(state.rows, rangeFrom, rangeTo), 'artist', { sortBy: state.sortBy, limit: 0 });
    const pos = ranking.findIndex((a) => a.name === state.artist) + 1;
    const [total, totalSub] = msPlays(details);
    const [now, nowSub] = pos ? msPlays(ranking[pos - 1]) : ['—', 'brak odsłuchów'];
    const [best, bestSub] = msPlays(profile.bestMonth);

    tintSheet(artistUrl(state.artist), state.artist);
    top.innerHTML = `
      <div class="item-head">
        ${artistAvatar(details.artist, 'avatar--item avatar--round')}
        <div class="item-id">
          <span class="item-kicker">Wykonawca</span>
          <h3 class="artist-name">${esc(details.artist)}</h3>
          <span class="item-lead">${pos ? `<b>#${pos}</b> w Twojej topce ${periodName()}` : `Nie słuchany ${periodName()}`}</span>
          <span class="item-actions">${listenLink('artist', { name: details.artist }, { text: true })}<button type="button" class="listen-btn listen-btn--text listen-btn--soft" data-share-artist><svg class="ico" aria-hidden="true"><use href="#i-upload"/></svg><span>Obrazek</span></button></span>
        </div>
      </div>
      <dl class="stats">
        ${stat('Łącznie', total, totalSub)}
        ${stat(cap(periodName()), now, nowSub)}
        ${stat('Najlepszy miesiąc', monthLabel(profile.bestMonth.month), `${best} · ${bestSub}`)}
        ${stat('Pierwszy odsłuch', fmtDate(details.first), `ostatni: ${fmtDate(details.last)}`)}
      </dl>`;
    // Stała struktura (wykres nie jest tworzony od nowa — dzięki temu animuje się tylko przy zmianie danych).
    if (!document.getElementById('artist-chart')) {
      body.innerHTML = `
        <div id="artist-chart"></div>
        <div id="artist-compare" class="compare"></div>
        <div id="artist-extra"></div>
        <div id="artist-tracks"></div>`;
    }
    const alb = profile.album;
    const metric = state.sortBy === 'plays' ? 'plays' : 'ms';
    const maxYear = Math.max(1, ...profile.years.map((y) => y[metric]));
    document.getElementById('artist-extra').innerHTML = `
      ${alb ? `<h4 class="sub-title">Ulubiony album</h4>
      <button type="button" class="album-row" data-item="album" data-key="${encodeURIComponent(alb.key)}">
        ${coverAvatar(alb.name, details.artist, alb.name, 'avatar--album')}
        <span class="track-text"><span class="track-name">${esc(alb.name)}</span><span class="track-sub">${msPlays(alb).join(' · ')}</span></span>
        <svg class="ico" aria-hidden="true"><use href="#i-back"/></svg>
      </button>` : ''}
      <h4 class="sub-title">Miejsce w Twojej topce rok po roku</h4>
      <ol class="years">${profile.years.map((y) => `<li${y.rank ? ` title="${y.rank}. z ${nf.format(y.of)} wykonawców"` : ' class="is-none"'}>
        <span class="years-y">${y.year}</span>
        <b class="years-rank${y.rank && y.rank <= 3 ? ' is-top' : ''}">${y.rank ? `#${nf.format(y.rank)}` : '—'}</b>
        <span class="years-bar" aria-hidden="true"><i style="width:${((y[metric] / maxYear) * 100).toFixed(1)}%"></i></span>
        <span class="years-val">${y.rank ? msPlays(y)[0] : 'nie słuchany'}</span></li>`).join('')}</ol>`;

    // Lista utworów trzyma się tego samego przełącznika „Cały czas / Wybrany zakres” co wykres.
    const tracks = state.artistSpan === 'all' ? profile.tracks
      : A.top(sliceOf(state.rows, rangeFrom, rangeTo).filter((r) => r.artist === state.artist), 'track', { sortBy: state.sortBy, limit: 0 });
    const perAlbum = new Map(); // „Singiel” tylko, gdy z albumu o tej samej nazwie znasz jeden utwór
    for (const t of profile.tracks) perAlbum.set(t.album, (perAlbum.get(t.album) || 0) + 1);
    const shownTracks = state.artistMore ? tracks : tracks.slice(0, 10);
    document.getElementById('artist-tracks').innerHTML = `
      <h4 class="sub-title">Utwory <small>${nf.format(tracks.length)} ${state.artistSpan === 'all' ? 'od początku' : periodName()}</small></h4>
      ${trackList(shownTracks, 'track', null, (it) => (!it.album ? it.artist : it.album === it.name && perAlbum.get(it.album) === 1 ? 'Singiel' : it.album))}
      ${tracks.length > 10 ? `<button type="button" class="more-btn" data-artist-more>${state.artistMore ? 'Zwiń do 10' : `Pokaż wszystkie (${nf.format(tracks.length)})`}</button>` : ''}`;
    enter(document.getElementById('artist-tracks'), `${state.artist}|${state.artistSpan}|${dataSig()}`);

    const palette = [SPOTIFY_GREEN, ...SERIES_COLORS.filter((c) => c !== '#0aac23')];
    const all = [{ name: state.artist, color: palette[0], main: true }, ...compared.map((c, i) => ({ name: c.name, color: palette[i + 1] }))];
    const quick = A.top(sliceOf(state.rows, rangeFrom, rangeTo), 'artist', { sortBy: state.sortBy, limit: 8 })
      .map((it) => it.name).filter((n) => !all.some((a) => a.name === n)).slice(0, 3);
    const canAdd = compared.length < 4;
    document.getElementById('artist-compare').innerHTML = `
      ${compared.length ? `<div class="legend" aria-label="Legenda — kliknij, by pokazać lub ukryć">${legendHtml(all.map((a) => ({ ...a, on: !state.compareHidden.has(a.name), removable: !a.main })), { removable: true })}</div>` : ''}
      ${canAdd ? `<div class="compare-add"><span class="compare-label">Porównaj z</span>
        ${quick.map((n) => `<button type="button" class="chip chip--sm" data-add="${esc(n)}">+ ${esc(n)}</button>`).join('')}
        <div class="combo combo--sm"><input id="compare-input" class="field-input field-input--sm" data-combo="compare" placeholder="inny wykonawca…" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-label="Dodaj wykonawcę do porównania" /></div></div>` : ''}`;

    const shown = all.filter((a) => !state.compareHidden.has(a.name));
    const names = new Set(shown.map((a) => a.name));
    const own = state.rows.filter((r) => names.has(r.artist));
    const tl = A.timeline(own, from, to, unit, shown.map((a) => ({ key: a.name, match: (r) => r.artist === a.name })));
    const chartEl = document.getElementById('artist-chart');
    if (!shown.length) { chartEl.innerHTML = '<p class="no-data">Włącz kogoś w legendzie.</p>'; chartEl._chartPrev = null; return; }
    C.lineChart(chartEl, {
      buckets: tl.buckets,
      unit,
      area: true,
      series: shown.map((a, i) => ({ name: a.name, color: a.color, values: tl.series[i].values }))
    });
  }

  function selectArtist(name, open) {
    if (name !== state.artist) state.artistMore = false;
    if (open && name !== state.artist) { state.compare = []; state.compareHidden.clear(); }
    state.artist = name;
    savePrefs();
    if (open) openSheet();
    const { from, to } = currentBounds();
    renderArtist(from, to);
    document.getElementById('sheet-title').textContent = state.artist;
  }


  // ─────────────────────────────────────────────────────── OBRAZEK WYKONAWCY
  let shareJob = 0, shareFile = null; // plik musi być gotowy przed stuknięciem „Wyślij” (tego wymaga iPhone)
  async function openShare() {
    const P = window.SpotiPoster, name = state.artist, mine = ++shareJob;
    const d = A.artistDetails(state.rows, name);
    if (!d.first) return;
    const prof = A.artistProfile(state.rows, name, { sortBy: 'ms' });
    const box = document.getElementById('share-poster'), btn = document.getElementById('share-send');
    if (shareFile) URL.revokeObjectURL(shareFile.url);
    shareFile = null;
    box.innerHTML = '<span class="spinner" aria-hidden="true"></span>';
    btn.disabled = true;
    btn.textContent = P.canShare() ? 'Wyślij obrazek' : 'Pobierz obrazek';
    document.getElementById('share-status').textContent = '';
    openDialog('share-panel');
    const photo = await P.loadPhoto(artistUrl(name));
    const tracks = prof.tracks.slice().sort((a, b) => b.plays - a.plays);
    const canvas = P.drawArtist({
      name: d.artist, est: state.rows.some((r) => r.est && r.artist === d.artist), minutes: minutes(d.ms), plays: d.plays,
      playsLabel: plural(d.plays, 'odtworzenie', 'odtworzenia', 'odtworzeń'), since: new Date(d.first).getFullYear(),
      best: P.bestRank(prof.years), tracks: tracks.slice(0, 3)
    }, photo, { nf });
    const file = await P.toFile(canvas, `${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'wykonawca'}.png`);
    if (mine !== shareJob || !file) return;
    shareFile = file;
    box.innerHTML = `<img src="${file.url}" alt="Obrazek: ${esc(d.artist)}">`;
    btn.disabled = false;
  }
  function wireShare() {
    document.getElementById('artist-top').addEventListener('click', (e) => { if (e.target.closest('[data-share-artist]')) openShare(); });
    document.getElementById('share-send').addEventListener('click', async () => {
      if (shareFile && await window.SpotiPoster.send(shareFile)) document.getElementById('share-status').textContent = 'Obrazek zapisany w pobranych.';
    });
  }

  // ─────────────────────────────────────────────────────── KARTA UTWORU / ALBUMU
  /** Klik w utwór/album (wiersz z data-item) otwiera jego kartę. Zwraca true, gdy obsłużono. */
  function pickItem(e) {
    if (e.type === 'keydown' && e.key !== 'Enter') return false;
    const el = e.target.closest('[data-item][data-key]');
    if (!el) return false;
    openItem(el.dataset.item, decodeURIComponent(el.dataset.key));
    return true;
  }
  function openItem(kind, key) {
    state.item = { kind, key };
    state.itemUnit = null;
    openSheet('item');
    renderItem(true);
  }
  /** Krzywa życia: rozkręcanie, szczyt, znudzenie (I.lifeCurve). */
  function lifeHtml(c) {
    if (!c) return '';
    const end = c.faded === null ? ['Jeszcze nie', `trwa od szczytu: ${plSpan(c.lifeDays)}`] : [`Po ${plSpan(c.lifeDays)}`, c.comeback ? `powrót: ${monthLabel(c.comeback).toLowerCase()}` : fmtDate(c.faded)];
    return `<div class="life"><h4 class="sub-title">Krzywa życia</h4>
      <dl class="stats stats--life">${stat('Rozkręcanie', c.riseDays < 7 ? 'Od razu' : plSpan(c.riseDays), `od ${fmtDate(c.first)}`)}${stat('Szczyt', `${nf.format(c.peak.n)} odtw.`, fmtSpan(c.peak.from, c.peak.to + 1))}${stat('Znudzenie', end[0], end[1])}</dl>
      <div id="life-chart" aria-label="Odtworzenia w czasie"></div></div>`;
  }
  function drawLife(c, rows) {
    const DAY = 86_400_000, end = state.rows[state.rows.length - 1].t;
    const from = Math.max(c.first, c.peak.from - 84 * DAY);
    const to = Math.min(end, (c.faded === null ? end : c.faded) + 56 * DAY) + 1;
    const days = (to - from) / DAY;
    const unit = days <= 45 ? 'day' : days <= 420 ? 'week' : 'month';
    const buckets = A.bucketList(from, to, unit), at = new Map(buckets.map((b, i) => [b, i]));
    const values = buckets.map(() => 0);
    for (const r of rows) if (r.t >= from && r.t < to && r.ms >= A.MIN_STREAM_MS) values[at.get(A.bucketStart(r.t, unit))]++;
    C.lineChart(document.getElementById('life-chart'), { buckets, unit, bars: true, count: true, height: 170, series: [{ name: 'Odtworzenia', color: SPOTIFY_GREEN, values }] });
  }
  function albumLine(rows) {
    const a = I.albumHabits(rows)[0];
    if (!a) return '';
    const text = a.kind === 'whole' ? `<b>Słuchasz w całości.</b> Ciągiem poleciał ${nf.format(a.runs)} ${a.runs === 1 ? 'raz' : 'razy'}.`
      : a.kind === 'few' ? `<b>Album dla dwóch utworów.</b> ${esc(a.top[0].name)} i ${esc(a.top[1].name)} to ${pctOf(a.topShare)} odtworzeń.`
        : '<b>Trochę stąd, trochę stamtąd.</b> Różne utwory, ale rzadko po kolei.';
    return `<p class="album-line">${text}</p>`;
  }
  let itemCache = { rows: null, key: '', d: null };
  /** „Co po czym”: co zwykle leci zaraz po tym utworze (I.playedAfter). */
  function afterHtml(a) {
    if (!a.list.length && a.again < 2) return '';
    const times = (n) => `${nf.format(n)} razy`;
    return `<div class="block-head"><h4 class="sub-title">Co po nim włączasz</h4>${a.again >= 2 ? `<span class="section-hint">jeszcze raz to samo: ${times(a.again)}</span>` : ''}</div>
      ${a.list.length ? `<ol class="tracklist">${a.list.map((it, i) => pickedTrackRow(it, i, esc(it.artist), `${times(it.times)} <small>${Math.max(1, Math.round((it.times / a.total) * 100))}% przypadków</small>`)).join('')}</ol>` : ''}`;
  }
  function renderItem(fresh) {
    const box = document.getElementById('item-card');
    const { kind, key } = state.item;
    if (itemCache.rows !== state.rows || itemCache.key !== `${kind}|${key}`) itemCache = { rows: state.rows, key: `${kind}|${key}`, d: A.itemDetails(state.rows, kind, key) };
    const d = itemCache.d;
    if (!d) { box.innerHTML = '<p class="no-data">Brak odsłuchów.</p>'; return; }
    document.getElementById('sheet-title').textContent = d.name;
    const { from: rf, to: rt } = currentBounds();
    const inRange = sliceOf(d.rows, rf, rt);
    const rs = A.summary(inRange, rf, rt);
    const rankList = A.top(sliceOf(state.rows, rf, rt), kind, { sortBy: state.sortBy, limit: 0 });
    const pos = rankList.findIndex((x) => x.key === key) + 1;
    const [total, totalSub] = msPlays(d);
    const [now, nowSub] = rs.ms ? msPlays(rs) : ['—', 'brak odsłuchów'];
    const from = A.bucketStart(d.first, 'day');
    const to = A.bucketStart(state.rows[state.rows.length - 1].t, 'day') + 86_400_000;
    const auto = to - from > 400 * 86_400_000 ? 'month' : to - from > 70 * 86_400_000 ? 'week' : 'day';
    const unit = pickUnit(state.itemUnit || auto, from, to);
    const title = kind === 'album' ? d.name : `${d.name} ${d.artist}`;
    const ofTrack = kind === 'track' ? d.name : '';
    tintSheet(coverUrl(d.artist, d.album, ofTrack), title);
    const skipPct = d.plays + d.skips ? Math.round((d.skips / (d.plays + d.skips)) * 100) : 0;
    const life = kind === 'track' ? I.lifeCurve(d.rows, state.rows[state.rows.length - 1].t) : null;
    if (kind === 'track' && !itemCache.after) itemCache.after = I.playedAfter(state.rows, key);
    const after = kind === 'track' ? itemCache.after : null;
    box.innerHTML = `
      <div class="item-head">
        ${coverAvatar(title, d.artist, d.album, 'avatar--item', ofTrack)}
        <div class="item-id">
          <span class="item-kicker">${kind === 'album' ? 'Album' : 'Utwór'}</span>
          <h3 class="artist-name">${esc(d.name)}</h3>
          <span class="item-links"><button type="button" class="link-chip" data-goto-artist="${esc(d.artist)}">${artistAvatar(d.artist, 'avatar--xs')}<span class="lc-t">${esc(d.artist)}</span></button>
          ${kind === 'track' && d.album ? `<button type="button" class="link-chip" data-item="album" data-key="${encodeURIComponent(A.keyOf('album', d.rows[0]))}"><span class="lc-t">${esc(d.album)}</span></button>` : ''}</span>
          <span class="item-lead">${pos ? `<b>#${pos}</b> w Twojej topce ${periodName()}` : `Nie słuchany ${periodName()}`}</span>
          ${listenLink(kind, { name: d.name, artist: d.artist, album: d.album, uri: d.rows[0].uri }, { text: true })}
        </div>
      </div>
      <dl class="stats stats--3">
        ${stat('Łącznie', total, totalSub)}
        ${stat(cap(periodName()), now, nowSub)}
        ${stat('Najlepszy dzień', d.bestDay ? fmtDate(d.bestDay.day) : '—', d.bestDay ? `${nf.format(d.bestDay.plays)} odtw.` : '')}
        ${stat('Pierwszy odsłuch', fmtDate(d.first), `ostatni: ${fmtDate(d.last)}`)}
        ${stat('Dni ze słuchaniem', nf.format(d.days), kind === 'album' ? `utwory: ${nf.format(d.tracks.length)}` : '')}
        ${stat('Pominięcia', `${skipPct}%`, d.skipKnown ? `przewinięte: ${nf.format(d.skipFwd)} z ${nf.format(d.skipKnown)}` : `${nf.format(d.skips)} poniżej 30 s`)}
      </dl>
      ${kind === 'track' ? lifeHtml(life) : albumLine(d.rows)}
      ${after ? afterHtml(after) : ''}
      <div class="block-head"><h4 class="sub-title">Słuchanie w czasie</h4>
        <div class="seg seg--sm" id="item-unit" role="group" aria-label="Agregacja"><button type="button" data-unit="day">Dni</button><button type="button" data-unit="week">Tyg.</button><button type="button" data-unit="month">Mies.</button></div></div>
      <div id="item-chart"></div>
      ${kind === 'album' ? `<h4 class="sub-title">Utwory z albumu <small>od początku</small></h4><div id="item-tracks">${trackList(d.tracks, 'track')}</div>` : ''}`;
    syncSeg('item-unit', 'unit', unit, allowedUnits(from, to));
    const tl = A.timeline(d.rows, from, to, unit, [{ key: d.name, match: () => true }]);
    C.lineChart(document.getElementById('item-chart'), { buckets: tl.buckets, unit, area: true, series: [{ name: d.name, color: SPOTIFY_GREEN, values: tl.series[0].values }] });
    if (life) drawLife(life, d.rows);
    if (fresh) enter(box, `${kind}|${key}|${Date.now()}`);
  }
  function wireItem() {
    const box = document.getElementById('item-card');
    box.addEventListener('click', (e) => {
      const a = e.target.closest('[data-goto-artist]');
      if (a) { selectArtist(a.dataset.gotoArtist, true); return; }
      const u = e.target.closest('#item-unit button');
      if (u && !u.disabled) { state.itemUnit = u.dataset.unit; renderItem(); return; }
      pickItem(e);
    });
    box.addEventListener('keydown', pickItem);
  }

  // ─────────────────────────────────────────────────────── TY I ZNAJOMY
  /** Inne konta z danymi (na GitHubie albo w tej przeglądarce). Przy jednym koncie sekcji nie ma. */
  function friendSlots() {
    return [1, 2, 3, 4, 5].filter((n) => n !== state.slot && (slotHasData(n) || localSlots.has(n)));
  }
  async function loadFriendRows(slot) {
    let exp = [];
    let stored = null;
    try { stored = await loadData(slot); } catch { /* brak IndexedDB */ }
    if (stored && stored.rows && !(stored.meta && stored.meta.demo)) exp = stored.rows;
    const L = window.SpotiLive;
    const acc = accountOf(slot);
    if (L && acc.export && (!exp.length || acc.export.importedAt > ((stored && stored.meta && stored.meta.importedAt) || 0) + 1000)) {
      try { exp = await L.loadExportRows(acc); } catch { /* zostaje lokalny */ }
    }
    let live = state.liveCache.get(slot) || [];
    if (L && !live.length && acc.files && acc.files.length) {
      try { live = A.normalizeRows(await L.loadRows(acc)).rows; state.liveCache.set(slot, live); } catch { /* bez automatu */ }
    }
    const end = exp.length ? exp[exp.length - 1].t : -Infinity;
    return exp.concat(I.calibrateLive(exp, live.filter((r) => r.t > end)));
  }
  const DEMO_FRIEND = 9; // „znajomy” w danych przykładowych
  let demoFriend = null;
  function friendRowsOf(slot) {
    if (slot === DEMO_FRIEND) return (demoFriend ||= demoRows(4242, true));
    const got = state.friendRows.get(slot);
    if (Array.isArray(got)) return got;
    if (!got) {
      state.friendRows.set(slot, loadFriendRows(slot).then((rows) => { state.friendRows.set(slot, rows); scheduleRender(); }, () => state.friendRows.set(slot, [])));
    }
    return null;
  }
  const swatCache = new WeakMap(); // moje wiersze -> { other, data }
  let lastFriendArgs = null;
  function swatOf(mine, other) {
    const old = swatCache.get(mine);
    if (old && old.other === other) return old.data;
    const data = { mine: I.matchmaker(mine, other), theirs: I.matchmaker(other, mine), first: I.whoWasFirst(mine, other, { limit: 0 }) };
    swatCache.set(mine, { other, data });
    return data;
  }
  /** Muzyczny swat i „kto był pierwszy”: cała historia obu osób, niezależnie od okresu. */
  function swatHtml(mine, other, meName, frName) {
    const s = swatOf(mine, other);
    const rec = (t) => `<li class="fr-row fr-row--rec">${coverAvatar(`${t.name} ${t.artist}`, t.artist, t.album, 'avatar--cover')}
      <span class="track-text"><span class="track-name">${esc(t.name)}</span><span class="track-sub">${esc(t.artist)}</span></span>
      <span class="track-val">${nf.format(t.plays)} odtw.</span>${listenLink('track', { name: t.name, artist: t.artist, uri: t.uri })}</li>`;
    const col = (title, list, id, empty) => {
      const text = `${title}\n${list.slice(0, 10).map((t) => `${t.artist}: ${t.name}`).join('\n')}`;
      return `<div><div class="block-head"><h3 class="sub-title">${esc(title)}</h3>${list.length ? `<button type="button" class="btn btn--ghost btn--sm" data-copy="${esc(text)}">Kopiuj listę</button>` : ''}</div>
        ${list.length ? `<ol class="fr-list">${list.slice(0, listLimit(id)).map(rec).join('')}</ol>${moreButtons(id, list.length)}` : `<p class="no-data">${empty}</p>`}</div>`;
    };
    const f = s.first;
    return `<div class="fr-block"><h3 class="fr-h">Muzyczny swat</h3>
        <p class="duo-lead">Ulubione utwory jednej osoby, których druga nigdy nie włączyła, choć słucha tego wykonawcy.</p>
        <div class="fr-lists">${col(`Dla: ${frName}`, s.mine, 'swatA', 'Brak poleceń: za mało wspólnych wykonawców.')}${col(`Dla: ${meName}`, s.theirs, 'swatB', 'Brak poleceń: za mało wspólnych wykonawców.')}</div></div>
      ${f.list.length ? `<div class="fr-block"><h3 class="fr-h">Kto był pierwszy</h3>
        <p class="duo-lead">Kto wcześniej włączył wspólnego wykonawcę: <b class="fr-a">${esc(meName)} ${nf.format(f.a)}</b>, <b class="fr-b">${esc(frName)} ${nf.format(f.b)}</b>.</p>
        <ol class="fr-list">${f.list.slice(0, listLimit('first')).map((x) => `<li class="fr-row" data-artist="${esc(x.name)}" tabindex="0" role="button">${artistAvatar(x.name, 'avatar--cover avatar--round')}
          <span class="track-text"><span class="track-name">${esc(x.name)}</span><span class="track-sub">${fmtDate(x[x.first])}</span></span>
          <span class="track-val"><b class="fr-${x.first}">${esc(x.first === 'a' ? meName : frName)}</b> <small>${x.days ? `${plSpan(x.days)} wcześniej` : 'tego samego dnia'}</small></span></li>`).join('')}</ol>${moreButtons('first', f.list.length)}</div>` : ''}`;
  }
  function renderFriend(slice, from, to) {
    if (slice) lastFriendArgs = [slice, from, to]; else if (lastFriendArgs) [slice, from, to] = lastFriendArgs; else return;
    const slots = isDemo() ? [DEMO_FRIEND] : friendSlots();
    document.getElementById('friend-hint').classList.toggle('hidden', !slots.length);
    if (!slots.length) {
      document.getElementById('friend-pick').classList.add('hidden');
      const free = [1, 2, 3, 4, 5].find((n) => n !== state.slot && !slotHasData(n) && !localSlots.has(n)) || 2;
      document.getElementById('friend-body').innerHTML = `<div class="friend-invite"><p>Dodaj pierwszą osobę, a zobaczysz zgodność gustu, wspólnych wykonawców i wspólne utwory.</p>${inviteHtml(free)}
        <button type="button" class="btn btn--outline btn--sm" data-login="${free}">Mam plik z eksportem tej osoby</button></div>`;
      return;
    }
    if (!slots.includes(state.friend)) state.friend = slots[0];
    const f = state.friend;
    const pick = document.getElementById('friend-pick');
    pick.classList.toggle('hidden', slots.length < 2);
    pick.innerHTML = slots.map((n) => `<button type="button" data-friend="${n}" class="${n === f ? 'is-active' : ''}" aria-pressed="${n === f}">${esc(accountName(n) || `Konto ${n}`)}</button>`).join('');
    const body = document.getElementById('friend-body');
    const rows = friendRowsOf(f);
    const meName = isDemo() ? 'Ty' : accountName(state.slot) || 'Ty';
    const frName = isDemo() ? 'Ola' : accountName(f) || `Konto ${f}`;
    if (!rows) { body.innerHTML = `<p class="no-data">Wczytuję historię: ${esc(frName)}…</p>`; return; }
    const other = sliceOf(rows, from, to);
    if (!other.length || !slice.length) { body.innerHTML = `<p class="no-data">${esc(other.length ? meName : frName)}: brak odsłuchów w tym okresie.</p>${swatHtml(state.rows, rows, meName, frName)}`; return; }
    const c = A.compareUsers(slice, other, { limit: 25 });
    const duel = (label, a, b, fmt) => {
      const tot = a + b || 1;
      return `<div class="duel"><div class="duel__label">${label}</div>
        <div class="duel__vals"><b class="${a >= b ? 'is-win' : ''}">${fmt(a)}</b><b class="${b > a ? 'is-win' : ''}">${fmt(b)}</b></div>
        <div class="duel__bar"><span style="width:${(a / tot) * 100}%"></span><span style="width:${(b / tot) * 100}%"></span></div></div>`;
    };
    const minFmt = (v) => `${nf.format(minutes(v))} min`;
    const share = (x) => `${Math.round(x * 1000) / 10}%`;
    const maxOf = (list) => Math.max(1e-9, ...list.map((x) => Math.max(x.a.share, x.b.share)));
    const scaleA = maxOf(c.artists), scaleT = maxOf(c.tracks);
    const row = (it, kind) => `<li class="fr-row" ${kind === 'artist' ? `data-artist="${esc(it.name)}"` : `data-artist="${esc(it.artist)}" data-item="track" data-key="${encodeURIComponent(it.key)}"`} tabindex="0" role="button">
        ${kind === 'artist' ? artistAvatar(it.name, 'avatar--cover avatar--round') : coverAvatar(`${it.name} ${it.artist}`, it.artist, it.album, 'avatar--cover')}
        <span class="track-text"><span class="track-name">${esc(it.name)}</span>${kind === 'track' ? `<span class="track-sub">${esc(it.artist)}</span>` : ''}
          <span class="fr-bars"><span class="fr-bar fr-bar--a" style="--w:${(it.a.share / (kind === 'artist' ? scaleA : scaleT)) * 100}%"></span><span class="fr-bar fr-bar--b" style="--w:${(it.b.share / (kind === 'artist' ? scaleA : scaleT)) * 100}%"></span></span></span>
        <span class="fr-vals"><span class="fr-a">${minFmt(it.a.ms)}</span><span class="fr-b">${minFmt(it.b.ms)}</span></span>
        ${listenLink(kind, kind === 'artist' ? { name: it.name } : { name: it.name, artist: it.artist, album: it.album, uri: it.uri })}</li>`;
    const verdict = c.score >= 60 ? 'Bardzo podobny gust' : c.score >= 35 ? 'Sporo wspólnego' : c.score >= 15 ? 'Trochę wspólnego' : 'Zupełnie inne klimaty';
    body.innerHTML = `
      <div class="fr-top">
        <p class="fr-verdict"><b>${c.score}%</b> zgodności <small>${verdict}, wspólni wykonawcy: ${nf.format(c.sharedArtists)}</small></p>
        ${musicUi.venn(slice, other, meName, frName)}
        <div class="duels">
          ${duel('Minuty', slice.length ? c.a.ms : 0, c.b.ms, minFmt)}
          ${duel('Odtworzenia', c.a.plays, c.b.plays, (v) => nf.format(v))}
          ${duel('Wykonawcy', c.a.artists, c.b.artists, (v) => nf.format(v))}
        </div>
      </div>
      <div class="fr-lists">
        <div><h3 class="sub-title">Wspólni wykonawcy <span class="fr-key"><i class="fr-a"></i>${esc(meName)} <i class="fr-b"></i>${esc(frName)}</span></h3>
          ${c.artists.length ? `<ol class="fr-list">${c.artists.slice(0, listLimit('frA')).map((x) => row(x, 'artist')).join('')}</ol>${moreButtons('frA', c.artists.length)}` : '<p class="no-data">Brak wspólnych wykonawców.</p>'}</div>
        <div><h3 class="sub-title">Wspólne utwory</h3>
          ${c.tracks.length ? `<ol class="fr-list">${c.tracks.slice(0, listLimit('frT')).map((x) => row(x, 'track')).join('')}</ol>${moreButtons('frT', c.tracks.length)}` : '<p class="no-data">Brak wspólnych utworów.</p>'}</div>
      </div>
      ${swatHtml(state.rows, rows, meName, frName)}`;
    enter(body, `${dataSig()}|${f}`);
  }
  function wireFriend() {
    document.getElementById('friend-pick').addEventListener('click', (e) => {
      const b = e.target.closest('[data-friend]');
      if (!b) return;
      state.friend = Number(b.dataset.friend);
      const { from, to } = currentBounds();
      renderFriend(sliceOf(state.rows, from, to), from, to);
    });
    const body = document.getElementById('friend-body');
    const go = (e) => {
      if (pickItem(e)) return;
      if (e.type === 'keydown' && e.key !== 'Enter') return;
      const el = e.target.closest('[data-artist]');
      if (el) selectArtist(el.dataset.artist, true);
    };
    body.addEventListener('click', go);
    body.addEventListener('keydown', go);
  }

  // ─────────────────────────────────────────────────────── PORÓWNANIE DWÓCH OKRESÓW
  const CMP_KEY = 'ss_compare';
  const CMP_ROLLING = [['28d', 'Ostatnie 28 dni'], ['p28d', 'Poprzednie 28 dni'], ['6m', 'Ostatnie 6 miesięcy'], ['p6m', 'Poprzednie 6 miesięcy']];
  let cmp = null;
  function cmpPrefs() {
    if (cmp) return cmp;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(CMP_KEY) || 'null'); } catch { /* ignoruj */ }
    cmp = { kind: 'artist', a: '', b: '', dates: {}, ...(saved && typeof saved === 'object' ? saved : {}) };
    return cmp;
  }
  function saveCmp() {
    try { localStorage.setItem(CMP_KEY, JSON.stringify(cmp)); } catch { /* ignoruj */ }
  }
  /** Granice [from, to) jednej strony porównania; null, gdy własne daty są niepełne lub złe. */
  function cmpBounds(side) {
    const id = cmp[side];
    const rows = state.rows;
    const anchor = rows[rows.length - 1].t;
    if (id.startsWith('y:')) return A.rangeBounds('year', anchor, { year: Number(id.slice(2)) });
    if (id === 'custom') {
      const { from: f, to: t } = cmp.dates[side] || {};
      if (validateCustom(f, t)) return null;
      const end = new Date(parseDay(t));
      return { from: parseDay(f), to: new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1).getTime() };
    }
    const prev = id[0] === 'p';
    const kind = prev ? id.slice(1) : id;
    const now = A.rangeBounds(kind, anchor);
    if (!prev) return now;
    // „Poprzednie” = tyle samo czasu tuż przed bieżącym okresem.
    if (kind === '6m') {
      const d = new Date(now.from);
      return { from: new Date(d.getFullYear(), d.getMonth() - 6, d.getDate()).getTime(), to: now.from };
    }
    return { from: now.from - (now.to - now.from), to: now.from };
  }
  const cmpName = (id, b) => (id.startsWith('y:') ? id.slice(2) : id === 'custom' ? (b ? fmtSpan(b.from, b.to) : 'Własne daty') : CMP_ROLLING.find((x) => x[0] === id)[1]);

  function syncCmpPicks() {
    const years = A.yearsIn(state.rows);
    const valid = (id) => id === 'custom' || CMP_ROLLING.some((x) => x[0] === id) || (id.startsWith('y:') && years.includes(Number(id.slice(2))));
    // Domyślnie dwa ostatnie lata, a przy historii z jednego roku — 28 dni do poprzednich 28.
    const defaults = years.length > 1 ? { a: `y:${years[1]}`, b: `y:${years[0]}` } : { a: 'p28d', b: '28d' };
    const opt = (v, label) => `<option value="${v}">${label}</option>`;
    const html = `<optgroup label="Lata">${years.map((y) => opt(`y:${y}`, y)).join('')}</optgroup><optgroup label="Od ostatniego odsłuchu">${CMP_ROLLING.map((x) => opt(...x)).join('')}</optgroup>${opt('custom', 'Własne daty…')}`;
    ['a', 'b'].forEach((side) => {
      const sel = document.querySelector(`.cmp-select[data-side="${side}"]`);
      if (sel.dataset.sig !== html) { sel.innerHTML = html; sel.dataset.sig = html; }
      // Zapamiętany rok może nie istnieć na tym koncie — pokazujemy domyślny, nie kasując wyboru.
      sel.value = valid(cmp[side]) ? cmp[side] : defaults[side];
      cmp[side] = sel.value;
      const box = document.querySelector(`.cmp-dates[data-dates="${side}"]`);
      box.classList.toggle('hidden', cmp[side] !== 'custom');
      box.querySelectorAll('input').forEach((i) => {
        i.max = isoDay(Date.now());
        const v = (cmp.dates[side] || {})[i.dataset.end] || '';
        if (document.activeElement !== i) i.value = v;
      });
    });
  }

  function renderCompare() {
    cmpPrefs();
    const stored = { a: cmp.a, b: cmp.b };
    syncCmpPicks();
    syncSeg('cmp-kind', 'kind', cmp.kind);
    const body = document.getElementById('cmp-body');
    const ba = cmpBounds('a'), bb = cmpBounds('b');
    const ids = { a: cmp.a, b: cmp.b };
    // Wartości domyślne nie nadpisują tego, co ktoś zapisał (np. rok z innego konta).
    Object.assign(cmp, { a: stored.a || ids.a, b: stored.b || ids.b });
    if (!ba || !bb) { body.innerHTML = '<p class="no-data">Wybierz obie daty: od i do.</p>'; return; }
    const ra = sliceOf(state.rows, ba.from, ba.to), rb = sliceOf(state.rows, bb.from, bb.to);
    const na = cmpName(ids.a, ba), nb = cmpName(ids.b, bb);
    if (!ra.length || !rb.length) { body.innerHTML = `<p class="no-data">Brak odsłuchów w okresie: ${esc(!ra.length ? na : nb)}.</p>`; return; }
    const c = A.compareRanks(ra, rb, cmp.kind, { sortBy: state.sortBy, limit: 10 });
    const sa = A.summary(ra, ba.from, ba.to), sb = A.summary(rb, bb.from, bb.to);
    const total = (label, a, b) => {
      const pct = a ? Math.round(((b - a) / a) * 100) : 0;
      return `<div class="cmp-total"><span class="cmp-total__label">${label}</span><span class="cmp-total__vals">${nf.format(a)} → <b>${nf.format(b)}</b></span><span class="cmp-delta ${pct > 0 ? 'is-up' : pct < 0 ? 'is-down' : ''}">${pct > 0 ? '+' : ''}${nf.format(pct)}%</span></div>`;
    };
    const val = (e) => (state.sortBy === 'plays' ? `${nf.format(e.plays)} odtw.` : `${nf.format(minutes(e.ms))} min`);
    const badge = (e, side) => {
      if (side === 'a') return e.dropped ? `<span class="cmp-badge is-down">wypada${e.otherRank ? ` → #${nf.format(e.otherRank)}` : ''}</span>` : '';
      if (e.status === 'new') return '<span class="cmp-badge is-new">nowość</span>';
      if (e.status === 'same') return '<span class="cmp-badge">bez zmian</span>';
      return `<span class="cmp-badge is-${e.status}" title="Było #${e.prevRank}">${e.status === 'up' ? '▲' : '▼'} ${nf.format(Math.abs(e.move))}</span>`;
    };
    const row = (e, side) => {
      const attrs = cmp.kind === 'artist' ? `data-artist="${esc(e.name)}"` : `data-artist="${esc(e.artist)}" data-item="${cmp.kind}" data-key="${encodeURIComponent(e.key)}"`;
      const pic = cmp.kind === 'artist' ? artistAvatar(e.name, 'avatar--cover avatar--round') : coverAvatar(`${e.name} ${e.artist}`, e.artist, e.album, 'avatar--cover');
      return `<li class="cmp-row${side === 'a' && e.dropped ? ' is-dropped' : ''}" ${attrs} tabindex="0" role="button" title="${esc(e.name)}">
        <span class="cmp-rank">${e.rank}</span>${pic}
        <span class="cmp-text"><span class="track-name">${esc(e.name)}</span>${cmp.kind === 'artist' ? '' : `<span class="track-sub">${esc(e.artist)}</span>`}
          <span class="cmp-meta"><span>${val(e)}</span>${badge(e, side)}</span></span></li>`;
    };
    const col = (list, side, name) => `<div class="cmp-col"><h3 class="sub-title">${esc(name)}</h3><ol class="cmp-list">${list.slice(0, listLimit('compare')).map((e) => row(e, side)).join('')}</ol></div>`;
    const fresh = c.b.filter((e) => e.status === 'new').length;
    const ups = c.b.filter((e) => e.status === 'up').length;
    body.innerHTML = `
      <div class="cmp-totals">${total('Minuty', minutes(sa.ms), minutes(sb.ms))}${total('Odtworzenia', sa.plays, sb.plays)}${total('Wykonawcy', sa.artists, sb.artists)}</div>
      <p class="cmp-verdict">W Top ${c.b.length}: <b>${ups}</b> w górę · <b>${c.entered.length}</b> spoza poprzedniej topki${fresh ? ` (w tym ${fresh} ${plural(fresh, 'całkiem nowy', 'całkiem nowe', 'całkiem nowych')})` : ''} · <b>${c.dropped.length}</b> wypada</p>
      <div class="cmp-cols">${col(c.a, 'a', na)}${col(c.b, 'b', nb)}</div>${moreButtons('compare', Math.max(c.a.length, c.b.length))}`;
    enter(body, `${dataSig()}|${ids.a}|${ids.b}|${cmp.kind}|${ba.from}|${bb.from}`);
  }
  function wireCompare() {
    const sec = document.getElementById('sec-compare');
    sec.addEventListener('change', (e) => {
      const side = e.target.dataset.side;
      if (!side) return;
      if (e.target.matches('select')) {
        cmp[side] = e.target.value;
        // „Własne daty” startują od tego, co było przed chwilą na ekranie.
        if (cmp[side] === 'custom' && !cmp.dates[side]) {
          const { from, to } = currentBounds();
          cmp.dates[side] = { from: isoDay(from), to: isoDay(Math.min(to - 1, Date.now())) };
        }
      } else {
        cmp.dates[side] = { ...cmp.dates[side], [e.target.dataset.end]: e.target.value };
      }
      saveCmp(); renderCompare();
    });
    document.getElementById('cmp-kind').addEventListener('click', (e) => {
      const b = e.target.closest('[data-kind]');
      if (!b) return;
      cmp.kind = b.dataset.kind;
      saveCmp(); renderCompare();
    });
    const body = document.getElementById('cmp-body');
    const go = (e) => {
      if (pickItem(e)) return;
      if (e.type === 'keydown' && e.key !== 'Enter') return;
      const el = e.target.closest('[data-artist]');
      if (el) selectArtist(el.dataset.artist, true);
    };
    body.addEventListener('click', go);
    body.addEventListener('keydown', go);
  }

  // ─────────────────────────────────────────────────────── INTERAKCJE: legendy, porównanie, słupki
  /** Przeliczenie z krótkim przygaszeniem treści — zmiana okresu/sortowania wygląda płynnie, nie „skacze”. */
  function switchRender() {
    const box = document.getElementById('state-data');
    if (reduceMotion()) { render(); return; }
    box.classList.add('is-switching');
    requestAnimationFrame(() => setTimeout(() => {
      render();
      requestAnimationFrame(() => box.classList.remove('is-switching'));
    }, 60));
  }
  function rerenderArtist() {
    const { from, to } = currentBounds();
    renderArtist(from, to);
  }
  function addCompare(raw) {
    const v = String(raw || '').trim();
    if (!v) return;
    const match = A.allArtists(state.rows).find((a) => a.toLowerCase() === v.toLowerCase());
    if (!match || match === state.artist || state.compare.includes(match) || state.compare.length >= 4) return;
    state.compare.push(match);
    state.compareHidden.delete(match);
    rerenderArtist();
  }
  function wireInteractive() {
    wireLegendHighlight('top-legend', 'top-chart');
    wireLegendHighlight('artist-body', 'artist-chart');

    const body = document.getElementById('artist-body');
    body.addEventListener('click', (e) => {
      if (pickItem(e)) return;
      if (e.target.closest('[data-artist-more]')) { state.artistMore = !state.artistMore; rerenderArtist(); return; }
      const add = e.target.closest('[data-add]');
      if (add) { addCompare(add.dataset.add); return; }
      const b = e.target.closest('.legend-item');
      if (!b) return;
      const name = b.dataset.name;
      if (e.target.closest('[data-remove]')) {
        state.compare = state.compare.filter((n) => n !== name);
        state.compareHidden.delete(name);
      } else if (state.compareHidden.has(name)) state.compareHidden.delete(name);
      else state.compareHidden.add(name);
      rerenderArtist();
    });

    // Słupki „Kiedy słuchasz”: najechanie / dotknięcie pokazuje wartość pod wykresem.
    const pick = (box, out, kind) => (e) => {
      const bar = e.target.closest('.bar');
      if (!bar || !whenData) return;
      const i = Number(bar.dataset.i);
      const { r, hh, totalH, share } = whenData;
      box.querySelectorAll('.bar.is-sel').forEach((b) => b.classList.remove('is-sel'));
      bar.classList.add('is-sel');
      const v = kind === 'h' ? r.hours[i] : r.days[i];
      const label = kind === 'h' ? hh(i) : DAY_NAMES[i];
      out.innerHTML = `<b>${label}</b> · ${nf.format(minutes(v))} min${share(v, totalH)}`;
    };
    for (const [id, kind] of [['when-hours', 'h'], ['when-days', 'd']]) {
      const box = document.getElementById(id);
      const out = document.getElementById(`${id}-out`);
      box.addEventListener('pointerover', pick(box, out, kind));
      box.addEventListener('click', pick(box, out, kind));
    }
  }

  // ─────────────────────────────────────────────────────── WYBÓR WYKONAWCY (rozwijana lista z wyszukiwaniem)
  const fold = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
  const combo = { input: null, list: null, items: [], active: -1 };
  function comboMatches(q) {
    const all = A.top(state.rows, 'artist', { sortBy: 'ms', limit: 0 }); // wg łącznego czasu słuchania
    const skip = combo.input && combo.input.dataset.combo === 'compare' ? new Set([state.artist, ...state.compare]) : new Set();
    const f = fold(q.trim());
    if (!f) return all.filter((a) => !skip.has(a.name)).slice(0, 40);
    const starts = [], words = [], inside = [];
    for (const a of all) {
      if (skip.has(a.name)) continue;
      const n = fold(a.name);
      if (n.startsWith(f)) starts.push(a);
      else if (n.split(/[\s\-&,.]+/).some((w) => w.startsWith(f))) words.push(a);
      else if (n.includes(f)) inside.push(a);
      if (starts.length >= 40) break;
    }
    return starts.concat(words, inside).slice(0, 40);
  }
  function comboRender() {
    if (!combo.input) return;
    const q = combo.input.dataset.touched ? combo.input.value : '';
    combo.items = comboMatches(q);
    if (combo.active >= combo.items.length) combo.active = combo.items.length - 1;
    combo.list.innerHTML = combo.items.length
      ? combo.items.map((a, i) => `<li role="option" class="combo-opt${i === combo.active ? ' is-active' : ''}${a.name === state.artist && combo.input.dataset.combo === 'artist' ? ' is-current' : ''}" data-i="${i}" aria-selected="${i === combo.active}">
          ${artistAvatar(a.name, 'avatar--xs')}<span class="combo-name">${esc(a.name)}</span><span class="combo-val">${nf.format(minutes(a.ms))} min</span></li>`).join('')
      : '<li class="combo-empty">Brak takiego wykonawcy w Twojej historii</li>';
    const act = combo.list.querySelector('.is-active');
    if (act) act.scrollIntoView({ block: 'nearest' });
  }
  function comboOpen(input) {
    if (combo.input === input) return;
    comboClose();
    combo.input = input;
    combo.active = -1;
    delete input.dataset.touched;
    combo.list = document.createElement('ul');
    combo.list.className = 'combo-list';
    combo.list.setAttribute('role', 'listbox');
    // pointerdown zamiast click — żeby wybór zdążył przed utratą fokusu
    combo.list.addEventListener('pointerdown', (e) => {
      const li = e.target.closest('[data-i]');
      if (!li) return;
      e.preventDefault();
      comboPick(combo.items[Number(li.dataset.i)]);
    });
    input.closest('.combo').appendChild(combo.list);
    input.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => input.select());
    comboRender();
  }
  function comboClose() {
    if (!combo.input) return;
    combo.input.setAttribute('aria-expanded', 'false');
    if (combo.input.dataset.combo === 'artist') combo.input.value = state.artist;
    if (combo.list) combo.list.remove();
    combo.input = null;
    combo.list = null;
  }
  function comboPick(item) {
    if (!item || !combo.input) return;
    const kind = combo.input.dataset.combo;
    const input = combo.input;
    comboClose();
    input.blur();
    if (kind === 'compare') addCompare(item.name);
    else selectArtist(item.name, true);
  }
  function wireCombo() {
    document.addEventListener('focusin', (e) => { if (e.target.matches('input[data-combo]')) comboOpen(e.target); });
    document.addEventListener('focusout', (e) => { if (e.target === combo.input) setTimeout(() => { if (combo.input && document.activeElement !== combo.input) comboClose(); }, 120); });
    document.addEventListener('pointerdown', (e) => { if (combo.input && !e.target.closest('.combo')) comboClose(); });
    document.addEventListener('input', (e) => {
      if (e.target !== combo.input) return;
      combo.input.dataset.touched = '1';
      combo.active = combo.input.value.trim() ? 0 : -1;
      comboRender();
    });
    document.addEventListener('keydown', (e) => {
      if (!combo.input || e.target !== combo.input) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = combo.items.length;
        if (!n) return;
        combo.active = e.key === 'ArrowDown' ? (combo.active + 1) % n : (combo.active - 1 + n) % n;
        comboRender();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        comboPick(combo.items[Math.max(0, combo.active)]);
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        const input = combo.input;
        comboClose();
        input.blur();
      }
    });
    // Klik w strzałkę otwiera listę
    document.addEventListener('click', (e) => {
      const caret = e.target.closest('.combo-caret');
      if (caret) caret.closest('.combo').querySelector('input').focus();
    });
  }

  // ─────────────────────────────────────────────────────── KOLEJNOŚĆ SEKCJI
  const ORDER_KEY = 'ss_section_order';
  const ORDER_DEFAULT = Object.values(TABS).flatMap((t) => t.secs);
  const ORDER_NAMES = { 'sec-top': 'Topki', 'sec-records': 'Na szczycie', 'sec-when': 'Kiedy słuchasz', 'sec-sessions': 'Sesje słuchania', 'sec-genres': 'Gatunki', 'sec-decades': 'Z jakich lat jest muzyka', 'sec-cal': 'Dzień po dniu', 'sec-discover': 'Nowe w tym okresie', 'sec-kept': 'Co zostało z odkryć', 'sec-gaps': 'Białe plamy', 'sec-albums': 'Album: całość czy single', 'sec-trips': 'Ścieżki dźwiękowe wyjazdów', 'sec-obsess': 'Obsesje i zapomniane hity', 'sec-habits': 'Przewijanie i urządzenia', 'sec-friend': 'Ty i znajomy', 'sec-race': 'Wyścig', 'sec-time': 'Ranking i dwa okresy', 'sec-recent': 'Ostatnio słuchane' };
  function getOrder() {
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(ORDER_KEY) || '[]'); } catch { /* ignoruj */ }
    if (!Array.isArray(saved)) saved = [];
    const ok = saved.filter((id, i) => ORDER_DEFAULT.includes(id) && saved.indexOf(id) === i);
    // Sekcja, której nie ma w zapisanej kolejności (nowa), trafia tuż za swoją domyślną poprzedniczkę.
    ORDER_DEFAULT.forEach((id, i) => { if (!ok.includes(id)) ok.splice(i ? ok.indexOf(ORDER_DEFAULT[i - 1]) + 1 : 0, 0, id); });
    return ok;
  }
  const HIDDEN_KEY = 'ss_section_hidden';
  function getHidden() {
    try { const h = JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]'); return new Set(Array.isArray(h) ? h.filter((id) => ORDER_DEFAULT.includes(id)) : []); } catch { return new Set(); }
  }
  function saveHidden(set) {
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...set])); } catch { /* ignoruj */ }
    if (state.rows.length) render();
  }
  function applyOrder(order) {
    const anchor = document.getElementById('tab-empty');
    order.map((id) => document.getElementById(id)).filter(Boolean).forEach((s) => anchor.parentNode.insertBefore(s, anchor));
  }
  function saveOrder(order) {
    try { localStorage.setItem(ORDER_KEY, JSON.stringify(order)); } catch { /* ignoruj */ }
    applyOrder(order);
  }
  /** Kolejność sekcji jednej zakładki. */
  const orderIn = (tab, order = getOrder()) => order.filter((id) => TABS[tab].secs.includes(id));
  function renderOrderList() {
    const order = getOrder(), off = getHidden();
    document.getElementById('od-list').innerHTML = Object.keys(TABS).map((tab) => {
      const ids = orderIn(tab, order);
      return `<h3 class="od-tab">${TABS[tab].name}</h3><ul class="od-list">${ids.map((id, i) => `<li class="od-item${off.has(id) ? ' is-off' : ''}" draggable="true" data-id="${id}"><span class="od-grip" aria-hidden="true">⋮⋮</span><span>${ORDER_NAMES[id]}</span>
        <button type="button" data-hide aria-pressed="${off.has(id)}" aria-label="${off.has(id) ? 'Pokaż' : 'Ukryj'}: ${ORDER_NAMES[id]}" title="${off.has(id) ? 'Pokaż' : 'Ukryj'}"><svg class="ico" aria-hidden="true"><use href="#${off.has(id) ? 'i-eye-off' : 'i-eye'}"/></svg></button>
        <button type="button" data-move="-1" aria-label="Wyżej: ${ORDER_NAMES[id]}"${i ? '' : ' disabled'}>↑</button><button type="button" data-move="1" aria-label="Niżej: ${ORDER_NAMES[id]}"${i < ids.length - 1 ? '' : ' disabled'}>↓</button></li>`).join('')}</ul>`;
    }).join('');
  }
  function openOrder() {
    const dlg = document.getElementById('order-dialog');
    renderOrderList();
    dlg.classList.remove('hidden');
    requestAnimationFrame(() => dlg.classList.add('is-open'));
  }
  function closeOrder() {
    const dlg = document.getElementById('order-dialog');
    if (dlg.classList.contains('hidden')) return;
    dlg.classList.remove('is-open');
    setTimeout(() => dlg.classList.add('hidden'), reduceMotion() ? 0 : 200);
  }
  function wireOrder() {
    applyOrder(getOrder());
    const dlg = document.getElementById('order-dialog');
    const list = document.getElementById('od-list');
    dlg.addEventListener('click', (e) => { if (e.target.closest('[data-od-close]')) closeOrder(); });
    document.addEventListener('click', (e) => { if (e.target.closest('[data-edit-order]')) { closeMenu(); openOrder(); } });
    document.getElementById('od-reset').addEventListener('click', () => { saveOrder(ORDER_DEFAULT.slice()); saveHidden(new Set()); renderOrderList(); });
    list.addEventListener('click', (e) => {
      const hide = e.target.closest('button[data-hide]');
      if (hide) {
        const hid = hide.closest('.od-item').dataset.id, off = getHidden();
        if (!off.delete(hid)) off.add(hid);
        saveHidden(off); renderOrderList();
        list.querySelector(`[data-id="${hid}"] button[data-hide]`).focus({ preventScroll: true });
        return;
      }
      const b = e.target.closest('button[data-move]');
      if (!b) return;
      const id = b.closest('.od-item').dataset.id;
      const order = getOrder();
      const peers = orderIn(tabOf(id), order);
      const other = peers[peers.indexOf(id) + Number(b.dataset.move)];
      if (!other) return;
      const i = order.indexOf(id), j = order.indexOf(other);
      [order[i], order[j]] = [order[j], order[i]];
      saveOrder(order); renderOrderList();
      const nb = list.querySelector(`[data-id="${id}"] button[data-move="${b.dataset.move}"]:not(:disabled)`) || list.querySelector(`[data-id="${id}"] button:not(:disabled)`);
      if (nb) nb.focus({ preventScroll: true });
    });
    let dragId = null;
    list.addEventListener('dragstart', (e) => { const li = e.target.closest('.od-item'); if (!li) return; dragId = li.dataset.id; li.classList.add('is-drag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', dragId); } catch { /* ignoruj */ } });
    list.addEventListener('dragend', () => { dragId = null; renderOrderList(); });
    list.addEventListener('dragover', (e) => { if (dragId) e.preventDefault(); });
    list.addEventListener('drop', (e) => {
      e.preventDefault();
      const li = e.target.closest('.od-item');
      if (!li || !dragId || li.dataset.id === dragId || tabOf(li.dataset.id) !== tabOf(dragId)) return;
      const order = getOrder();
      const from = order.indexOf(dragId), to = order.indexOf(li.dataset.id);
      order.splice(to, 0, order.splice(from, 1)[0]);
      saveOrder(order); dragId = null; renderOrderList();
    });
  }

  /** Losowy utwór z całej historii (nie tylko z bieżącego zakresu) — otwiera go na Spotify. */
  function playRandomFromHistory() {
    if (!state.rows.length) return;
    const r = state.rows[Math.floor(Math.random() * state.rows.length)];
    window.open(spotifyUrlFor('track', { name: r.track, artist: r.artist, uri: r.uri }), '_blank', 'noopener');
  }

  // ─────────────────────────────────────────────────────── MENU „⋯”
  function closeMenu() {
    const menu = document.getElementById('hero-menu');
    if (menu.classList.contains('hidden')) return;
    menu.classList.add('hidden');
    document.getElementById('btn-menu').setAttribute('aria-expanded', 'false');
  }
  function wireMenu() {
    const btn = document.getElementById('btn-menu');
    const menu = document.getElementById('hero-menu');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = menu.classList.toggle('hidden') === false;
      btn.setAttribute('aria-expanded', String(open));
      if (open) { const first = menu.querySelector('.menu-item:not(.hidden)'); if (first) first.focus({ preventScroll: true }); }
    });
    document.getElementById('btn-random-play').addEventListener('click', () => { closeMenu(); playRandomFromHistory(); });
    document.addEventListener('click', (e) => { if (!menu.contains(e.target) && e.target !== btn) closeMenu(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!document.getElementById('order-dialog').classList.contains('hidden')) closeOrder(); else if (!menu.classList.contains('hidden')) { closeMenu(); btn.focus(); } else if (sheetOpen() && !DIALOGS.some(dialogOpen)) closeSheet(); } });
  }

  // ─────────────────────────────────────────────────────── KARTA WYKONAWCY NA WIERZCHU
  // Klik w wykonawcę otwiera jego kartę nad stroną (zamiast przewijać na sam dół).
  // Karta #artist-card (wykres w czasie, porównanie) mieszka tylko w tym oknie — nie ma osobnej sekcji na stronie.
  let sheetPushed = false;
  let sheetReturnFocus = null;
  const sheetOpen = () => !document.getElementById('artist-sheet').classList.contains('hidden');
  /** Okno pokazuje kartę wykonawcy (przeniesioną ze strony) albo kartę utworu/albumu. */
  function sheetMode(mode) {
    const slot = document.getElementById('sheet-slot');
    document.getElementById('artist-card').classList.toggle('hidden', mode !== 'artist');
    if (mode === 'artist') document.getElementById('sheet-title').textContent = state.artist;
    document.getElementById('item-card').classList.toggle('hidden', mode !== 'item');
    document.getElementById('artist-combo').classList.toggle('hidden', mode !== 'artist');
    state.sheetMode = mode;
    slot.scrollTop = 0;
  }
  function openSheet(mode = 'artist') {
    const sheet = document.getElementById('artist-sheet');
    if (sheetOpen()) { sheetMode(mode); return; }
    sheetReturnFocus = document.activeElement;
    sheetMode(mode);
    sheet.classList.remove('hidden');
    document.body.classList.add('sheet-open');
    requestAnimationFrame(() => sheet.classList.add('is-open'));
    document.getElementById('sheet-slot').scrollTop = 0;
    try { history.pushState({ sheet: true }, ''); sheetPushed = true; } catch { sheetPushed = false; }
    sheet.querySelector('.sheet__bar .icon-btn').focus({ preventScroll: true });
  }
  function closeSheet(fromHistory) {
    if (!sheetOpen()) return;
    const sheet = document.getElementById('artist-sheet');
    if (!fromHistory && sheetPushed) { sheetPushed = false; history.back(); return; } // popstate zamknie
    sheetPushed = false;
    closeDialog('share-panel');
    sheet.classList.remove('is-open');
    document.body.classList.remove('sheet-open');
    const done = () => {
      sheet.classList.add('hidden');
      document.getElementById('item-card').classList.add('hidden');
      state.sheetMode = null;
      if (sheetReturnFocus && document.contains(sheetReturnFocus)) sheetReturnFocus.focus({ preventScroll: true });
    };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) done(); else setTimeout(done, 220);
  }
  function wireSheet() {
    document.getElementById('artist-sheet').addEventListener('click', (e) => {
      if (e.target.closest('[data-sheet-close]')) closeSheet();
    });
    // Pasek karty jest przezroczysty na kolorze okładki; po przewinięciu dostaje tło i nazwę.
    const slot = document.getElementById('sheet-slot');
    let scrolled = false;
    slot.addEventListener('scroll', () => {
      const on = slot.scrollTop > 150;
      if (on !== scrolled) document.getElementById('artist-sheet').classList.toggle('is-scrolled', (scrolled = on));
    }, { passive: true });
    window.addEventListener('popstate', () => { if (sheetOpen()) closeSheet(true); });
  }

  // ─────────────────────────────────────────────────────── EDYCJA PROFILU
  // Nazwa, zdjęcie profilowe i tło. Zdjęcia są zmniejszane w przeglądarce (JPEG) i zapisywane
  // od razu na tym urządzeniu, a z tokenem także w konta/<n>/profil.json na gałęzi z danymi.
  const pd = { draft: null };
  function readImage(file, w, h, quality) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const ratio = w / h;
        let sw = img.naturalWidth, sh = img.naturalHeight, sx = 0, sy = 0;
        if (sw / sh > ratio) { const nw = sh * ratio; sx = (sw - nw) / 2; sw = nw; } else { const nh = sw / ratio; sy = (sh - nh) / 2; sh = nh; }
        const scale = Math.min(1, sw / w);
        const cw = Math.round(w * (scale < 1 ? scale : 1)), ch = Math.round(h * (scale < 1 ? scale : 1));
        const canvas = document.createElement('canvas');
        canvas.width = cw; canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Nie udało się wczytać zdjęcia.')); };
      img.src = url;
    });
  }
  function pdPreview() {
    const d = pd.draft;
    const name = document.getElementById('pd-name').value.trim() || accountName(state.slot) || 'Ty';
    const cov = document.getElementById('pd-cover-img');
    cov.style.backgroundImage = d.cover ? `url("${d.cover}")` : '';
    document.getElementById('pd-cover').classList.toggle('is-empty', !d.cover);
    document.getElementById('pd-cover-del').classList.toggle('hidden', !d.cover);
    document.getElementById('pd-avatar-del').classList.toggle('hidden', !d.avatar);
    const av = document.getElementById('pd-avatar');
    av.style.setProperty('--h', hueOf(name));
    av.innerHTML = d.avatar ? `<img src="${d.avatar}" alt="" />` : esc(initials(name));
    av.classList.toggle('has-img', Boolean(d.avatar));
  }
  function openProfile() {
    if (isDemo() || !state.slot) return;
    closeMenu();
    const dlg = document.getElementById('profile-dialog');
    const p = profileOf(state.slot);
    pd.draft = { avatar: p.avatar || '', cover: p.cover || '' };
    pd.returnFocus = document.activeElement;
    document.getElementById('pd-name').value = accountName(state.slot) || '';
    document.getElementById('pd-status').textContent = '';
    document.getElementById('pd-save').disabled = false;
    pdPreview();
    dlg.classList.remove('hidden');
    requestAnimationFrame(() => dlg.classList.add('is-open'));
  }
  function closeProfile() {
    const dlg = document.getElementById('profile-dialog');
    if (dlg.classList.contains('hidden')) return;
    dlg.classList.remove('is-open');
    setTimeout(() => dlg.classList.add('hidden'), reduceMotion() ? 0 : 200);
    if (pd.returnFocus && document.contains(pd.returnFocus)) pd.returnFocus.focus({ preventScroll: true });
  }
  async function saveProfile() {
    const slot = state.slot;
    const status = document.getElementById('pd-status');
    const btn = document.getElementById('pd-save');
    const profile = { name: document.getElementById('pd-name').value.trim().slice(0, 40), avatar: pd.draft.avatar || '', cover: pd.draft.cover || '', updatedAt: Date.now() };
    try { localStorage.setItem(profKey(slot), JSON.stringify(profile)); } catch { /* brak miejsca — zostaje zapis na GitHubie */ }
    render();
    const token = getToken();
    if (!token || !window.SpotiCloud) {
      status.innerHTML = 'Zapisano na tym urządzeniu. Żeby profil był widoczny wszędzie, dodaj token GitHuba w <button type="button" class="link-btn" data-pd-cloud>„Wyślij do chmury”</button>.';
      return;
    }
    btn.disabled = true;
    status.textContent = 'Zapisuję na GitHubie…';
    try {
      await window.SpotiCloud.saveProfile({ token, repo: cloudRepo(), slot, profile, key: dataKey() });
      const acc = accountOf(slot);
      acc.profile = profile;
      if (profile.name) acc.name = profile.name;
      status.textContent = 'Zapisano. Na innych urządzeniach profil pojawi się po odświeżeniu.';
      setTimeout(closeProfile, 900);
    } catch (e) {
      status.textContent = `Zapisano tylko na tym urządzeniu — GitHub: ${e.message || e}`;
    } finally { btn.disabled = false; }
  }
  // ─────────────────────────────────────────────────────── WŁASNY ZAKRES
  const rd = { returnFocus: null };
  /** „Zakres” świeci też, gdy wybrany jest rok z okna zakresu. */
  function syncRangeChips() {
    const on = state.range === 'year' ? 'custom' : state.range;
    document.querySelectorAll('#range-pills .chip').forEach((p) => p.classList.toggle('is-active', p.dataset.range === on));
  }
  /** Dymek roku świeci, gdy pola Od/Do obejmują dokładnie ten rok (dla bieżącego: do dziś). */
  function markYearChips() {
    const f = document.getElementById('rd-from').value, t = document.getElementById('rd-to').value;
    const today = isoDay(Date.now());
    document.querySelectorAll('#rd-years [data-year]').forEach((b) => {
      const y = b.dataset.year;
      b.classList.toggle('is-active', f === `${y}-01-01` && (t === `${y}-12-31` || (t === today && today.startsWith(y))));
    });
  }
  function renderYearChips() {
    const years = A.yearsIn(state.rows).slice().sort((a, b) => b - a);
    document.getElementById('rd-years').innerHTML = years.map((y) => `<button type="button" class="chip" data-year="${y}">${y}</button>`).join('');
    markYearChips();
  }
  function openRange() {
    const dlg = document.getElementById('range-dialog');
    const today = isoDay(Date.now());
    const cur = state.range === 'custom' && customBounds() ? null : currentBounds();
    document.getElementById('rd-from').max = today;
    document.getElementById('rd-to').max = today;
    document.getElementById('rd-from').value = state.customFrom || (cur ? isoDay(cur.from) : '');
    document.getElementById('rd-to').value = state.customTo || (cur ? isoDay(cur.to - 1) : today);
    document.getElementById('rd-status').textContent = '';
    renderYearChips();
    rd.returnFocus = document.activeElement;
    dlg.classList.remove('hidden');
    requestAnimationFrame(() => { dlg.classList.add('is-open'); document.getElementById('rd-from').focus({ preventScroll: true }); });
  }
  function closeRange() {
    const dlg = document.getElementById('range-dialog');
    if (dlg.classList.contains('hidden')) return;
    dlg.classList.remove('is-open');
    setTimeout(() => dlg.classList.add('hidden'), reduceMotion() ? 0 : 200);
    if (rd.returnFocus && document.contains(rd.returnFocus)) rd.returnFocus.focus({ preventScroll: true });
  }
  function applyRange() {
    const from = document.getElementById('rd-from').value, to = document.getElementById('rd-to').value;
    const err = validateCustom(from, to);
    document.getElementById('rd-status').textContent = err || '';
    if (err) return;
    state.customFrom = from; state.customTo = to; state.range = 'custom';
    savePrefs();
    closeRange();
    syncRangeChips();
    switchRender();
  }
  function wireRange() {
    const dlg = document.getElementById('range-dialog');
    dlg.addEventListener('click', (e) => { if (e.target.closest('[data-rd-close]')) closeRange(); });
    document.getElementById('rd-form').addEventListener('submit', (e) => { e.preventDefault(); applyRange(); });
    ['rd-from', 'rd-to'].forEach((id) => document.getElementById(id).addEventListener('input', () => {
      const f = document.getElementById('rd-from').value, t = document.getElementById('rd-to').value;
      document.getElementById('rd-status').textContent = f && t ? validateCustom(f, t) || '' : '';
      markYearChips();
    }));
    document.getElementById('rd-years').addEventListener('click', (e) => {
      const b = e.target.closest('[data-year]');
      if (!b) return;
      const y = Number(b.dataset.year);
      const now = new Date();
      document.getElementById('rd-from').value = `${y}-01-01`;
      document.getElementById('rd-to').value = y === now.getFullYear() ? isoDay(now.getTime()) : `${y}-12-31`;
      document.getElementById('rd-status').textContent = '';
      markYearChips();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !dlg.classList.contains('hidden')) closeRange(); });
  }

  function wireProfile() {
    const dlg = document.getElementById('profile-dialog');
    document.addEventListener('click', (e) => { if (e.target.closest('[data-edit-profile]')) { e.preventDefault(); openProfile(); } });
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-pd-close]')) closeProfile();
      if (e.target.closest('[data-pd-cloud]')) { closeProfile(); openCloud(); }
    });
    const pick = (inputId, key, w, h, q) => document.getElementById(inputId).addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const status = document.getElementById('pd-status');
      try { pd.draft[key] = await readImage(file, w, h, q); status.textContent = ''; pdPreview(); } catch (err) { status.textContent = err.message; }
    });
    pick('pd-avatar-file', 'avatar', 320, 320, 0.85);
    pick('pd-cover-file', 'cover', 1500, 500, 0.8);
    document.getElementById('pd-avatar-del').addEventListener('click', () => { pd.draft.avatar = ''; pdPreview(); });
    document.getElementById('pd-cover-del').addEventListener('click', () => { pd.draft.cover = ''; pdPreview(); });
    document.getElementById('pd-name').addEventListener('input', pdPreview);
    document.getElementById('pd-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveProfile(); });
    document.getElementById('pd-save').addEventListener('click', saveProfile);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !dlg.classList.contains('hidden')) closeProfile(); });
  }

  // ─────────────────────────────────────────────────────── DEMO
  /** Lata i gatunki do danych przykładowych (prawdziwe zbiera automat: scripts/muzyka.mjs). */
  const DEMO_MUSIC = {
    wykonawcy: {},
    albumy: Object.fromEntries([
      ['Taco Hemingway', 2018, 'Rap/Hip Hop'], ['Daft Punk', 2001, 'Electro'], ['Dawid Podsiadło', 2018, 'Pop'], ['Tame Impala', 2015, 'Alternative'], ['Dua Lipa', 2020, 'Pop'], ['Arctic Monkeys', 2013, 'Rock'],
      ['sanah', 2020, 'Pop'], ['The Weeknd', 2020, 'R&B'], ['Kendrick Lamar', 2017, 'Rap/Hip Hop'], ['Mata', 2020, 'Rap/Hip Hop'], ['Billie Eilish', 2019, 'Alternative'], ['Fred again..', 2022, 'Electro'], ['Moderat', 2013, 'Electro'],
      ['Bonobo', 1999, 'Electro'], ['Quebonafide', 2018, 'Rap/Hip Hop'], ['Charli xcx', 2024, 'Pop'], ['Laufey', 1985, 'Jazz'], ['Chappell Roan', 2023, 'Pop'],
      ['Dawid Podsiadło', 2022, 'Pop', 'Lata dwudzieste'], ['Kendrick Lamar', 2024, 'Rap/Hip Hop', 'GNX']
    ].map(([a, y, g, album]) => [`${a}|${album || `${a} — album`}`.toLowerCase(), { y, g: [g] }]))
  };
  function demoRows(seed = 7, friend = false) {
    const artists = [
      ['Taco Hemingway', ['Następna stacja', 'Polskie tango', 'Deszcz na betonie']],
      ['Daft Punk', ['Get Lucky', 'One More Time', 'Instant Crush']],
      ['Dawid Podsiadło', ['Małomiasteczkowy', 'Nie ma fal', 'Post']],
      ['Tame Impala', ['The Less I Know The Better', 'Borderline']],
      ['Dua Lipa', ['Levitating', 'Houdini']],
      ['Arctic Monkeys', ['Do I Wanna Know?', '505']],
      ['sanah', ['Szampan', 'Ten Stan']],
      ['The Weeknd', ['Blinding Lights', 'Save Your Tears']],
      ['Kendrick Lamar', ['HUMBLE.', 'Not Like Us']],
      ['Mata', ['Patointeligencja', 'Kiss cam']],
      ['Billie Eilish', ['BIRDS OF A FEATHER', 'bad guy']],
      ['Fred again..', ['Delilah', 'Marea']],
      // Odkrycia w czasie: te osoby pojawiają się dopiero „n dni temu”.
      ['Moderat', ['A New Error', 'Bad Kingdom'], null, 400], // zapomniani: przestali lecieć 400 dni temu
      ['Bonobo', ['Kerala', 'Cirrus'], 420],
      ['Quebonafide', ['Candy', 'Bubbletea'], 300],
      ['Charli xcx', ['360', 'Von dutch'], 190],
      ['Laufey', ['From The Start', 'Valentine'], 90],
      ['Chappell Roan', ['Pink Pony Club', 'Good Luck, Babe!'], 30]
    ];
    if (friend) {
      artists.reverse();
      for (const [name, extra] of [['Mata', ['Schodki']], ['Daft Punk', ['Around the World', 'Digital Love']], ['Laufey', ['Bewitched']]]) artists.find((x) => x[0] === name)[1].push(...extra);
    }
    const now = Date.now();
    const rows = [];
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let day = 730; day >= 0; day--) {
      const phase = day / 730;
      const n = 3 + Math.floor(rnd() * 14);
      for (let k = 0; k < n; k++) {
        // Gusta zmieniają się w czasie — żeby wykresy miały co pokazać.
        const weights = artists.map((a, i) => ((a[2] && day > a[2]) || (a[3] && day < a[3]) ? 0 : Math.max(0.05, 1 / (i + 1) + (i % 3 === 0 ? (1 - phase) * 0.6 : i % 3 === 1 ? phase * 0.5 : Math.sin(phase * 9 + i) * 0.2))));
        let pick = rnd() * weights.reduce((a, b) => a + b, 0), i = 0;
        while ((pick -= weights[i]) > 0) i++;
        const [artist, tracks] = artists[i];
        const track = tracks[Math.floor(rnd() * tracks.length)];
        const ms = rnd() < 0.15 ? 3000 + Math.floor(rnd() * 20000) : 140000 + Math.floor(rnd() * 100000);
        rows.push({ t: now - day * 86_400_000 - Math.floor(rnd() * 86_400_000), artist, track, album: `${artist} — album`, uri: `demo:${artist}:${track}`, ms, skip: rnd() < 0.12 ? 1 : 0, plat: rnd() < 0.7 ? 'phone' : 'pc', cc: day > 200 && day < 214 ? 'IT' : day > 500 && day < 506 ? 'DE' : 'PL' });
      }
    }
    // Album słuchany ciągiem co kilkanaście dni i drugi, z którego leci głównie jeden hit.
    const album = (day, artist, name, tracks) => tracks.forEach((track, k) => rows.push({ t: now - day * 86_400_000 - (tracks.length - k) * 210_000, artist, track, album: name, uri: `demo:${artist}:${track}`, ms: 200_000, skip: 0, plat: 'phone', cc: day > 200 && day < 214 ? 'IT' : 'PL' }));
    if (!friend) {
      for (let day = 5; day < 700; day += 11) album(day, 'Dawid Podsiadło', 'Lata dwudzieste', ['D I A B E Ł', 'Post', 'mori', 'Halo', 'To co masz Ty!', 'Tazosy']);
      for (let day = 3; day < 120; day += 3) album(day, 'Kendrick Lamar', 'GNX', [day % 2 ? 'luther' : 'tv off']);
      for (const [d, t] of [[9, 'squabble up'], [40, 'wacced out murals'], [80, 'gloria']]) album(d, 'Kendrick Lamar', 'GNX', [t]);
    }
    rows.sort((a, b) => a.t - b.t);
    return rows;
  }

  // ─────────────────────────────────────────────────────── ZDARZENIA
  function wire() {
    const dropZone = document.getElementById('drop-zone');
    const input = document.getElementById('import-files');
    input.addEventListener('change', (e) => { handleImport(e.target.files); e.target.value = ''; });
    dropZone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('drag-over'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', (e) => { e.preventDefault(); dropZone.classList.remove('drag-over'); handleImport(e.dataTransfer.files); });

    document.getElementById('reimport-files').addEventListener('change', (e) => { closeDialog('data-panel'); handleImport(e.target.files); e.target.value = ''; });

    document.getElementById('btn-clear-data').addEventListener('click', async () => {
      if (!confirm('Usunąć wczytaną historię z tej przeglądarki?')) return;
      try { await clearData(state.slot); } catch { /* ignoruj */ }
      closeDialog('data-panel');
      state.meta = null;
      setData([], null);
    });

    document.getElementById('btn-load-demo').addEventListener('click', () => {
      const rows = demoRows();
      state.artist = '';
      setData(rows, { demo: true, usedFiles: ['dane przykładowe'] });
    });

    document.getElementById('range-pills').addEventListener('click', (e) => {
      const pill = e.target.closest('button.chip');
      if (pill && pill.dataset.range === 'custom') { openRange(); return; }
      if (!pill || pill.dataset.range === state.range) return;
      state.range = pill.dataset.range;
      savePrefs();
      // Najpierw podświetl wybrany okres (natychmiastowa reakcja), potem przelicz resztę.
      syncRangeChips();
      switchRender();
    });

    document.querySelectorAll('.sort-group').forEach((g) => g.addEventListener('click', (e) => {
      const pill = e.target.closest('button[data-sort]');
      if (!pill || pill.dataset.sort === state.sortBy) return;
      state.sortBy = pill.dataset.sort;
      savePrefs();
      document.querySelectorAll('.sort-group button').forEach((p) => p.classList.toggle('is-active', p.dataset.sort === state.sortBy));
      switchRender();
    }));
    document.getElementById('ta-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (!b) return;
      state.taTab = b.dataset.tab;
      syncSeg('ta-tabs', 'tab', state.taTab);
      document.getElementById('sec-top').dataset.tab = state.taTab;
    });

    document.getElementById('top-kind').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      state.topKind = b.dataset.kind;
      savePrefs();
      render();
    });
    document.getElementById('top-mode').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]');
      if (!b || b.dataset.mode === state.topMode) return;
      state.topMode = b.dataset.mode;
      savePrefs();
      redrawTrend();
    });
    document.getElementById('top-smooth').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-smooth]');
      if (!b || b.dataset.smooth === state.topSmooth) return;
      state.topSmooth = b.dataset.smooth;
      savePrefs();
      redrawTrend();
    });
    document.getElementById('top-window').addEventListener('input', (e) => {
      state.topWindow = Number(e.target.value);
      savePrefs();
      redrawTrend();
    });
    document.getElementById('time-view').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-view]');
      if (!b || b.dataset.view === state.timeView) return;
      state.timeView = b.dataset.view;
      savePrefs();
      const { from, to } = currentBounds();
      renderTime(sliceOf(state.rows, from, to), from, to);
    });
    const gear = document.getElementById('trend-gear');
    const pop = document.getElementById('trend-settings');
    const setPop = (open) => { pop.classList.toggle('hidden', !open); gear.setAttribute('aria-expanded', String(open)); };
    gear.addEventListener('click', (e) => { e.stopPropagation(); setPop(pop.classList.contains('hidden')); });
    document.addEventListener('click', (e) => { if (!pop.classList.contains('hidden') && !pop.contains(e.target)) setPop(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setPop(false); });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('[data-open-days]')) return;
      goTab('habits');
      const sec = document.getElementById('sec-cal');
      if (!sec.classList.contains('hidden')) sec.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
    document.getElementById('recent-more').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-more-recent]');
      if (!b) return;
      const less = b.dataset.moreRecent === 'less';
      const shown = document.querySelectorAll('#recent-list li').length;
      state.recentCount = less ? 0 : shown < 10 ? 10 : shown + 25;
      resizeList(document.getElementById('sec-recent'), renderRecent, less);
    });
    document.getElementById('top-unit').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      state.topUnit = b.dataset.unit;
      render();
    });
    document.getElementById('top-legend').addEventListener('click', (e) => {
      const b = e.target.closest('.legend-item');
      if (!b) return;
      const key = b.dataset.key;
      if (state.visible.has(key)) state.visible.delete(key);
      else if (state.visible.size < MAX_VISIBLE) state.visible.set(key, freeColor());
      else return;
      const { from, to } = currentBounds();
      renderTopChart(sliceOf(state.rows, from, to), from, to);
    });

    const onArtistPick = (e) => {
      if (pickItem(e)) return;
      const el = e.target.closest('[data-artist]');
      if (el) selectArtist(el.dataset.artist, true);
    };
    for (const id of ['top-artists', 'top-tracks', 'top-albums', 'recent-list']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.addEventListener('click', onArtistPick);
      el.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.target.closest('a, button')) return; // przyciski i linki działają same
        e.preventDefault(); // inaczej ten sam Enter „kliknie” przycisk zamykania w otwartej karcie
        onArtistPick(e);
      });
    }

    document.getElementById('state-data').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-list]');
      if (!b) return;
      const { list, dir } = b.dataset;
      state.listLevel[list] = dir === 'less' ? 0 : listLevel(list) + 1;
      const renderers = { records: renderRecords, discover: renderDiscover, obsess: renderObsess, forgot: renderObsess, skip: renderHabits, compare: renderCompare, kept: renderKept, gone: renderKept, gaps: renderGaps, alwhole: renderAlbums, alfew: renderAlbums, trips: renderTrips, swatA: renderFriend, swatB: renderFriend, first: renderFriend, frA: renderFriend, frT: renderFriend, genres: () => musicUi.genres(), sesLong: () => musicUi.sessions(), sesStart: () => musicUi.sessions() };
      const rerender = renderers[list] || (() => {
        const { from, to } = currentBounds();
        renderTops(sliceOf(state.rows, from, to));
      });
      resizeList(b.closest('.section'), () => rerender(), dir === 'less');
    });

    document.getElementById('discover-kind').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      state.discoverKind = b.dataset.kind;
      state.listLevel.discover = 0;
      renderDiscover();
    });
    document.getElementById('discover-body').addEventListener('click', (e) => {
      if (pickItem(e)) return;
      const el = e.target.closest('[data-artist]');
      if (el) selectArtist(el.dataset.artist, true);
    });
    document.getElementById('discover-body').addEventListener('keydown', pickItem);
    const pickRow = (e) => {
      if (pickItem(e)) return;
      const el = e.target.closest('[data-artist]');
      if (el) selectArtist(el.dataset.artist, true);
    };
    document.getElementById('sec-obsess').addEventListener('click', pickRow);
    document.getElementById('sec-habits').addEventListener('click', (e) => {
      const seg = e.target.closest('[data-skip-kind]');
      if (seg) { state.skipKind = seg.dataset.skipKind; state.listLevel.skip = 0; renderHabits(); return; }
      pickRow(e);
    });
    document.getElementById('sec-kept').addEventListener('click', (e) => {
      const y = e.target.closest('[data-kept-year]');
      if (y) { state.keptYear = Number(y.dataset.keptYear); state.listLevel.kept = state.listLevel.gone = 0; renderKept(); return; }
      pickRow(e);
    });
    document.getElementById('sec-gaps').addEventListener('click', (e) => { if (e.target.closest('[data-gaps-retry]')) { gaps.rows = null; renderGaps(); } });
    for (const id of ['sec-albums', 'sec-trips', 'sec-genres', 'sec-decades', 'sec-sessions', 'album-shelf']) document.getElementById(id).addEventListener('click', pickRow);
    for (const id of ['sec-obsess', 'sec-habits', 'sec-kept', 'sec-albums', 'sec-trips', 'sec-genres', 'sec-decades', 'sec-sessions']) {
      document.getElementById(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('.track-row')) pickRow(e); });
    }
    document.getElementById('records-kind').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      state.recordsKind = b.dataset.kind;
      renderRecords();
    });
    document.getElementById('records-body').addEventListener('click', (e) => {
      if (pickItem(e)) return;
      const el = e.target.closest('[data-artist]');
      if (el) selectArtist(el.dataset.artist, true);
    });


    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-logout]')) { logout(); return; }
      const b = e.target.closest('[data-login]');
      if (b) login(Number(b.dataset.login));
    });

    document.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-copy]');
      if (!b) return;
      try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Skopiowano ✓'; } catch { /* ignoruj */ }
    });

    wireCombo();

    document.getElementById('artist-span').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      state.artistSpan = b.dataset.span;
      savePrefs();
      const { from, to } = currentBounds();
      renderArtist(from, to);
    });
    document.getElementById('artist-unit').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      state.artistUnit = b.dataset.unit;
      const { from, to } = currentBounds();
      renderArtist(from, to);
    });

    // Przerysowanie tylko przy zmianie szerokości. Na telefonie chowanie paska adresu przy przewijaniu
    // zmienia wysokość okna — przeliczanie wtedy całej strony powodowało szarpanie.
    let resizeTimer;
    let lastWidth = window.innerWidth;
    window.addEventListener('resize', () => {
      if (window.innerWidth === lastWidth) return;
      lastWidth = window.innerWidth;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (state.rows.length) render(); }, 150);
    });

    document.getElementById('live-banner').addEventListener('click', (e) => {
      if (e.target.closest('[data-dismiss-msg]')) setCloudMsg('');
    });
    wireMenu();
    wireOrder();
    wireSheet();
    wireProfile();
    wireRange();
    wireItem();
    wireShare();
    wireFriend();
    wireCompare();
    wireInteractive();
  }

  // ─────────────────────────────────────────────────────── KONTA I AUTOMAT (gałąź „dane”)
  function pageUrl(path) {
    return new URL(path, location.href).href.replace(/\?.*$/, '');
  }

  /** Instrukcja podłączenia znajomego do wolnego miejsca. */
  function inviteHtml(slot) {
    const link = `${pageUrl('./spotify.html')}?konto=${slot}`;
    return `
      <h3>Jak podłączyć tu znajomego (automat)</h3>
      <ol>
        <li>Na <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">developer.spotify.com/dashboard</a> otwórz swoją aplikację → <b>User Management</b> i dopisz imię oraz e-mail jego konta Spotify.</li>
        <li>Wyślij mu ten link — zaloguje się i dostanie kod:
          <span class="copy-row"><input class="field-input" readonly value="${esc(link)}" /><button type="button" class="btn btn--outline btn--sm" data-copy="${esc(link)}">Kopiuj</button></span></li>
        <li>Kod, który Ci odeśle, wklej w <a href="${esc(window.SpotiLive ? window.SpotiLive.actionsUrl() : '#')}" target="_blank" rel="noopener">Run workflow</a>, wybierz konto <b>${slot}</b> i wpisz jego imię.</li>
      </ol>`;
  }
  function renderEmpty() {
    const slot = state.slot;
    const free = !accountName(slot);
    document.getElementById('empty-title').textContent = slot === 1
      ? 'Wczytaj swoją historię ze Spotify'
      : free ? `Nowa osoba (miejsce ${slot})` : `Wczytaj eksport: ${accountName(slot)}`;
    const help = document.getElementById('friend-help');
    help.classList.toggle('hidden', slot === 1);
    if (slot === 1) return;
    help.innerHTML = `${inviteHtml(slot)}
      <p class="setup-note">Możesz też po prostu wrzucić tu jego plik .zip z eksportem — zostanie tylko w Twojej przeglądarce.</p>`;
  }

  async function loadSlot(slot) {
    state.slot = slot;
    state.artist = '';
    savePrefs();
    let stored = null;
    try { stored = await loadData(slot); } catch { /* IndexedDB niedostępne */ }
    if (state.slot !== slot) return; // użytkownik zdążył przełączyć dalej
    state.exportRows = stored && stored.rows ? stored.rows : [];
    state.meta = stored ? stored.meta : null;
    document.getElementById('import-status').textContent = '';
    recombine();
    loadLiveFor(slot);
    maybeLoadCloudExport(slot);
  }

  async function loadLiveFor(slot) {
    const L = window.SpotiLive;
    if (!L || !state.accounts || state.liveCache.has(slot)) return;
    const acc = accountOf(slot);
    if (!acc.files || !acc.files.length) return;
    try {
      const rows = A.normalizeRows(await L.loadRows(acc)).rows;
      state.liveCache.set(slot, rows);
      if (state.slot === slot) recombine();
    } catch { /* brak sieci — zostaje sam eksport */ }
  }

  /** Konta, świeże odsłuchy i zdjęcia naraz — z pamięci urządzenia (cached) albo z sieci. */
  async function readData(opts) {
    const L = window.SpotiLive;
    const accounts = await L.loadAccounts(opts);
    const slot = state.slot;
    const acc = accounts.find((a) => a.slot === slot);
    const none = () => new Map();
    const [live, images, covers, music] = await Promise.all([
      acc && acc.files && acc.files.length ? L.loadRows(acc, opts).then((r) => A.normalizeRows(r).rows).catch(() => []) : [],
      L.loadArtistImages(opts).catch(none),
      L.loadAlbumCovers(opts).catch(none),
      L.loadMusicInfo(opts).catch(() => ({ albumy: {}, wykonawcy: {} }))
    ]);
    return { accounts, slot, live, images, covers, music };
  }

  let dataSigSeen = '';
  /** Przerysowuje tylko wtedy, gdy coś się faktycznie zmieniło. */
  function applyData(d) {
    const rowsSig = (rows) => `${rows.length}:${rows.length ? rows[rows.length - 1].t : 0}`;
    const sig = JSON.stringify([d.accounts, d.slot, rowsSig(d.live), [...d.images], [...d.covers], d.music]);
    state.booting = false;
    if (sig === dataSigSeen) { renderLiveBanner(); return; }
    dataSigSeen = sig;
    const before = rowsSig(state.liveCache.get(d.slot) || []);
    state.accounts = d.accounts;
    state.images = d.images;
    state.covers = d.covers;
    state.music = d.music;
    state.liveCache.clear();
    state.friendRows.clear();
    // Pustka (np. chwilowy błąd) nie zapisuje się na stałe — loadLiveFor spróbuje jeszcze raz.
    if (d.live.length) state.liveCache.set(d.slot, d.live);
    maybeLoadCloudExport(state.slot);
    if (d.slot === state.slot && rowsSig(d.live) !== before) recombine();
    else render();
    renderWho();
    loadLiveFor(state.slot);
    // Zdjęcia wjeżdżają same, bez przerysowywania całej strony po ich wczytaniu.
    preloadImages([...state.images.values(), ...state.covers.values()], 300, 15000);
  }

  let refreshing = false;
  let refreshedAt = 0;
  async function refreshData() {
    const L = window.SpotiLive;
    if (!L || location.protocol === 'file:' || refreshing) return;
    refreshing = true;
    try {
      applyData(await readData());
      refreshedAt = Date.now();
    } catch {
      state.booting = false;
      render();
      renderWho();
    } finally {
      refreshing = false;
    }
  }

  /** Najpierw to, co zostało na urządzeniu (od razu), potem w tle świeże dane z GitHuba. */
  async function loadAccounts() {
    const L = window.SpotiLive;
    if (!L || location.protocol === 'file:') return;
    try { applyData(await readData({ cached: true })); } catch { /* pierwsze wejście — nic jeszcze nie ma */ }
    await refreshData();
  }

  /** Aplikacja wraca z tła (albo wraca internet) — dociągamy nowe odsłuchy. */
  function wireRefresh() {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - refreshedAt > 5 * 60_000) refreshData();
    });
    window.addEventListener('online', refreshData);
  }

  const WARN_ICO = '<svg class="ico ico--sm" aria-hidden="true"><use href="#i-warn"/></svg>';
  const CLOUD_ICO = '<svg class="ico ico--sm" aria-hidden="true"><use href="#i-cloud"/></svg>';
  function renderLiveBanner() {
    const el = document.getElementById('live-banner');
    const quiet = document.getElementById('live-status');
    const L = window.SpotiLive;
    const s = state.accounts ? accountOf(state.slot) : null;
    // Stan automatu: gdy wszystko gra — mała linijka pod zakresem; problemy — wyraźny baner.
    let html = '';
    let warn = false;
    let calm = '';
    if (!s || !L || (state.meta && state.meta.demo)) {
      calm = '';
    } else if (L.isOffline()) {
      calm = 'Brak internetu · pokazuję zapisane dane';
    } else if (!s.connectedAt) {
      calm = `Nowe odsłuchy mogą dociągać się same — <a href="./spotify.html${state.slot > 1 ? `?konto=${state.slot}` : ''}">włącz automat</a>`;
    } else if (s.error === 'invalid_grant') {
      warn = true;
      html = `${WARN_ICO} Logowanie automatu do Spotify wygasło, więc nowe odsłuchy się nie dociągają. <a href="./spotify.html?konto=${state.slot}">Zaloguj się ponownie</a>.`;
    } else if (L.tokenAgeDays(s) > L.TOKEN_LIFETIME_DAYS - 14) {
      warn = true;
      html = `${WARN_ICO} Logowanie automatu do Spotify wygaśnie za ok. ${Math.max(0, Math.round(L.TOKEN_LIFETIME_DAYS - L.tokenAgeDays(s)))} dni. <a href="./spotify.html?konto=${state.slot}">Odnów je</a>.`;
    } else if (s.error) {
      warn = true;
      html = `${WARN_ICO} Ostatnia synchronizacja automatu się nie udała. <a href="./spotify.html">Szczegóły</a>.`;
    } else if (s.lastSync) {
      const agoMin = Math.max(0, Math.floor((Date.now() - Date.parse(s.lastSync)) / 60_000));
      if (agoMin > 6 * 60) {
        warn = true;
        html = `${WARN_ICO} Automat nie synchronizował się od ${Math.floor(agoMin / 60)} godz. Coś się zacięło — <a href="./spotify.html">sprawdź</a>.`;
      } else {
        const ago = agoMin < 1 ? 'przed chwilą' : agoMin < 60 ? `${agoMin} min temu` : `${Math.floor(agoMin / 60)} godz. temu`;
        calm = `<span class="live-dot" aria-hidden="true"></span>Na bieżąco · synchronizacja ${ago}` +
          (state.liveAdded ? ` · +${nf.format(state.liveAdded)} z automatu` : '');
      }
    }
    quiet.innerHTML = calm;
    quiet.classList.toggle('hidden', !calm);

    if (state.cloudMsg) {
      html = `${state.cloudMsg.warn ? WARN_ICO : CLOUD_ICO} ${esc(state.cloudMsg.text)} <button type="button" class="banner-x" data-dismiss-msg aria-label="Zamknij">×</button>`;
      warn = Boolean(state.cloudMsg.warn);
    } else if (state.saveWarning) {
      html = `${WARN_ICO} ${esc(state.saveWarning)}`;
      warn = true;
    }
    el.innerHTML = html;
    el.classList.toggle('hidden', !html);
    el.classList.toggle('live-banner--warn', warn);
  }

  // ─────────────────────────────────────────────────────── ZAPIS NA GITHUBIE
  const TOKEN_KEY = 'ss_gh_token';
  const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
  const setToken = (t) => { try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch { /* ignoruj */ } };
  const cloudRepo = () => (window.SpotiLive ? window.SpotiLive.repo() : 'BartoszKrop/SpotiStats2.0');
  const dataKey = () => (window.SpotiLive && window.SpotiLive.key ? window.SpotiLive.key() : null);
  const hasExport = () => state.exportRows.length > 0 && !(state.meta && state.meta.demo);

  function setCloudMsg(text, warn = false) {
    state.cloudMsg = text ? { text, warn } : null;
    const st = document.getElementById('cloud-status');
    if (st) { st.textContent = text || ''; st.classList.toggle('is-error', Boolean(text && warn)); }
    renderLiveBanner();
  }

  function renderCloud() {
    const btn = document.getElementById('btn-cloud');
    if (!btn) return;
    btn.classList.toggle('hidden', !hasExport());
    const acc = accountOf(state.slot);
    const token = getToken();
    document.getElementById('cloud-token-box').classList.toggle('hidden', Boolean(token));
    document.getElementById('cloud-forget').classList.toggle('hidden', !token);
    document.getElementById('cloud-remove').classList.toggle('hidden', !acc.export);
    document.getElementById('cloud-name-box').classList.remove('hidden');
    const nameEl = document.getElementById('cloud-name');
    if (nameEl && document.activeElement !== nameEl && !nameEl.value) nameEl.value = acc.name || '';
    document.getElementById('cloud-send').disabled = state.cloudBusy || !hasExport();
  }

  // ─────────────────────────────────────────────────────── OKNA NA WIERZCHU (Spotify, GitHub)
  const DIALOGS = ['player-panel', 'cloud-panel', 'data-panel', 'share-panel'];
  const dialogOpen = (id) => document.getElementById(id).classList.contains('is-open');
  let dialogBack = null; // co miało fokus przed otwarciem
  function openDialog(id) {
    const dlg = document.getElementById(id);
    clearTimeout(dlg._closeTimer);
    dialogBack = document.activeElement;
    dlg.classList.remove('hidden');
    void dlg.offsetWidth;
    dlg.classList.add('is-open');
    dlg.querySelector('.sheet__body').scrollTop = 0;
    document.body.classList.add('dialog-open');
    dlg.querySelector('.sheet__bar .icon-btn').focus({ preventScroll: true });
  }
  function closeDialog(id) {
    const dlg = document.getElementById(id);
    if (!dlg.classList.contains('is-open')) return;
    dlg.classList.remove('is-open');
    document.body.classList.remove('dialog-open');
    dlg._closeTimer = setTimeout(() => dlg.classList.add('hidden'), reduceMotion() ? 0 : 200);
    if (dialogBack && dialogBack.isConnected) dialogBack.focus({ preventScroll: true });
  }
  function wireDialogs() {
    for (const id of DIALOGS) document.getElementById(id).addEventListener('click', (e) => { if (e.target.closest('[data-dlg-close]')) closeDialog(id); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') DIALOGS.forEach(closeDialog); });
  }

  function openCloud() {
    renderCloud();
    openDialog('cloud-panel');
  }

  async function reloadAccounts() {
    const L = window.SpotiLive;
    if (!L || location.protocol === 'file:') return;
    try { state.accounts = await L.loadAccounts(); } catch { /* zostają stare dane */ }
    render();
  }

  async function cloudSend() {
    if (state.cloudBusy || !hasExport()) return;
    const typed = document.getElementById('cloud-token').value.trim();
    const token = typed || getToken();
    if (!token) { setCloudMsg('Wklej najpierw token z GitHuba (instrukcja powyżej).', true); return; }
    if (!window.SpotiCloud) { setCloudMsg('Brak modułu zapisu (cloud.js).', true); return; }
    const slot = state.slot;
    const name = document.getElementById('cloud-name').value.trim() || accountOf(slot).name || null;
    const importedAt = (state.meta && state.meta.importedAt) || Date.now();
    state.cloudBusy = true;
    renderCloud();
    try {
      const manifest = await window.SpotiCloud.upload({
        token, repo: cloudRepo(), slot, rows: state.exportRows, meta: { importedAt, name }, key: dataKey(),
        onProgress: (t) => setCloudMsg(t)
      });
      setToken(token);
      document.getElementById('cloud-token').value = '';
      state.meta = { ...state.meta, importedAt: manifest.importedAt };
      try { await saveData(slot, { rows: state.exportRows, meta: state.meta }); } catch { /* ignoruj */ }
      setCloudMsg(`${state.importNote ? `${state.importNote} ` : ''}Zapisano na GitHubie. Na innych urządzeniach pojawi się po odświeżeniu strony (do kilku minut).`);
      state.importNote = '';
      await reloadAccounts();
    } catch (err) {
      setCloudMsg(err.message || 'Nie udało się zapisać na GitHubie.', true);
    } finally {
      state.cloudBusy = false;
      renderCloud();
    }
  }

  async function cloudRemove() {
    const token = getToken() || document.getElementById('cloud-token').value.trim();
    if (!token) { setCloudMsg('Wklej token z GitHuba, żeby usunąć eksport.', true); return; }
    if (!confirm('Usunąć eksport tego konta z GitHuba? (Wgrane w przeglądarce zostaje.)')) return;
    state.cloudBusy = true;
    try {
      await window.SpotiCloud.remove({ token, repo: cloudRepo(), slot: state.slot, key: dataKey() });
      setCloudMsg('Usunięto z GitHuba.');
      await reloadAccounts();
    } catch (err) {
      setCloudMsg(err.message || 'Nie udało się usunąć.', true);
    } finally {
      state.cloudBusy = false;
      renderCloud();
    }
  }

  /** Jeśli na GitHubie jest nowszy eksport niż w tej przeglądarce (albo nie ma żadnego) — wczytaj go. */
  async function maybeLoadCloudExport(slot) {
    const L = window.SpotiLive;
    const acc = accountOf(slot);
    if (!L || !acc.export || state.cloudLoading === slot) return;
    const localAt = state.exportRows.length && state.meta && !state.meta.demo ? state.meta.importedAt || 0 : 0;
    if (acc.export.importedAt <= localAt + 1000) return;
    state.cloudLoading = slot;
    const status = document.getElementById('import-status');
    if (!state.exportRows.length) render();
    try {
      const rows = await L.loadExportRows(acc);
      if (state.slot !== slot || !rows.length) return;
      const meta = { format: 'extended', importedAt: acc.export.importedAt, fromCloud: true, usedFiles: acc.export.files, podcasts: 0, duplicates: 0 };
      setData(rows, meta);
      status.textContent = '';
      try { await saveData(slot, { rows, meta }); } catch { /* cache nie jest konieczny */ }
    } catch {
      if (!state.exportRows.length) status.textContent = 'Nie udało się wczytać eksportu z GitHuba — spróbuj odświeżyć stronę.';
    } finally {
      state.cloudLoading = null;
      if (!state.rows.length) render();
    }
  }

  function wireCloud() {
    document.getElementById('btn-data').addEventListener('click', () => { closeMenu(); renderCloud(); openDialog('data-panel'); });
    document.getElementById('data-panel').addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('label.set-row')) { e.preventDefault(); document.getElementById('reimport-files').click(); }
    });
    document.getElementById('btn-cloud').addEventListener('click', () => { closeDialog('data-panel'); openCloud(); });
    document.getElementById('cloud-send').addEventListener('click', cloudSend);
    document.getElementById('cloud-remove').addEventListener('click', cloudRemove);
    document.getElementById('cloud-forget').addEventListener('click', () => { setToken(''); setCloudMsg('Token usunięty z tej przeglądarki.'); renderCloud(); });
    document.getElementById('cloud-token').addEventListener('keydown', (e) => { if (e.key === 'Enter') cloudSend(); });
  }

  // ─────────────────────────────────────────────────────── ODTWARZANIE SPOTIFY (playlisty, urządzenia)
  /**
   * Logowanie osobne od automatu (live.js): to tutaj prosi o uprawnienia do tworzenia playlist
   * i sterowania odtwarzaczem (player.js, PKCE, bez sekretu — wszystko w tej przeglądarce).
   */
  function setPlayerMsg(text, warn = false) {
    state.playerMsg = text ? { text, warn } : null;
    const st = document.getElementById('player-status');
    if (!st) return;
    // Adres na końcu komunikatu (gotowa playlista) zamieniamy na przycisk.
    const m = /^(.*?)\s*(?:Otwórz:\s*)?(https:\/\/open\.spotify\.com\/\S+)$/s.exec(text || '');
    st.innerHTML = m ? `<span>${esc(m[1])}</span><a class="btn btn--outline btn--sm" href="${esc(m[2])}" target="_blank" rel="noopener">Otwórz playlistę</a>` : esc(text || '');
    st.classList.toggle('is-error', Boolean(text && warn));
  }

  const DEVICE_ICONS = { smartphone: 'i-phone', tablet: 'i-phone', computer: 'i-laptop' };
  const DEVICE_NAMES = { smartphone: 'Telefon', tablet: 'Tablet', computer: 'Komputer', speaker: 'Głośnik', tv: 'Telewizor', automobile: 'Samochód' };
  function renderPlayer() {
    const P = window.SpotiPlayer;
    const connected = Boolean(P && P.isConnected());
    document.getElementById('player-connect-box').classList.toggle('hidden', connected);
    document.getElementById('player-connected-box').classList.toggle('hidden', !connected);
    document.getElementById('player-account').classList.toggle('hidden', !connected);
    const who = state.playerWho && (state.playerWho.display_name || state.playerWho.id);
    document.getElementById('player-who').textContent = who ? `Konto: ${who}` : 'Konto połączone';
    document.getElementById('player-make-playlist').disabled = state.playerBusy;
    const refresh = document.getElementById('player-refresh-devices');
    refresh.disabled = state.playerBusy;
    refresh.classList.toggle('is-busy', Boolean(state.playerBusy));
    if (state.rows.length) document.getElementById('player-playlist-info').textContent = `Najczęściej słuchane utwory ${periodName()}, najwyżej 50. Prywatna playlista na Twoim koncie.`;
    const list = document.getElementById('player-devices');
    const devices = state.playerDevices;
    if (!devices) list.innerHTML = state.playerBusy ? '<li class="dev-empty">Szukam urządzeń…</li>' : '<li class="dev-empty">Odśwież, żeby zobaczyć urządzenia.</li>';
    else if (!devices.length) list.innerHTML = '<li class="dev-empty"><span>Nie widać żadnego urządzenia. Otwórz appkę Spotify na telefonie na pierwszym planie (samo działanie w tle zwykle nie wystarczy) i wróć tutaj — lista odświeży się sama.</span><a class="btn btn--outline btn--sm" href="https://open.spotify.com/" target="_blank" rel="noopener">Otwórz Spotify</a></li>';
    else {
      list.innerHTML = devices.map((d) => {
        const type = String(d.type || '').toLowerCase();
        return `<li class="dev${d.is_active ? ' is-active' : ''}"><svg class="ico" aria-hidden="true"><use href="#${DEVICE_ICONS[type] || 'i-speaker'}"/></svg>
          <span class="dev-text"><b>${esc(d.name)}</b><small>${d.is_active ? 'Wybrane teraz' : DEVICE_NAMES[type] || 'Urządzenie'}</small></span>
          ${d.is_active || !d.id ? '' : `<button type="button" class="btn btn--outline btn--sm" data-play-device="${esc(d.id)}" ${state.playerBusy ? 'disabled' : ''}>Graj tu</button>`}</li>`;
      }).join('');
    }
  }

  function openPlayer() {
    const P = window.SpotiPlayer;
    document.getElementById('player-redirect-uri').value = P ? P.redirectUri() : '';
    renderPlayer();
    openDialog('player-panel');
    if (P && P.isConnected()) playerRefreshDevices({ quiet: true });
  }

  async function playerLogin() {
    const P = window.SpotiPlayer;
    if (!P) return;
    try { localStorage.setItem(NOW_SLOT_KEY, String(state.slot)); } catch { /* ignoruj */ }
    setPlayerMsg('Przekierowuję do Spotify…');
    try { await P.login(); } catch (err) { setPlayerMsg(err.message || 'Nie udało się rozpocząć logowania.', true); }
  }

  async function playerAfterConnect() {
    const P = window.SpotiPlayer;
    if (!P || !P.isConnected()) return;
    try { state.playerWho = await P.me(); } catch { /* pokażemy bez imienia */ }
    renderPlayer();
  }

  function playerLogout() {
    window.SpotiPlayer && window.SpotiPlayer.disconnect();
    state.playerWho = null;
    state.playerDevices = null;
    if (nowUi) nowUi.ask();
    setPlayerMsg('Rozłączono.');
    renderPlayer();
  }

  /** Playlista z aktualnej topki utworów (ten sam zakres i sortowanie co na stronie). */
  async function playerMakePlaylist() {
    const P = window.SpotiPlayer;
    if (!P || state.playerBusy) return;
    state.playerBusy = true;
    renderPlayer();
    try {
      const { from, to } = currentBounds();
      const tracks = A.top(sliceOf(state.rows, from, to), 'track', { sortBy: state.sortBy, limit: 50 });
      if (!tracks.length) throw new Error('Brak utworów w tym zakresie.');
      setPlayerMsg(`Szukam ${tracks.length} utworów na Spotify…`);
      const uris = [];
      for (const t of tracks) {
        if (t.uri && /^spotify:track:/.test(t.uri)) { uris.push(t.uri); continue; }
        const found = await P.searchTrackUri(t.name, t.artist).catch(() => null);
        if (found) uris.push(found);
      }
      if (!uris.length) throw new Error('Nie znaleziono żadnego z tych utworów na Spotify.');
      setPlayerMsg('Tworzę playlistę…');
      const name = `Top ${uris.length} ${periodName()} (SpotiStats)`;
      const playlist = await P.createPlaylist(name, `Wygenerowano w SpotiStats, ${fmtDate(Date.now())}.`);
      await P.addTracks(playlist.id, uris);
      const skipped = tracks.length - uris.length;
      setPlayerMsg(`Gotowe: „${name}”, ${uris.length} utworów${skipped ? ` (${skipped} nie znaleziono)` : ''}. Otwórz: ${playlist.external_urls.spotify}`);
    } catch (err) {
      setPlayerMsg(err.message || 'Nie udało się zrobić playlisty.', true);
    } finally {
      state.playerBusy = false;
      renderPlayer();
    }
  }

  async function playerRefreshDevices({ quiet = false } = {}) {
    const P = window.SpotiPlayer;
    if (!P || state.playerBusy) return;
    state.playerBusy = true;
    renderPlayer();
    try {
      state.playerDevices = await P.getDevices();
      if (!quiet) setPlayerMsg(''); // pusta lista sama mówi, co zrobić
    } catch (err) {
      setPlayerMsg(err.message || 'Nie udało się pobrać urządzeń.', true);
    } finally {
      state.playerBusy = false;
      renderPlayer();
    }
  }

  async function playerPlayOnDevice(deviceId) {
    const P = window.SpotiPlayer;
    if (!P || state.playerBusy) return;
    state.playerBusy = true;
    renderPlayer();
    try {
      await P.transferPlayback(deviceId, true);
      setPlayerMsg('Przełączono odtwarzanie na to urządzenie.');
      state.playerDevices = await P.getDevices().catch(() => state.playerDevices);
    } catch (err) {
      setPlayerMsg(err.message || 'Nie udało się przełączyć odtwarzania.', true);
    } finally {
      state.playerBusy = false;
      renderPlayer();
    }
  }

  function wirePlayer() {
    document.getElementById('btn-player').addEventListener('click', () => { closeMenu(); openPlayer(); });
    document.getElementById('player-login').addEventListener('click', playerLogin);
    document.getElementById('player-logout').addEventListener('click', playerLogout);
    document.getElementById('player-make-playlist').addEventListener('click', playerMakePlaylist);
    document.getElementById('player-refresh-devices').addEventListener('click', () => playerRefreshDevices());
    // Powrót z aplikacji Spotify: lista urządzeń odświeża się sama.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && dialogOpen('player-panel') && window.SpotiPlayer && window.SpotiPlayer.isConnected()) playerRefreshDevices({ quiet: true });
    });
    document.getElementById('player-devices').addEventListener('click', (e) => {
      const b = e.target.closest('[data-play-device]');
      if (b) playerPlayOnDevice(b.dataset.playDevice);
    });
    const copyBtn = document.getElementById('player-redirect-copy');
    copyBtn.addEventListener('click', async () => {
      const input = document.getElementById('player-redirect-uri');
      try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
      copyBtn.textContent = 'Skopiowano ✓';
      setTimeout(() => (copyBtn.textContent = 'Kopiuj'), 1500);
    });
  }

  // ─── Pamięć znalezionych URI utworów (klucz: wykonawca+tytuł → spotify:track:…) ───────────
  // Gdy jesteś połączony, wyszukujemy z góry adresy widocznych utworów bez znanego URI (z eksportu),
  // żeby link/odtwarzanie było gotowe w chwili kliknięcia, a nie dopiero po wyszukaniu na klik.
  // Zapamiętane w localStorage (działa między wizytami), plus w pamięci sesji pilnujemy, czego już
  // próbowaliśmy (także przy porażce), żeby nie bić bez końca w limity zapytań Spotify.
  const URI_CACHE_KEY = 'ss_track_uri_cache';
  const uriCacheKey = (track, artist) => `${artist || ''}\u241F${track || ''}`;
  let uriCache = null;
  let uriCacheDirty = false;
  function loadUriCache() {
    if (uriCache) return uriCache;
    try { uriCache = JSON.parse(localStorage.getItem(URI_CACHE_KEY) || '{}'); } catch { uriCache = {}; }
    return uriCache;
  }
  function saveUriCacheSoon() {
    if (uriCacheDirty) return;
    uriCacheDirty = true;
    setTimeout(() => {
      uriCacheDirty = false;
      try { localStorage.setItem(URI_CACHE_KEY, JSON.stringify(uriCache)); } catch { /* np. tryb prywatny — trudno */ }
    }, 500);
  }
  const triedThisSession = new Set(); // klucze, które już próbowaliśmy (sukces lub nie) — nie ponawiamy w tej sesji
  function applyUriToEl(el, uri) {
    el.dataset.listenUri = uri;
    const direct = spotifyTrackUrl(uri);
    if (direct) el.href = direct;
  }
  async function resolveTrackUri(track, artist) {
    const P = window.SpotiPlayer;
    const key = uriCacheKey(track, artist);
    const cache = loadUriCache();
    if (cache[key]) return cache[key];
    if (!P) return null;
    const uri = await P.searchTrackUri(track, artist).catch(() => null);
    if (uri) { cache[key] = uri; saveUriCacheSoon(); }
    return uri;
  }
  /** Wyszukuje z góry (sekwencyjnie, z przerwą) adresy widocznych na stronie przycisków „Posłuchaj”
   *  bez znanego URI, żeby klik od razu miał gotowy, konkretny link zamiast wyszukiwarki. */
  let prefetchRunning = false;
  async function prefetchListenUris() {
    const P = window.SpotiPlayer;
    if (!P || !P.isConnected() || prefetchRunning) return;
    const cache = loadUriCache();
    const todo = [];
    document.querySelectorAll('a.listen-btn[data-kind="track"]').forEach((el) => {
      if (/^spotify:track:/.test(el.dataset.listenUri || '')) return; // już ma konkretny URI
      const key = uriCacheKey(el.dataset.listenTrack, el.dataset.listenArtist);
      if (cache[key]) { applyUriToEl(el, cache[key]); return; } // znany od wcześniej — zastosuj od razu
      if (triedThisSession.has(key)) return;
      todo.push(el);
    });
    if (!todo.length) return;
    prefetchRunning = true;
    try {
      for (const el of todo.slice(0, 40)) { // ostrożny limit na jedno skanowanie, żeby nie bić w limity Spotify
        const track = el.dataset.listenTrack, artist = el.dataset.listenArtist;
        const key = uriCacheKey(track, artist);
        if (triedThisSession.has(key)) continue;
        triedThisSession.add(key);
        const uri = await resolveTrackUri(track, artist);
        if (uri) {
          document.querySelectorAll(`a.listen-btn[data-kind="track"][data-listen-track="${cssEsc(track)}"][data-listen-artist="${cssEsc(artist)}"]`)
            .forEach((e) => applyUriToEl(e, uri));
        }
        await new Promise((r) => setTimeout(r, 120)); // nie od razu, odrobina odstępu między zapytaniami
      }
    } finally {
      prefetchRunning = false;
    }
  }
  function cssEsc(s) {
    return window.CSS && CSS.escape ? CSS.escape(s || '') : String(s || '').replace(/["\\]/g, '\\$&');
  }
  /** Z góry zleca (przez wspólny magazyn SpotiArt — sam pamięta i ogranicza zapytania) pobranie
   *  30-sekundowych fragmentów (Deezer) dla widocznych utworów, żeby były gotowe od razu na klik. */
  function prefetchPreviews() {
    if (!art || isDemo()) return;
    document.querySelectorAll('a.listen-btn[data-kind="track"]').forEach((el) => {
      art.preview(el.dataset.listenTrack, el.dataset.listenArtist);
    });
  }
  /** Odśwież listę co jakiś czas, gdy strona się zmienia (nowa zakładka, zakres, dane) — bez podpinania
   *  się pod każdą funkcję renderującą z osobna. */
  function wirePrefetchListenUris() {
    let timer = null;
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => { prefetchListenUris(); prefetchPreviews(); }, 400); };
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    schedule();
  }

  // ─── Odtwarzanie fragmentu w aplikacji (Deezer, 30s) — bez przechodzenia do Spotify ────────
  let previewEl = null;
  function previewAudio() {
    if (!previewEl) {
      previewEl = new Audio();
      previewEl.addEventListener('ended', () => setPreviewPlaying(null));
    }
    return previewEl;
  }
  let previewPlayingKey = null;
  function setPreviewPlaying(key) {
    previewPlayingKey = key;
    document.querySelectorAll('a.listen-btn[data-kind="track"]').forEach((el) => {
      const use = el.querySelector('use');
      if (!use) return;
      const isThis = key && uriCacheKey(el.dataset.listenTrack, el.dataset.listenArtist) === key;
      use.setAttribute('href', isThis ? '#i-pause' : '#i-play');
    });
  }
  /** Gra 30-sekundowy fragment z Deezera w samej aplikacji — pierwszy wybór na klik w „Posłuchaj”
   *  przy utworze, bo nie wymaga ani logowania do Spotify, ani przechodzenia do appki/przeglądarki.
   *  Drugi klik w ten sam utwór zatrzymuje. Zwraca true, jeśli coś się stało (zagrało/zatrzymało) —
   *  false, gdy fragmentu jeszcze nie znamy (wtedy wireListenButtons leci dalej do Spotify). */
  function playTrackPreview(el) {
    if (!art || isDemo()) return false;
    const track = el.dataset.listenTrack, artist = el.dataset.listenArtist;
    const key = uriCacheKey(track, artist);
    const audio = previewAudio();
    if (previewPlayingKey === key && !audio.paused) { audio.pause(); setPreviewPlaying(null); return true; }
    const url = art.preview(track, artist); // tylko to, co już w pamięci — bez czekania (patrz prefetchPreviews)
    if (!url) return false;
    audio.src = url;
    audio.play().catch(() => setPreviewPlaying(null));
    setPreviewPlaying(key);
    return true;
  }

  /** Klik w „Posłuchaj” przy utworze — kolejność prób (na prośbę Bartka: najpierw coś w aplikacji,
   *  Spotify dopiero jak nie da się inaczej, a wyszukiwarka tylko w ostateczności):
   *  1) fragment z Deezera w samej aplikacji (playTrackPreview) — bez przechodzenia do Spotify;
   *  2) jeśli jesteś połączony: od razu gra na Twoim aktywnym urządzeniu Spotify Connect;
   *  3) w ostateczności otwiera TEN utwór w Spotify (nie samą wyszukiwarkę, nawet jeśli URI
   *     znaleziono dopiero teraz przez wyszukiwanie) — to najczęstsza ścieżka na iPhonie, gdzie
   *     zwykle nie ma aktywnego urządzenia. Okno otwieramy od razu, zanim poleci zapytanie do
   *     Spotify (await), bo Safari na telefonie blokuje window.open wywołane poza bezpośrednią
   *     reakcją na klik. */
  async function playTrackNow(el) {
    const P = window.SpotiPlayer;
    // Jeśli adres już znamy (z eksportu albo z wcześniejszego wyszukania — patrz prefetchListenUris),
    // el.href prowadzi od razu do utworu, nie do wyszukiwarki.
    const uriAttr = el.dataset.listenUri;
    if (!(uriAttr && /^spotify:track:/.test(uriAttr))) {
      const cached = loadUriCache()[uriCacheKey(el.dataset.listenTrack, el.dataset.listenArtist)];
      if (cached) applyUriToEl(el, cached);
    }
    // Otwieramy OD RAZU, w tej samej, synchronicznej reakcji na klik, pod już znanym linkiem
    // (el.href — dokładnie to, co i tak otworzyłby zwykły link) — identycznie niezawodne jak zwykłe
    // kliknięcie, bez czekania na jakikolwiek await (Safari na telefonie blokuje window.open, gdy
    // wywołasz je poza bezpośrednią, synchroniczną reakcją na gest użytkownika). Dopiero potem w tle
    // próbujemy odtworzyć utwór na Spotify Connect; jeśli się uda, zamykamy już niepotrzebne okno.
    // Uwaga: window.open(..., 'noopener') zawsze zwraca null (to sens „noopener” — brak referencji),
    // więc nie dałoby się go potem zamknąć. Zamiast tego otwieramy normalnie i od razu zrywamy
    // opiekuna (popup.opener = null) — ten sam efekt bezpieczeństwa, ale z referencją w ręku.
    const popup = window.open(el.href, '_blank');
    if (popup) popup.opener = null;
    try {
      const uri = (el.dataset.listenUri && /^spotify:track:/.test(el.dataset.listenUri))
        ? el.dataset.listenUri
        : await resolveTrackUri(el.dataset.listenTrack, el.dataset.listenArtist);
      if (!uri) throw new Error('nie znaleziono utworu');
      await P.playUris([uri]);
      if (popup) popup.close(); // zagrało na urządzeniu — otwarta karta niepotrzebna
    } catch {
      // Nic do zrobienia — popup już pokazuje utwór (el.href), to wystarczający efekt kliknięcia.
    }
  }
  function wireListenButtons() {
    // Faza przechwytywania (capture): wiersze list wyłączają sobie propagację kliku na „Posłuchaj”
    // (onclick="event.stopPropagation()", żeby nie otwierały karty utworu) — to zatrzymałoby zwykły,
    // bąbelkowy nasłuch na document zanim by do niego doszło.
    document.addEventListener('click', (e) => {
      const el = e.target.closest('a.listen-btn[data-kind="track"]');
      if (!el) return;
      if (playTrackPreview(el)) { e.preventDefault(); return; } // zagrało (albo zatrzymało) w aplikacji — koniec
      const P = window.SpotiPlayer;
      if (!P || !P.isConnected()) return; // ani fragmentu, ani połączenia — zwykły link otwiera appkę/przeglądarkę sam
      e.preventDefault();
      playTrackNow(el);
    }, true);
    wirePrefetchListenUris();
  }

  /** Podświetla w menu sekcję, którą akurat czytasz. */
  /** Bez przypadkowego przybliżania: szczypanie i podwójne stuknięcie (iOS ignoruje user-scalable=no). */
  function blockZoom() {
    const stop = (e) => e.preventDefault();
    document.addEventListener('gesturestart', stop, { passive: false });
    document.addEventListener('gesturechange', stop, { passive: false });
    document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || (e.scale && e.scale !== 1)) e.preventDefault(); }, { passive: false });
    // Podwójne stuknięcie blokuje CSS: touch-action: manipulation.
  }

  // ─────────────────────────────────────────────────────── HASŁO
  /**
   * Dane na GitHubie są zaszyfrowane hasłem (szyfr.json + crypt.js). Pierwsze wejście na urządzeniu
   * pyta o hasło, potem klucz zostaje w tej przeglądarce i strona już nie pyta.
   */
  async function passGate() {
    const L = window.SpotiLive;
    if (!L || !L.loadConfig || !window.SpotiCrypt || location.protocol === 'file:') return;
    // Zapamiętane hasło i konfiguracja: wchodzimy od razu, a zmianę hasła sprawdzamy w tle.
    const known = L.cachedConfig();
    if (known !== undefined && (known === null || await L.restoreKey(known))) {
      L.loadConfig().then(async (fresh) => {
        if ((fresh && fresh.salt) === (known && known.salt)) return;
        if (fresh) await L.forgetKey();
        location.reload();
      }).catch(() => {});
      return;
    }
    let config;
    try { config = await L.loadConfig(); } catch { config = undefined; }
    if (config === null) return; // szyfrowanie wyłączone
    if (await L.restoreKey(config || null)) return;
    if (config === undefined) return; // brak sieci i brak zapamiętanego hasła — i tak nic nie wczytamy z GitHuba
    const gate = document.getElementById('gate');
    const form = document.getElementById('gate-form');
    const input = document.getElementById('gate-input');
    const msg = document.getElementById('gate-msg');
    const btn = document.getElementById('gate-btn');
    document.getElementById('gate-hint').textContent = config.hint ? `Podpowiedź: ${config.hint}` : '';
    gate.classList.remove('hidden');
    document.body.classList.add('is-locked');
    input.focus();
    await new Promise((resolve) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pw = input.value;
        if (!pw || btn.disabled) return;
        btn.disabled = true;
        msg.textContent = 'Sprawdzam…';
        let ok = false;
        try { ok = await L.tryPassword(pw, config); } catch (err) { msg.textContent = err.message || 'Coś poszło nie tak.'; btn.disabled = false; return; }
        btn.disabled = false;
        if (!ok) {
          msg.textContent = 'Złe hasło. Spróbuj jeszcze raz.';
          input.select();
          form.classList.remove('is-shake'); void form.offsetWidth; form.classList.add('is-shake');
          return;
        }
        msg.textContent = '';
        resolve();
      });
    });
    gate.classList.add('is-leaving');
    document.body.classList.remove('is-locked');
    setTimeout(() => gate.classList.add('hidden'), reduceMotion() ? 0 : 220);
  }

  async function init() {
    blockZoom();
    if (window.SpotiPlayer) {
      try { if (await window.SpotiPlayer.completeLogin()) setPlayerMsg('Połączono ze Spotify.'); } catch (err) { setPlayerMsg(err.message || 'Logowanie do Spotify się nie udało.', true); }
    }
    await passGate();
    const lockBtn = document.getElementById('btn-lock');
    if (lockBtn) {
      lockBtn.classList.toggle('hidden', !dataKey());
      lockBtn.addEventListener('click', async () => { await window.SpotiLive.forgetKey(); location.reload(); });
    }
    loadPrefs();
    state.booting = Boolean(window.SpotiLive) && location.protocol !== 'file:';
    wire();
    wireRace();
    // Osobne funkcje dostają tylko to, czego potrzebują, a same nie sięgają do stanu strony.
    const kit = {
      rows: () => state.rows, sortBy: () => state.sortBy, nf, esc, artistAvatar, coverAvatar, artistUrl, coverUrl, reduceMotion, trackList, listenLink, stat, fmtDate,
      /** Klik albo Enter w wierszu: karta utworu, albumu lub wykonawcy. */
      pick(e) {
        if (pickItem(e) || (e.type === 'keydown' && e.key !== 'Enter')) return;
        const el = e.target.closest('[data-artist]');
        if (el) selectArtist(el.dataset.artist, true);
      }
    };
    recap = window.SpotiRecap.create(kit);
    document.getElementById('btn-recap').addEventListener('click', () => { closeMenu(); recap.open(); });
    daysUi = window.SpotiDaysUi.create(kit);
    musicUi = window.SpotiMusicUi.create({ ...kit, hueOf, listLimit, moreButtons, plural, allRows: kit.rows, info: () => (isDemo() ? DEMO_MUSIC : state.music) });
    topUi = window.SpotiTopUi.create({ ...kit, hueOf, valueOf, otherValueOf, delta, moreButtons, isPhone, trackKey: A.trackKey, tints, imageColor: SpotiArt.imageColor });
    searchUi = window.SpotiSearch.create(kit);
    if (window.SpotiPlayer) nowUi = window.SpotiNow.create({
      rows: kit.rows, nf, esc, player: window.SpotiPlayer,
      // Logowanie należy do jednej osoby, więc na cudzym koncie paska nie ma.
      active: () => state.tab === 'home' && state.profile !== null && state.slot === Number(localStorage.getItem(NOW_SLOT_KEY) || 1),
      openTrack: (key) => openItem('track', key),
      openArtist: (name) => selectArtist(name, true)
    });
    wireTabs();
    wireCloud();
    wireDialogs();
    wirePlayer();
    wireListenButtons();
    if (window.SpotiPlayer && window.SpotiPlayer.isConnected()) playerAfterConnect();
    if (state.playerMsg) openPlayer(); // powrót z logowania: pokaż wynik tam, gdzie się zaczęło
    wireRefresh();
    renderAccounts();
    if (!state.profile) showWho();
    await loadSlot(state.slot);
    loadAccounts();
    // Konta zapisane tylko w tej przeglądarce (do „Ty i znajomy”) — same klucze, bez wczytywania danych.
    idb('readonly', (st) => st.getAllKeys()).then((keys) => {
      for (const k of keys || []) { const n = k === 'me' ? 1 : Number(String(k).replace('konto-', '')); if (n >= 1 && n <= 5) localSlots.add(n); }
      if (state.rows.length) render();
    }).catch(() => {});
  }

  /**
   * Otwieranie z pamięci urządzenia i działanie bez internetu (sw.js). Nowa wersja pobiera się w tle
   * (sw.js robi tam skipWaiting), ale strona już otwarta tego nie czuje, dopóki ktoś jej nie odświeży —
   * stąd widoczny banner, żeby dało się to zrobić jednym dotknięciem (ważne zwłaszcza na telefonie,
   * gdzie aplikacja dodana do ekranu początkowego sama się nie przeładowuje).
   */
  function wireServiceWorker() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    const banner = document.getElementById('update-banner');
    const showBanner = () => banner && banner.classList.remove('hidden');
    const track = (worker) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) showBanner();
      });
    };
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) showBanner();
      track(reg.installing);
      reg.addEventListener('updatefound', () => track(reg.installing));
      // Sprawdzenie aktualizacji od razu i przy każdym powrocie do aplikacji — nie czekamy na to,
      // aż przeglądarka sama zechce sprawdzić (na telefonie bywa to rzadko).
      const check = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      window.addEventListener('online', check);
    }).catch(() => {});
    const btn = document.getElementById('update-reload');
    if (btn) btn.addEventListener('click', () => location.reload());
  }
  wireServiceWorker();

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
