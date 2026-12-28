/*
 * SpotiStats — Odtwarzanie Spotify: okno połączenia, playlista z topki, urządzenia, przycisk „Posłuchaj”.
 * Najważniejsze: renderPlayer, playTrackNow, playTrackPreview, resolveTrackUri.
 */
'use strict';

// ─── LOSOWY UTWÓR
/** Losowy utwór z całej historii (nie tylko z bieżącego zakresu) — otwiera go na Spotify. */
function playRandomFromHistory() {
  if (!state.rows.length) return;
  const r = state.rows[Math.floor(Math.random() * state.rows.length)];
  window.open(spotifyUrlFor('track', { name: r.track, artist: r.artist, uri: r.uri }), '_blank', 'noopener');
}

// ─── ODTWARZANIE SPOTIFY (playlisty, urządzenia)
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

/**
 * Prywatna playlista z listy utworów ({ name, artist, uri }). Brakujące adresy wyszukuje w Spotify.
 * Zwraca { url, count, missed }.
 */
async function makeSpotifyPlaylist(tracks, nameFor, status) {
  const P = window.SpotiPlayer;
  if (!tracks.length) throw new Error('Brak utworów w tym zakresie.');
  status(`Szukam ${tracks.length} utworów na Spotify…`);
  const uris = [];
  for (const t of tracks) {
    if (t.uri && /^spotify:track:/.test(t.uri)) { uris.push(t.uri); continue; }
    const found = await resolveTrackUri(t.name, t.artist);
    if (found) uris.push(found);
  }
  if (!uris.length) throw new Error('Nie znaleziono żadnego z tych utworów na Spotify.');
  status('Tworzę playlistę…');
  const name = nameFor(uris.length);
  const playlist = await P.createPlaylist(name, `Wygenerowano w SpotiStats, ${fmtDate(Date.now())}.`);
  await P.addTracks(playlist.id, uris);
  return { name, url: playlist.external_urls.spotify, count: uris.length, missed: tracks.length - uris.length };
}
const playlistDone = (r) => `Gotowe: „${r.name}”, ${r.count} utworów${r.missed ? ` (nie udało się dopasować: ${r.missed})` : ''}.`;
/**
 * Przycisk „Zagraj” pod listą (kapsuła, wspólna playlista). Bez połączonego Spotify zostają linki przy utworach
 * i droga do połączenia. box = element z przyciskiem [data-play-list] i polem .panel-status.
 */
async function playList(box, tracks, nameFor) {
  const P = window.SpotiPlayer;
  const status = box.querySelector('.panel-status');
  const btn = box.querySelector('[data-play-list]');
  if (!P || !P.isConnected()) { openPlayer(); return; }
  btn.disabled = true;
  status.classList.remove('is-error');
  try {
    const r = await makeSpotifyPlaylist(tracks, nameFor, (t) => { status.textContent = t; });
    status.innerHTML = `<span>${esc(playlistDone(r))}</span><a class="btn btn--outline btn--sm" href="${esc(r.url)}" target="_blank" rel="noopener">Otwórz playlistę</a>`;
  } catch (err) {
    status.textContent = err.message || 'Nie udało się zrobić playlisty.';
    status.classList.add('is-error');
  } finally { btn.disabled = false; }
}
const playListHtml = () => {
  const on = Boolean(window.SpotiPlayer && window.SpotiPlayer.isConnected());
  return `<button type="button" class="btn btn--primary btn--wide" data-play-list>${on ? 'Zagraj' : 'Połącz Spotify, żeby zagrać'}</button>
    ${on ? '' : '<p class="panel-text">Bez połączenia posłuchasz pojedynczych utworów przyciskiem przy każdym.</p>'}<p class="panel-status" role="status" aria-live="polite"></p>`;
};

