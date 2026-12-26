/*
 * SpotiStats — Konta i profil: awatar, nazwa, ekran „Kto słucha?”, okno „Edytuj profil”.
 * Najważniejsze: renderAccounts, showWho, login, logout, openProfile.
 */
'use strict';

// ─── KONTA
function accountOf(slot) {
  return (state.accounts || []).find((a) => a.slot === slot) || { slot, name: null };
}

// ─── PROFIL (nazwa, zdjęcie, tło)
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

function wireProfile() {
  const dlg = document.getElementById('profile-dialog');
  document.addEventListener('click', (e) => { if (e.target.closest('[data-edit-profile]')) { e.preventDefault(); openProfile(); } });
  document.getElementById('pd-name-btn').addEventListener('click', (e) => {
    e.currentTarget.classList.add('hidden');
    document.getElementById('pd-name-field').classList.remove('hidden');
    document.getElementById('pd-name').focus();
  });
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
}

// ─── KTO SŁUCHA? (wybór konta)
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
  navCloseAll();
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

// ─── EDYCJA PROFILU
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
const pdSignature = () => JSON.stringify([document.getElementById('pd-name').value.trim(), pd.draft.avatar, pd.draft.cover]);
/** „Zapisz” działa dopiero, gdy coś się zmieniło. */
function pdDirty() { document.getElementById('pd-save').disabled = pdSignature() === pd.before; }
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
  document.getElementById('pd-name-text').textContent = name;
  if (pd.before) pdDirty();
}
function openProfile() {
  if (isDemo() || !state.slot) return;
  closeMenu();
  const p = profileOf(state.slot);
  pd.draft = { avatar: p.avatar || '', cover: p.cover || '' };
  document.getElementById('pd-name').value = accountName(state.slot) || '';
  document.getElementById('pd-status').textContent = '';
  document.getElementById('pd-name-field').classList.add('hidden');
  document.getElementById('pd-name-btn').classList.remove('hidden');
  pd.before = '';
  pdPreview();
  pd.before = pdSignature();
  pdDirty();
  openDialog('profile-dialog');
}
const closeProfile = () => closeDialog('profile-dialog');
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
  } finally { pd.before = pdSignature(); pdDirty(); }
}
