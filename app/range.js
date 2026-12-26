/*
 * SpotiStats — Własny zakres dat: kalendarz (początek i koniec), dymki lat i pola dat.
 * Najważniejsze: openRange, syncRangeChips.
 */
'use strict';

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
/** Zaznaczenie w kalendarzu: pierwszy dzień czeka na drugi. */
let rdPick = null;
const rdVal = (id) => document.getElementById(id).value;
function renderRangeCal() {
  const rows = state.rows;
  const days = new Set();
  for (const r of rows) days.add(A.bucketStart(r.t, 'day'));
  const first = new Date(rows.length ? rows[0].t : Date.now()), now = new Date();
  const out = [];
  for (let d = new Date(first.getFullYear(), first.getMonth(), 1); d <= now; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const y = d.getFullYear(), m = d.getMonth();
    const cells = Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => {
      const t = new Date(y, m, i + 1).getTime();
      return `<button type="button" class="day${days.has(t) ? '' : ' is-empty'}" data-day="${isoDay(t)}"${i ? '' : ` style="grid-column-start:${((d.getDay() + 6) % 7) + 1}"`}${t > now.getTime() ? ' disabled' : ''} aria-label="${fmtDate(t)}">${i + 1}</button>`;
    }).join('');
    out.push(`<section class="cal-month" data-month="${isoDay(d.getTime()).slice(0, 7)}"><h3>${MONTH_NAMES[m]} ${y}</h3><div>${cells}</div></section>`);
  }
  document.getElementById('rd-cal').innerHTML = out.join('');
}
/** Zaznaczenie, liczba dni na przycisku i dymki lat według pól Od/Do. */
function syncRange() {
  const f = rdVal('rd-from'), t = rdVal('rd-to');
  for (const b of document.querySelectorAll('#rd-cal .day')) {
    const d = b.dataset.day;
    b.classList.toggle('is-in', Boolean(f && t && d >= f && d <= t));
    b.classList.toggle('is-end', d === f || d === t);
  }
  const err = f && t ? validateCustom(f, t) || '' : '';
  document.getElementById('rd-status').textContent = err;
  const btn = document.getElementById('rd-apply');
  const n = f && t && !err ? Math.round((Date.parse(t) - Date.parse(f)) / 86_400_000) + 1 : 0;
  btn.textContent = n ? `Pokaż ${n} ${plural(n, 'dzień', 'dni', 'dni')}` : 'Pokaż';
  btn.disabled = !n || (state.range === 'custom' && f === state.customFrom && t === state.customTo);
  markYearChips();
}
function scrollToMonth(iso) {
  const cal = document.getElementById('rd-cal'), m = cal.querySelector(`[data-month="${iso.slice(0, 7)}"]`);
  if (m) cal.scrollTop = m.offsetTop - cal.offsetTop;
}
function openRange() {
  const today = isoDay(Date.now());
  const cur = state.range === 'custom' && customBounds() ? null : currentBounds();
  rdPick = null;
  document.getElementById('rd-from').max = today;
  document.getElementById('rd-to').max = today;
  document.getElementById('rd-from').value = state.customFrom || (cur ? isoDay(cur.from) : '');
  document.getElementById('rd-to').value = state.customTo || (cur ? isoDay(cur.to - 1) : today);
  renderYearChips();
  renderRangeCal();
  syncRange();
  openDialog('range-dialog');
  scrollToMonth(rdVal('rd-to') || today);
}
function applyRange() {
  const from = rdVal('rd-from'), to = rdVal('rd-to');
  const err = validateCustom(from, to);
  document.getElementById('rd-status').textContent = err || '';
  if (err) return;
  state.customFrom = from; state.customTo = to; state.range = 'custom';
  savePrefs();
  closeDialog('range-dialog');
  syncRangeChips();
  switchRender();
}
function setRange(from, to) {
  document.getElementById('rd-from').value = from;
  document.getElementById('rd-to').value = to;
  syncRange();
}
function wireRange() {
  document.getElementById('rd-form').addEventListener('submit', (e) => { e.preventDefault(); applyRange(); });
  ['rd-from', 'rd-to'].forEach((id) => document.getElementById(id).addEventListener('input', () => { rdPick = null; syncRange(); }));
  document.getElementById('rd-cal').addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]');
    if (!b) return;
    const d = b.dataset.day;
    if (!rdPick) { rdPick = d; setRange(d, d); return; }
    setRange(rdPick < d ? rdPick : d, rdPick < d ? d : rdPick);
    rdPick = null;
  });
  document.getElementById('rd-years').addEventListener('click', (e) => {
    const b = e.target.closest('[data-year]');
    if (!b) return;
    const y = Number(b.dataset.year);
    const now = new Date();
    rdPick = null;
    setRange(`${y}-01-01`, y === now.getFullYear() ? isoDay(now.getTime()) : `${y}-12-31`);
    scrollToMonth(`${y}-01`);
  });
}

