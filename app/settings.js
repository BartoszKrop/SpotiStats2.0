/*
 * SpotiStats — Okna i menu: „Ułóż sekcje”, menu „⋯”, własny zakres dat, otwieranie okien na wierzchu.
 * Najważniejsze: openDialog, closeDialog, openOrder, openRange, closeMenu.
 */
'use strict';

// ─── KOLEJNOŚĆ SEKCJI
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
  renderOrderList();
  openDialog('order-dialog');
}
function wireOrder() {
  applyOrder(getOrder());
  const dlg = document.getElementById('order-dialog');
  const list = document.getElementById('od-list');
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

// ─── MENU „⋯”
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
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.classList.contains('hidden')) { closeMenu(); btn.focus(); e.stopImmediatePropagation(); } });
}

// ─── WŁASNY ZAKRES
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
  openDialog('range-dialog');
  document.getElementById('rd-from').focus({ preventScroll: true });
}
function applyRange() {
  const from = document.getElementById('rd-from').value, to = document.getElementById('rd-to').value;
  const err = validateCustom(from, to);
  document.getElementById('rd-status').textContent = err || '';
  if (err) return;
  state.customFrom = from; state.customTo = to; state.range = 'custom';
  savePrefs();
  closeDialog('range-dialog');
  syncRangeChips();
  switchRender();
}
function wireRange() {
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
}

// ─── OKNA NA WIERZCHU
const DIALOGS = ['player-panel', 'cloud-panel', 'data-panel', 'share-panel', 'capsule-panel', 'shared-panel', 'recaps-panel', 'range-dialog', 'order-dialog', 'profile-dialog'];
const dialogOpen = (id) => document.getElementById(id).classList.contains('is-open');
/** Każde okno to wpis na stosie widoków (nav.js), więc „wstecz” zamyka okno, a nie apkę. */
function openDialog(id) {
  const dlg = document.getElementById(id);
  if (dlg._view) return;
  clearTimeout(dlg._closeTimer);
  const back = document.activeElement;
  dlg._view = navPush({ kind: 'dialog', key: id, close: () => hideDialog(id, back) });
  dlg.classList.remove('hidden');
  void dlg.offsetWidth;
  dlg.classList.add('is-open');
  const body = dlg.querySelector('.sheet__body');
  if (body) body.scrollTop = 0;
  document.body.classList.add('dialog-open');
  const first = dlg.querySelector('.sheet__bar button');
  if (first) first.focus({ preventScroll: true });
}
function hideDialog(id, back) {
  const dlg = document.getElementById(id);
  dlg._view = null;
  dlg.classList.remove('is-open');
  if (!DIALOGS.some(dialogOpen)) document.body.classList.remove('dialog-open');
  dlg._closeTimer = setTimeout(() => dlg.classList.add('hidden'), reduceMotion() ? 0 : 200);
  if (back && back.isConnected) back.focus({ preventScroll: true });
}
function closeDialog(id) {
  const view = document.getElementById(id)._view;
  if (view) navRemove(view);
}
function wireDialogs() {
  for (const id of DIALOGS) document.getElementById(id).addEventListener('click', (e) => { if (e.target.closest('[data-dlg-close], [data-od-close], [data-rd-close]')) closeDialog(id); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); navBack(); } });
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