/** Playlista z aktualnej topki utworów (ten sam zakres i sortowanie co na stronie). */
async function playerMakePlaylist() {
  const P = window.SpotiPlayer;
  if (!P || state.playerBusy) return;
  state.playerBusy = true;
  renderPlayer();
  try {
    const { from, to } = currentBounds();
    const tracks = A.top(sliceOf(state.rows, from, to), 'track', { sortBy: state.sortBy, limit: 50 });
    const r = await makeSpotifyPlaylist(tracks, (n) => `Top ${n} ${periodName()} (SpotiStats)`, setPlayerMsg);
    setPlayerMsg(`${playlistDone(r)} Otwórz: ${r.url}`);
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

// ─── Pamięć znalezionych URI utworów (klucz: wykonawca+tytuł → spotify:track:…)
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

// ─── Odtwarzanie fragmentu w aplikacji (Deezer, 30s) — bez przechodzenia do Spotify
let previewEl = null;
function previewAudio() {
  if (!previewEl) {
    previewEl = new Audio();
    previewEl.addEventListener('ended', () => setPreviewPlaying(null));
    previewEl.addEventListener('timeupdate', () => {
      const done = previewEl.duration ? previewEl.currentTime / previewEl.duration : 0;
      document.getElementById('mini-progress').style.transform = `scaleX(${done})`;
    });
  }
  return previewEl;
}
let previewPlayingKey = null;
// Pasek nad dolnym menu: stan poza listami, więc przeżywa każde przerysowanie.
function showPlayerBar(el, track, artist) {
  const bar = document.getElementById('mini-player');
  const row = el.closest('.track-row, .item-head, li');
  const cover = row && row.querySelector('.avatar');
  document.getElementById('mini-cover').innerHTML = cover ? cover.outerHTML : coverAvatar(`${track} ${artist}`, artist, '', 'avatar--cover', track);
  document.getElementById('mini-title').textContent = track;
  document.getElementById('mini-full').href = el.href;
  document.getElementById('mini-progress').style.transform = 'scaleX(0)';
  document.getElementById('mini-note').textContent = 'fragment 30 s z Deezera';
  bar.classList.add('is-shown');
  document.body.classList.add('has-mini');
}
function hidePlayerBar() {
  document.getElementById('mini-player').classList.remove('is-shown');
  document.body.classList.remove('has-mini');
}
function stopPreview() {
  if (previewEl) previewEl.pause();
  setPreviewPlaying(null);
}
function setPreviewPlaying(key, keepBar = false) {
  previewPlayingKey = key;
  if (!key && !keepBar) hidePlayerBar();
  document.querySelectorAll('a.listen-btn[data-kind="track"]').forEach((el) => {
    const use = el.querySelector('use');
    if (!use) return;
    const isThis = key && uriCacheKey(el.dataset.listenTrack, el.dataset.listenArtist) === key;
    use.setAttribute('href', isThis ? '#i-pause' : '#i-play');
  });
}
/** Adres nie zagrał (np. wygasł wcześniej, niż zapowiadał): jedna próba ze świeżym. */
async function retryPreview(track, artist, key) {
  if (previewPlayingKey !== key) return; // w międzyczasie zatrzymane albo gra już coś innego
  art.dropPreview(track, artist);
  art.preview(track, artist);
  await art.whenIdle();
  if (previewPlayingKey !== key) return;
  const url = art.preview(track, artist);
  if (!url) { previewFailed('brak adresu z Deezera'); return; }
  previewEl.src = url;
  previewEl.play().catch((err) => {
    if (previewPlayingKey !== key) return;
    const code = previewEl.error ? `, kod ${previewEl.error.code}` : '';
    previewFailed(`${(err && err.name) || 'błąd'}${code}`);
  });
}
/** Pasek zostaje z powodem błędu — znikający bez słowa nie mówi, co się stało. */
function previewFailed(why) {
  setPreviewPlaying(null, true);
  document.getElementById('mini-note').textContent = `Nie gra: ${why}`;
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
  setPreviewPlaying(key);
  audio.play().catch(() => retryPreview(track, artist, key));
  showPlayerBar(el, track, artist);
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
  document.getElementById('mini-stop').addEventListener('click', stopPreview);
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
  // Fragmenty wygasają: odświeżamy je, zanim ktoś dotknie przycisku.
  const refresh = () => { if (document.visibilityState === 'visible') prefetchPreviews(); };
  setInterval(refresh, 60_000);
  document.addEventListener('visibilitychange', refresh);
}
