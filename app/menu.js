/*
 * SpotiStats — Okno menu „⋯” (profil, działania, ustawienia) i ekran „Stan danych” (połączenia).
 * Najważniejsze: openMenu, closeMenu, openStatus.
 */
'use strict';

// ─── MENU „⋯”
const closeMenu = () => closeDialog('menu-dialog');
function openMenu() {
  const demo = Boolean(state.meta && state.meta.demo);
  const name = demo ? 'Dane przykładowe' : accountName(state.slot) || `Konto ${state.slot}`;
  const prof = !demo && state.accounts ? accountOf(state.slot).profile : null;
  document.getElementById('menu-who').innerHTML = `${prof && prof.avatar
    ? `<span class="avatar avatar--img"><img class="is-in" src="${esc(prof.avatar)}" alt="" /></span>`
    : `<span class="avatar" style="--h:${hueOf(name)}">${esc(initials(name))}</span>`}
    <span><b>${esc(name)}</b><small>${demo ? 'przykład' : 'nazwa, zdjęcie profilowe, tło'}</small></span>`;
  document.getElementById('menu-who').disabled = demo;
  openDialog('menu-dialog');
}
function wireMenu() {
  document.getElementById('btn-menu').addEventListener('click', openMenu);
  document.getElementById('btn-random-play').addEventListener('click', () => { closeMenu(); playRandomFromHistory(); });
  document.getElementById('btn-top-playlist').addEventListener('click', () => { closeMenu(); openPlayer(); });
  document.getElementById('menu-dialog').addEventListener('keydown', (e) => {
    if (isActivate(e) && e.target.matches('label.set-row')) document.getElementById('reimport-files').click();
  });
  document.getElementById('reimport-files').addEventListener('change', closeMenu);
  document.getElementById('menu-dialog').addEventListener('click', (e) => { if (e.target.closest('[data-logout], #btn-lock')) closeMenu(); });
}

// ─── STAN DANYCH
const STATUS_NAMES = { export: 'Eksport', auto: 'Automat Spotify', player: 'Odtwarzanie Spotify', cloud: 'Kopia na GitHubie' };
const LEVEL_TEXT = { ok: 'w porządku', warn: 'do uzupełnienia', bad: 'wymaga działania' };
let cloudTokenState = 'none';
function renderStatus() {
  const L = window.SpotiLive;
  const acc = state.accounts ? accountOf(state.slot) : null;
  const real = hasExport();
  const list = I.dataStatus({
    now: Date.now(),
    lastExport: real ? state.exportRows[state.exportRows.length - 1].t : 0,
    importedAt: real ? (state.meta && state.meta.importedAt) || 0 : 0,
    account: acc,
    tokenDays: L && acc ? L.tokenAgeDays(acc) : null,
    lifetime: L ? L.TOKEN_LIFETIME_DAYS : 182,
    player: Boolean(window.SpotiPlayer && window.SpotiPlayer.isConnected()),
    cloudToken: cloudTokenState
  });
  document.getElementById('status-list').innerHTML = list.map((s) => `<li class="status status--${s.level}">
      <span class="status__dot" role="img" aria-label="${LEVEL_TEXT[s.level]}"></span>
      <span class="status__text"><b>${STATUS_NAMES[s.id]}</b><small>${esc(s.text)}</small></span>
      ${s.action ? `<button type="button" class="btn btn--outline btn--sm" data-fix="${s.id}">${s.action}</button>`
    : s.id === 'cloud' ? '<button type="button" class="link-btn" data-fix="cloud">Zarządzaj</button>' : ''}</li>`).join('');
}
async function checkCloudToken() {
  const token = getToken();
  cloudTokenState = token ? 'unknown' : 'none';
  renderStatus();
  if (!token || !window.SpotiCloud) return;
  cloudTokenState = await window.SpotiCloud.check({ token, repo: cloudRepo() });
  renderStatus();
  renderCloud();
}
function openStatus() {
  openDialog('data-panel');
  checkCloudToken();
}
function fixStatus(id) {
  if (id === 'export') { document.getElementById('reimport-files').click(); return; }
  if (id === 'auto') { location.href = `./spotify.html${state.slot > 1 ? `?konto=${state.slot}` : ''}`; return; }
  closeDialog('data-panel');
  if (id === 'player') openPlayer(); else openCloud();
}
function wireStatus() {
  document.getElementById('btn-data').addEventListener('click', () => { closeMenu(); openStatus(); });
  document.getElementById('status-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fix]');
    if (b) fixStatus(b.dataset.fix);
  });
}
