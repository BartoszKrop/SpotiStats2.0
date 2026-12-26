/*
 * SpotiStats — Podstawy: stan, zapis w IndexedDB, import eksportu, animacje, formatowanie, zakres dat.
 * Najważniejsze: state (cały stan strony), savePrefs, currentBounds, sliceOf, esc, nf, minutes, plural, stat, cached.
 */
'use strict';

// ─── STAN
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
  addedSince: 0, // czas ostatniego odsłuchu sprzed pociągnięcia: nowsze wiersze się animują
  textSize: '1', // „Wielkość tekstu”: mnożnik --ts
  recentCount: 0, // 0 = tyle, ile na start (telefon 3, komputer 10)
  timeView: 'trend', // zakładka „W czasie”: 'trend' = ranking, 'compare' = dwa okresy
  raceMode: 'total', // Wyścig: 'total' = od początku, 'year' i 'half' = z ostatnich 12 i 6 miesięcy
  raceKind: 'artist', // kto się ściga: 'artist', 'track' albo 'album'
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

/** Wybory z zamkniętej listy: nieznane wartości (np. z nowszej wersji) są ignorowane. */
const PREF_VALUES = {
  tab: ['home', 'discover', 'habits', 'time', 'friends'], taTab: ['artists', 'tracks', 'albums'], textSize: ['0.9', '1', '1.15', '1.32'],
  raceKind: ['artist', 'track', 'album'], raceMode: ['total', 'year', 'half'], recordsKind: ['artist', 'track']
};
const PREF_KEYS = ['range', 'year', 'sortBy', 'topKind', 'artist', 'artistSpan', 'slot', 'customFrom', 'customTo', 'timeView', ...Object.keys(PREF_VALUES)];
function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    for (const k of PREF_KEYS) if (p[k] != null && (!PREF_VALUES[k] || PREF_VALUES[k].includes(p[k]))) state[k] = p[k];
    const prof = Number(localStorage.getItem(PROFILE_KEY));
    state.profile = prof >= 1 && prof <= 5 ? prof : null;
    const q = Number(new URLSearchParams(location.search).get('konto'));
    if (q >= 1 && q <= 5) { state.profile = q; localStorage.setItem(PROFILE_KEY, String(q)); }
    if (state.profile) state.slot = state.profile;
  } catch { /* brak dostępu do localStorage — trudno */ }
}
function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(Object.fromEntries(PREF_KEYS.map((k) => [k, state[k]]))));
  } catch { /* ignoruj */ }
}

// ─── INDEXEDDB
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

// ─── IMPORT
async function readFiles(fileList, progress = () => {}) {
  const files = [];
  const errors = [];
  let index = 0;
  for (const file of fileList) {
    const share = index++ / fileList.length; // każdy wybrany plik to równa część paska
    progress(share, `Wczytuję ${file.name}…`);
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.zip')) {
      if (typeof JSZip === 'undefined') { errors.push(`${file.name}: brak obsługi ZIP (nie wczytano jszip.min.js)`); continue; }
      let zip;
      try { zip = await JSZip.loadAsync(file); } catch { errors.push(`${file.name}: nie da się otworzyć archiwum ZIP`); continue; }
      const entries = Object.values(zip.files).filter((e) => !e.dir && A.classifyFile(e.name) !== 'skip');
      let done = 0;
      for (const entry of entries) {
        progress(share + done++ / entries.length / fileList.length, `Wczytuję plik ${done} z ${entries.length}…`);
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
  const bar = document.getElementById('import-progress');
  bar.classList.remove('hidden');
  const progress = (value, text) => { bar.value = value; status.textContent = text; };
  try {
    const { files, errors } = await readFiles([...fileList], progress);
    progress(0.95, 'Liczę statystyki…');
    await new Promise((r) => setTimeout(r, 30)); // niech pasek zdąży się narysować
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
  } finally {
    bar.classList.add('hidden');
  }
}

// ─── ANIMACJE
const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Podpis danych — animujemy wejście tylko gdy się zmienił (nie przy przerysowaniu po zdjęciach czy obrocie). */
const dataSig = () => `${state.slot}|${state.range}|${state.customFrom}|${state.customTo}|${state.year}|${state.sortBy}|${state.meta && state.meta.demo ? 'demo' : ''}`;
function enter(el, sig) {
  if (!el || el.dataset.sig === sig) return;
  const first = el.dataset.sig == null;
  el.dataset.sig = sig;
  if (flipping && el.querySelector('li, .star, .artist-card')) return; // te listy przesuwają się same (flipRender)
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

// ─── FORMATOWANIE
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

const RANGE_NAMES = { custom: 'w wybranym zakresie', '7d': 'w ostatnich 7 dniach', '28d': 'w ostatnich 28 dniach', '6m': 'w ostatnim półroczu', all: 'od początku' };

const valueOf = (it) => (state.sortBy === 'plays' ? `${nf.format(it.plays)} odtw.` : `${nf.format(minutes(it.ms))} min`);

/** Druga z miar: odtworzenia przy sortowaniu po minutach i odwrotnie. */
const otherValueOf = (it) => (state.sortBy === 'plays' ? `${nf.format(minutes(it.ms))} min` : `${nf.format(it.plays)} odtw.`);

/** Polska odmiana: plural(5, 'album', 'albumy', 'albumów'). */
const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
const plWeeks = (n) => `${nf.format(n)} ${n === 1 ? 'tydzień' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'tygodnie' : 'tygodni'}`;
const fmtWeek = (ms) => `tydzień od ${fmtDate(ms)}`;

const plDays = (n) => (n === 1 ? 'jeden dzień' : `${n} dni`);
/** Długość w ludzkich jednostkach: 9 dni, 5 tyg., 7 mies., 2,5 roku. */
function plSpan(days) {
  if (days < 14) return plDays(days);
  if (days < 70) return `${Math.round(days / 7)} tyg.`;
  if (days < 700) return `${Math.round(days / 30.4)} mies.`;
  const y = Math.round(days / 36.525) / 10;
  return `${nf.format(y)} ${Number.isInteger(y) ? (y < 5 ? 'lata' : 'lat') : 'roku'}`;
}
const pctOf = (x) => (x > 0 && x < 0.01 ? '<1%' : `${Math.round(x * 100)}%`).replace('<', '&lt;');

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

const fold = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');

// ─── ZAKRES
// Ten sam zakres = ta sama tablica, więc obliczenia (topki, podsumowania) liczą się tylko raz.
const sliceMemo = new Map();
let sliceMemoRows = null;
function sliceOf(rows, from, to) {
  if (rows !== state.rows) return A.sliceRange(rows, from, to);
  if (rows.length && from <= rows[0].t && to > rows[rows.length - 1].t) return rows;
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

// ─── KLAWIATURA
/** Wiersze udają przyciski, więc działają Enter i spacja; spacja nie może przy tym przewijać strony. */
function isActivate(e) {
  if (e.key === 'Enter') return true;
  if (e.key !== ' ') return false;
  e.preventDefault();
  return true;
}

// ─── RÓŻNE
/* Brakujące zdjęcia i okładki dociągane z publicznego API Deezera (tylko nazwy wykonawców/albumów). */
const isDemo = () => !!(state.meta && state.meta.demo);

const isPhone = () => window.matchMedia('(max-width: 900px)').matches;
function cached(cache, rows, make) {
  let v = cache.get(rows);
  if (!v) cache.set(rows, (v = make()));
  return v;
}
