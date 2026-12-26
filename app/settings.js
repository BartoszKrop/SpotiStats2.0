/*
 * SpotiStats — Okna na wierzchu (otwieranie, zamykanie, wpis na stosie widoków).
 * Najważniejsze: openDialog, closeDialog.
 */
'use strict';

// ─── OKNA NA WIERZCHU
const DIALOGS = ['menu-dialog', 'player-panel', 'cloud-panel', 'data-panel', 'share-panel', 'capsule-panel', 'shared-panel', 'recaps-panel', 'how-panel', 'confirm-dialog', 'range-dialog', 'order-dialog', 'profile-dialog'];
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
  const first = dlg.querySelector('.sheet__bar button:not(:disabled)');
  if (first) first.focus({ preventScroll: true });
}
function hideDialog(id, back) {
  const dlg = document.getElementById(id);
  dlg._view = null;
  if (id === 'confirm-dialog') answerConfirm(false); // zamknięte bez „Usuń”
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
  // Ikona „i” w sekcji: okno „Jak to działa” od razu na właściwym temacie.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-how]');
    if (!b) return;
    openDialog('how-panel');
    const body = document.querySelector('#how-panel .sheet__body'), t = document.getElementById(`how-${b.dataset.how}`);
    body.scrollTop = t.offsetTop - body.offsetTop;
  });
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
  if (!await askRemove({ title: 'Usunąć kopię z GitHuba?', plays: (accountOf(state.slot).export || {}).rows || state.exportRows.length, ...removalFacts('cloud'), remove: 'Usuń z GitHuba' })) return;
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
  document.getElementById('cloud-send').addEventListener('click', cloudSend);
  document.getElementById('cloud-remove').addEventListener('click', cloudRemove);
  document.getElementById('cloud-forget').addEventListener('click', () => { setToken(''); setCloudMsg('Token usunięty z tej przeglądarki.'); renderCloud(); });
  document.getElementById('cloud-token').addEventListener('keydown', (e) => { if (e.key === 'Enter') cloudSend(); });
}
