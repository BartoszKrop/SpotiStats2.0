/*
 * SpotiStats — Dane z gałęzi „dane”: wczytanie konta, odświeżanie, komunikaty automatu, zapis eksportu na GitHubie.
 * Najważniejsze: loadSlot, readData, applyData, refreshData, cloudSend.
 */
'use strict';

// ─── KONTA I AUTOMAT (gałąź „dane”)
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
  renderAsked();
  const help = document.getElementById('friend-help');
  help.classList.toggle('hidden', slot === 1);
  if (slot === 1) return;
  help.innerHTML = `${inviteHtml(slot)}
      <p class="setup-note">Możesz też po prostu wrzucić tu jego plik .zip z eksportem — zostanie tylko w Twojej przeglądarce.</p>`;
}

// ─── OCZEKIWANIE NA EKSPORT
const askedKey = () => `ss_asked_${state.slot}`;
function renderAsked() {
  let asked = 0;
  try { asked = Number(localStorage.getItem(askedKey())) || 0; } catch { /* ignoruj */ }
  const days = asked ? Math.max(0, window.SpotiDays.dayIndex(Date.now()) - window.SpotiDays.dayIndex(asked)) : 0;
  document.getElementById('wait-text').innerHTML = asked
    ? `Prośba z <b>${fmtDate(asked)}</b> (${days ? `${plDays(days)} temu` : 'dzisiaj'}). ${days > 30 ? 'To już ponad 30 dni — sprawdź spam albo wyślij prośbę jeszcze raz.' : 'Spotify ma na odpowiedź do 30 dni, zwykle to kilka.'}`
    : 'Zwykle trwa to kilka dni. Potwierdź prośbę w mailu od Spotify.';
  document.getElementById('btn-asked').textContent = asked ? 'Zapomnij tę datę' : 'Prośba wysłana, zapamiętaj dzisiejszą datę';
  document.getElementById('step-ask').classList.toggle('is-done', Boolean(asked));
}
function toggleAsked() {
  try {
    if (localStorage.getItem(askedKey())) localStorage.removeItem(askedKey());
    else localStorage.setItem(askedKey(), String(Date.now()));
  } catch { /* ignoruj */ }
  renderAsked();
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

// ─── ZAPIS NA GITHUBIE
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

function saveTokenOnBlur() {
  const el = document.getElementById('cloud-token');
  el.addEventListener('change', () => {
    if (!el.value.trim()) return;
    setToken(el.value.trim());
    cloudTokenState = 'unknown';
    setCloudMsg('Token zapisany w tej przeglądarce.');
  });
}
function renderCloud() {
  const acc = accountOf(state.slot);
  const token = getToken();
  document.getElementById('cloud-token-box').classList.toggle('hidden', Boolean(token) && cloudTokenState !== 'bad');
  document.getElementById('cloud-forget').classList.toggle('hidden', !token);
  document.getElementById('cloud-remove').classList.toggle('hidden', !acc.export);
  document.getElementById('cloud-name-box').classList.remove('hidden');
  const nameEl = document.getElementById('cloud-name');
  if (nameEl && document.activeElement !== nameEl && !nameEl.value) nameEl.value = acc.name || '';
  document.getElementById('cloud-send').disabled = state.cloudBusy || !hasExport();
}
