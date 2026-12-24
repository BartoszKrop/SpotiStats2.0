/*
 * SpotiStats — odczyt automatycznie dociąganych odsłuchów z gałęzi „dane”
 * (zapisuje je workflow .github/workflows/spotify-sync.yml).
 * Do 5 kont: konta.json + konta/<n>/odsluchy/<rok>.json.
 */
(function (root) {
  'use strict';

  const DEFAULT_REPO = 'BartoszKrop/SpotiStats2.0';
  /** Client ID aplikacji Spotify — to publiczny identyfikator (widać go w każdym linku logowania), nie sekret. */
  const CLIENT_ID = '07ef9b62455442ad8f53cb2b1b348b60';
  const BRANCH = 'dane';
  const SLOTS = 5;
  /** Spotify unieważnia logowanie aplikacji po 6 miesiącach. */
  const TOKEN_LIFETIME_DAYS = 182;

  /** owner/repo — z adresu GitHub Pages (np. bartoszkrop.github.io/SpotiStats2.0), inaczej domyślne. */
  function repo() {
    const m = /^([^.]+)\.github\.io$/i.exec(location.hostname);
    const seg = location.pathname.split('/').filter(Boolean)[0];
    if (m && seg && !/\.html$/i.test(seg)) {
      const [defOwner, defRepo] = DEFAULT_REPO.split('/');
      if (m[1].toLowerCase() === defOwner.toLowerCase() && seg.toLowerCase() === defRepo.toLowerCase()) return DEFAULT_REPO;
      return `${m[1]}/${seg}`;
    }
    return DEFAULT_REPO;
  }

  const rawUrl = (path) => `https://raw.githubusercontent.com/${repo()}/${BRANCH}/${path}`;
  const actionsUrl = () => `https://github.com/${repo()}/actions/workflows/spotify-sync.yml`;

  // ─── hasło: dane na gałęzi „dane” są zaszyfrowane (crypt.js), klucz trzymamy w tej przeglądarce
  const KEY_STORE = 'ss_klucz';
  let dataKey = null;
  const key = () => dataKey;

  // ─── pamięć urządzenia: ostatnio pobrane pliki z gałęzi „dane” (tak jak leżą na GitHubie, czyli zaszyfrowane)
  const DATA_CACHE = 'ss-dane-v1';
  const CONFIG_STORE = 'ss_szyfr';
  let offline = false;
  const openCache = async () => { try { return root.caches ? await root.caches.open(DATA_CACHE) : null; } catch { return null; } };

  /** Ostatnio widziany szyfr.json: undefined = jeszcze żaden, null = szyfrowanie wyłączone. */
  function cachedConfig() {
    try {
      const s = localStorage.getItem(CONFIG_STORE);
      return s === null ? undefined : JSON.parse(s);
    } catch { return undefined; }
  }
  function rememberConfig(config) {
    try { localStorage.setItem(CONFIG_STORE, JSON.stringify(config)); } catch { /* ignoruj */ }
    return config;
  }

  /** szyfr.json leży obok strony (gałąź main). null = szyfrowanie wyłączone. */
  async function loadConfig() {
    const res = await fetch(`./szyfr.json?t=${Math.floor(Date.now() / 60_000)}`, { cache: 'no-store' });
    if (res.status === 404) return rememberConfig(null);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return rememberConfig(await res.json());
  }

  /** Klucz zapamiętany na tym urządzeniu. config = null (np. brak sieci) — bierzemy go bez sprawdzania. */
  async function restoreKey(config) {
    const C = root.SpotiCrypt;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY_STORE) || 'null'); } catch { /* brak localStorage */ }
    if (!C || !saved || !saved.k) return false;
    if (config && saved.salt !== config.salt) return false; // hasło zmienione
    try {
      const k = await C.importKey(saved.k);
      if (config && !(await C.verify(k, config))) return false;
      dataKey = k;
      return true;
    } catch { return false; }
  }

  /** Sprawdza hasło; dobre — zapamiętuje klucz na tym urządzeniu. */
  async function tryPassword(password, config) {
    const k = await root.SpotiCrypt.unlock(password, config);
    if (!k) return false;
    dataKey = k;
    try { localStorage.setItem(KEY_STORE, JSON.stringify({ salt: config.salt, k: await root.SpotiCrypt.exportKey(k) })); } catch { /* tylko na tę sesję */ }
    return true;
  }

  function forgetKey() {
    dataKey = null;
    try { localStorage.removeItem(KEY_STORE); } catch { /* ignoruj */ }
    return root.caches ? root.caches.delete(DATA_CACHE).catch(() => {}) : Promise.resolve();
  }

  /**
   * cached = tylko z pamięci urządzenia (brak pliku → błąd). Inaczej z sieci, a gdy się nie da —
   * ostatnia zapisana kopia.
   */
  async function getJson(path, { cached = false } = {}) {
    const url = rawUrl(path);
    const cache = await openCache();
    const stored = async () => (cache ? cache.match(url) : undefined);
    let res;
    if (cached) {
      res = await stored();
      if (!res) throw new Error('brak w pamięci');
    } else {
      try {
        // Parametr omija cache przeglądarki; raw.githubusercontent.com sam cache’uje do ~5 min.
        res = await fetch(`${url}?t=${Math.floor(Date.now() / 60_000)}`, { cache: 'no-store' });
      } catch (err) {
        offline = true;
        res = await stored();
        if (!res) throw err;
      }
      if (res.status === 404) {
        if (cache) cache.delete(url).catch(() => {});
        return null;
      }
      if (!res.ok) {
        const old = await stored();
        if (!old) throw new Error(`HTTP ${res.status}`);
        res = old;
      } else if (cache) {
        cache.put(url, res.clone()).catch(() => {});
      }
    }
    const parsed = await res.json();
    return root.SpotiCrypt ? root.SpotiCrypt.readParsed(parsed, dataKey) : parsed;
  }

  const emptySlots = () => Array.from({ length: SLOTS }, (_, i) => ({ slot: i + 1, name: null }));

  /**
   * Lista 5 miejsc: [{ slot, name, connectedAt, lastSync, error, files, base }].
   * Zgodność wstecz: przed podziałem na konta dane leżały w katalogu głównym gałęzi — to konto nr 1.
   */
  async function loadAccounts(opts) {
    if (!(opts && opts.cached)) offline = false;
    const index = await getJson('konta.json', opts);
    let slots;
    if (index && Array.isArray(index.slots)) {
      slots = emptySlots().map((e) => ({ ...e, ...(index.slots.find((s) => s.slot === e.slot) || {}), base: `konta/${e.slot}/` }));
    } else {
      const legacy = await getJson('status.json', opts);
      slots = emptySlots().map((e) => ({ ...e, base: `konta/${e.slot}/` }));
      if (legacy && legacy.connectedAt) slots[0] = { ...slots[0], ...legacy, name: legacy.name || null, base: '' };
    }
    // Eksport wgrany na GitHuba (spis konta/<n>/eksport.json) — osobno od odsłuchów z automatu.
    await Promise.all(slots.map(async (s) => {
      const m = await getJson(`konta/${s.slot}/eksport.json`, opts).catch(() => null);
      if (m && Array.isArray(m.files) && m.files.length) {
        s.export = m;
        if (!s.name && m.name) s.name = m.name;
      }
      // Profil (nazwa, zdjęcie, tło) ustawiony w aplikacji — ma pierwszeństwo przed nazwą z automatu.
      const p = await getJson(`konta/${s.slot}/profil.json`, opts).catch(() => null);
      if (p && typeof p === 'object') {
        s.profile = p;
        if (p.name) s.name = p.name;
      }
    }));
    return slots;
  }

  /** Wiersze eksportu z GitHuba (zwarty format → wiersze). */
  async function loadExportRows(account) {
    const parts = await Promise.all(account.export.files.map((f) => getJson(`konta/${account.slot}/${f}`)));
    if (!root.SpotiCloud) throw new Error('brak cloud.js');
    return root.SpotiCloud.decodeRows(parts.filter(Boolean));
  }

  /** Surowe wiersze (format rozszerzonego eksportu) jednego konta. */
  async function loadRows(account, opts) {
    const files = (account && account.files) || [];
    const parts = await Promise.all(files.map((f) => getJson(account.base + f, opts).catch(() => null)));
    return parts.filter(Array.isArray).flat();
  }

  /** Zdjęcia wykonawców zebrane przez automat: Map(nazwa małymi literami → url). */
  async function loadArtistImages(opts) {
    const data = (await getJson('wykonawcy.json', opts)) || {};
    const map = new Map();
    for (const [k, v] of Object.entries(data)) if (v && v.img) map.set(k, v.img);
    return map;
  }

  /** Okładki albumów zebrane przez automat: Map(„wykonawca|album” małymi literami → url). */
  async function loadAlbumCovers(opts) {
    const data = (await getJson('okladki.json', opts)) || {};
    const map = new Map();
    for (const [k, v] of Object.entries(data)) if (v && v.img) map.set(k, v.img);
    return map;
  }

  /** Lata wydania i gatunki zebrane przez automat: { albumy, wykonawcy }. */
  async function loadMusicInfo(opts) {
    const d = (await getJson('muzyka.json', opts)) || {};
    return { albumy: d.albumy || {}, wykonawcy: d.wykonawcy || {} };
  }

  function tokenAgeDays(account) {
    if (!account || !account.connectedAt) return null;
    return (Date.now() - Date.parse(account.connectedAt)) / 86_400_000;
  }

  root.SpotiLive = { isOffline: () => offline, cachedConfig, key, loadConfig, restoreKey, tryPassword, forgetKey, CLIENT_ID, SLOTS, repo, rawUrl, actionsUrl, loadAccounts, loadRows, loadExportRows, loadArtistImages, loadAlbumCovers, loadMusicInfo, tokenAgeDays, TOKEN_LIFETIME_DAYS };
})(globalThis);
