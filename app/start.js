/*
 * SpotiStats — Start: hasło, init() i service worker. Musi być ostatni w index.html.
 * Najważniejsze: init, passGate, wireServiceWorker.
 */
'use strict';

// ─── HASŁO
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

// ─── START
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
    rows: () => state.rows, sortBy: () => state.sortBy, nf, esc, artistAvatar, coverAvatar, artistUrl, coverUrl, reduceMotion, trackList, listenLink, stat, fmtDate, navPush, navRemove,
    /** Klik albo Enter w wierszu: karta utworu, albumu lub wykonawcy. */
    pick(e) {
      if (pickItem(e) || (e.type === 'keydown' && (e.target.closest('a, button') || !isActivate(e)))) return;
      const el = e.target.closest('[data-artist]');
      if (el) selectArtist(el.dataset.artist, true);
    }
  };
  recap = window.SpotiRecap.create({ ...kit, onSeen: markRecapSeen });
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
  await markCachedImages();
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
