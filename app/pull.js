/*
 * SpotiStats — „Pociągnij, żeby odświeżyć” na Przeglądzie.
 * Najważniejsze: wirePull.
 */
'use strict';

const PULL_PX = 90;
let pullTimer = null;
function pullMessage(text) {
  const el = document.getElementById('pull');
  el.textContent = text;
  el.classList.add('is-shown');
  el.style.transform = '';
  clearTimeout(pullTimer);
  pullTimer = setTimeout(() => el.classList.remove('is-shown'), 3000);
}
async function pullRefresh() {
  const last = state.rows.length ? state.rows[state.rows.length - 1].t : 0;
  pullMessage('Sprawdzam…');
  await refreshData();
  const added = state.rows.filter((r) => r.t > last && r.ms >= A.MIN_STREAM_MS).length;
  if (added) {
    state.addedSince = last;
    render();
    pullMessage(`${plural(added, 'Doszedł', 'Doszły', 'Doszło')} ${added} ${plural(added, 'odsłuch', 'odsłuchy', 'odsłuchów')}`);
    setTimeout(() => { state.addedSince = 0; }, 1000);
    return;
  }
  const acc = state.accounts ? accountOf(state.slot) : null;
  const min = acc && acc.lastSync ? Math.max(0, Math.round((Date.now() - Date.parse(acc.lastSync)) / 60_000)) : null;
  pullMessage(min === null ? 'Nic nowego' : `Nic nowego, ostatnio ${min < 60 ? `${min} min` : `${Math.round(min / 60)} godz.`} temu`);
}
function wirePull() {
  const el = document.getElementById('pull');
  let from = null, by = 0;
  const reset = () => { from = null; by = 0; el.classList.remove('is-pulling'); };
  document.addEventListener('touchstart', (e) => {
    reset();
    if (state.tab === 'home' && state.rows.length && window.scrollY <= 0 && !navDepth() && e.touches.length === 1) from = e.touches[0].clientY;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (from === null) return;
    by = e.touches[0].clientY - from;
    if (by <= 0 || window.scrollY > 0) { el.classList.remove('is-pulling', 'is-shown'); return; }
    el.textContent = by >= PULL_PX ? 'Puść, żeby odświeżyć' : 'Pociągnij, żeby odświeżyć';
    el.classList.add('is-pulling');
    el.style.transform = `translate(-50%, ${Math.min(by, PULL_PX) / 2}px)`;
  }, { passive: true });
  document.addEventListener('touchend', () => {
    const go = from !== null && by >= PULL_PX && window.scrollY <= 0;
    reset();
    el.style.transform = '';
    if (go) pullRefresh();
  });
  document.addEventListener('touchcancel', () => { reset(); el.style.transform = ''; });
}
