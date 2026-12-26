/*
 * SpotiStats — Podsumowania: zaproszenie na Przeglądzie (grudzień i styczeń) i ekran „Twoje podsumowania”.
 * Najważniejsze: renderRecapInvite, openRecaps.
 */
'use strict';

// ─── ZAPROSZENIE W PORĘ
const RECAP_SEEN_KEY = 'ss_recap_seen'; // lata obejrzane do końca
function recapSeen() {
  try { const v = JSON.parse(localStorage.getItem(RECAP_SEEN_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
/** Klucz obejrzanego roku jest osobny dla każdej osoby. */
const seenKey = (year) => `${state.slot}:${year}`;
function markRecapSeen(year) {
  if (!recapSeen().includes(seenKey(year))) {
    try { localStorage.setItem(RECAP_SEEN_KEY, JSON.stringify([...recapSeen(), seenKey(year)])); } catch { /* ignoruj */ }
  }
  renderRecapInvite();
}
/** Od 1 grudnia do 31 stycznia: rok, który właśnie się kończy. */
function renderRecapInvite() {
  const el = document.getElementById('recap-invite');
  const d = new Date();
  const year = d.getMonth() === 11 ? d.getFullYear() : d.getMonth() === 0 ? d.getFullYear() - 1 : null;
  const show = state.tab === 'home' && year !== null && state.rows.length > 0 && !recapSeen().includes(seenKey(year)) && window.SpotiDays.recapYears(state.rows).includes(year);
  el.classList.toggle('hidden', !show);
  if (show) el.innerHTML = `<p class="recap-invite__text"><b>Twój rok ${year}</b><small>Minuty, ulubieni i obrazek do wysłania</small></p><button type="button" class="btn btn--primary" data-recap-year="${year}">Zobacz</button>`;
}

// ─── TWOJE PODSUMOWANIA
function openRecaps() {
  const D = window.SpotiDays;
  const years = D.recapYears(state.rows);
  const months = D.recapMonths(state.rows);
  const all = [...new Set([...years, ...months.map((m) => m.year)])].sort((a, b) => b - a);
  const head = (y) => `<div class="months-head"><h3 class="sub-title">${y}</h3>${years.includes(y) ? `<button type="button" class="btn btn--outline btn--sm" data-recap-year="${y}">Cały rok</button>` : ''}</div>`;
  const cell = (m) => `<button type="button" class="month" style="--h:${hueOf(m.artist)}" data-recap-month="${m.year}-${m.month}" aria-label="Podsumowanie: ${MONTH_NAMES[m.month]} ${m.year}"><b>${MONTHS_SHORT[m.month]}</b><small>${nf.format(minutes(m.ms))} min</small></button>`;
  const onlyYears = all.filter((y) => !months.some((m) => m.year === y)).map((y) => `<section class="months">${head(y)}</section>`).join('');
  document.getElementById('recaps-body').innerHTML = all.length
    ? monthGrid(months, cell, head) + onlyYears
    : '<p class="no-data">Podsumowanie pojawi się po godzinie muzyki w miesiącu.</p>';
  openDialog('recaps-panel');
}
function wireSummaries() {
  document.addEventListener('click', (e) => {
    const y = e.target.closest('[data-recap-year]');
    if (y) { recap.open(Number(y.dataset.recapYear)); return; }
    const m = e.target.closest('[data-recap-month]');
    if (m) { const [year, month] = m.dataset.recapMonth.split('-').map(Number); recap.open(year, month); return; }
    if (e.target.closest('[data-open-recaps]')) { if (recap) recap.close(); openRecaps(); }
  });
}
