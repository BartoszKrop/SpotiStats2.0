/*
 * SpotiStats — „Ułóż sekcje”: kolejność i ukrywanie sekcji otwartej zakładki, przeciąganie palcem.
 * Najważniejsze: openOrder, getOrder, getHidden, ORDER_NAMES.
 */
'use strict';

// ─── KOLEJNOŚĆ SEKCJI
const ORDER_KEY = 'ss_section_order';
const ORDER_DEFAULT = Object.values(TABS).flatMap((t) => t.secs);
const ORDER_NAMES = { 'sec-top': 'Kogo słuchasz najwięcej?', 'sec-records': 'Kto najdłużej był numerem 1?', 'sec-when': 'Kiedy słuchasz', 'sec-sessions': 'Sesje słuchania', 'sec-genres': 'Gatunki', 'sec-decades': 'Z jakich lat jest muzyka', 'sec-cal': 'Dzień po dniu', 'sec-discover': 'Nowe w tym okresie', 'sec-kept': 'Kto z nowych został z Tobą?', 'sec-gaps': 'Czego nie znasz z ulubionych płyt?', 'sec-albums': 'Słuchasz płyt w całości?', 'sec-trips': 'Co grało na wyjazdach?', 'sec-obsess': 'Co grało w kółko?', 'sec-habits': 'Co przewijasz?', 'sec-friend': 'Ty i znajomy', 'sec-race': 'Wyścig', 'sec-time': 'Jak zmieniała się topka?', 'sec-recent': 'Ostatnio słuchane' };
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
let orderTab = 'home';
function renderOrderList() {
  const off = getHidden();
  document.getElementById('od-list').innerHTML = `<h3 class="od-tab">${TABS[orderTab].name}</h3><ul class="od-list">${orderIn(orderTab).map((id) => `<li class="od-item${off.has(id) ? ' is-off' : ''}" data-id="${id}">
      <button type="button" class="od-grip" aria-label="Przenieś: ${ORDER_NAMES[id]} (strzałki góra i dół)"><span aria-hidden="true">⋮⋮</span></button><span>${ORDER_NAMES[id]}</span>
      <button type="button" data-hide aria-pressed="${off.has(id)}" aria-label="${off.has(id) ? 'Pokaż' : 'Ukryj'}: ${ORDER_NAMES[id]}" title="${off.has(id) ? 'Pokaż' : 'Ukryj'}"><svg class="ico" aria-hidden="true"><use href="#${off.has(id) ? 'i-eye-off' : 'i-eye'}"/></svg></button></li>`).join('')}</ul>`;
}
function openOrder() {
  orderTab = state.tab;
  renderOrderList();
  openDialog('order-dialog');
}
let savedTimer = null;
function markSaved(el) {
  el.textContent = 'Zapisane';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { el.textContent = ''; }, 2000);
}
/** Zapisuje nową kolejność sekcji jednej zakładki; pozostałe zostają na swoich miejscach. */
function saveTabOrder(ids) {
  const rest = ids.slice();
  saveOrder(getOrder().map((id) => (TABS[orderTab].secs.includes(id) ? rest.shift() : id)));
  markSaved(document.getElementById('od-saved'));
}
function wireDrag(list) {
  let drag = null;
  list.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.od-grip');
    if (!grip || e.button > 0) return;
    const li = grip.closest('.od-item');
    const items = [...li.parentNode.children];
    const step = items.length > 1 ? items[1].offsetTop - items[0].offsetTop : li.offsetHeight;
    drag = { li, items, step, y: e.clientY, from: items.indexOf(li), to: items.indexOf(li) };
    li.classList.add('is-drag');
    li.parentNode.classList.add('is-sorting');
    try { grip.setPointerCapture(e.pointerId); } catch { /* stara przeglądarka */ }
  });
  list.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { li, items, step, from } = drag;
    const dy = Math.max(-from * step, Math.min((items.length - 1 - from) * step, e.clientY - drag.y));
    drag.to = from + Math.round(dy / step);
    li.style.transform = `translateY(${dy}px)`;
    items.forEach((other, i) => {
      if (other === li) return;
      const shift = i > from && i <= drag.to ? -step : i < from && i >= drag.to ? step : 0;
      other.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  });
  const drop = () => {
    if (!drag) return;
    const { items, from, to } = drag;
    drag = null;
    const ids = items.map((x) => x.dataset.id);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    if (from !== to) saveTabOrder(ids);
    renderOrderList();
  };
  list.addEventListener('pointerup', drop);
  list.addEventListener('pointercancel', drop);
}
function wireOrder() {
  applyOrder(getOrder());
  const list = document.getElementById('od-list');
  document.addEventListener('click', (e) => { if (e.target.closest('[data-edit-order]')) { closeMenu(); openOrder(); } });
  document.getElementById('od-reset').addEventListener('click', () => { saveOrder(ORDER_DEFAULT.slice()); saveHidden(new Set()); renderOrderList(); markSaved(document.getElementById('od-saved')); });
  list.addEventListener('click', (e) => {
    const hide = e.target.closest('button[data-hide]');
    if (!hide) return;
    const hid = hide.closest('.od-item').dataset.id, off = getHidden();
    if (!off.delete(hid)) off.add(hid);
    saveHidden(off); renderOrderList(); markSaved(document.getElementById('od-saved'));
    list.querySelector(`[data-id="${hid}"] button[data-hide]`).focus({ preventScroll: true });
  });
  list.addEventListener('keydown', (e) => {
    const grip = e.target.closest('.od-grip');
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!grip || !dir) return;
    e.preventDefault();
    const id = grip.closest('.od-item').dataset.id;
    const ids = orderIn(orderTab);
    const i = ids.indexOf(id), j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    saveTabOrder(ids); renderOrderList();
    list.querySelector(`[data-id="${id}"] .od-grip`).focus({ preventScroll: true });
  });
  wireDrag(list);
}

