/*
 * SpotiStats — sekcje o dniach: „W ten dzień” i „Kalendarz słuchania”.
 * Liczby przygotowuje days.js; tu jest tylko rysowanie i obsługa stuknięć.
 */
(function (root) {
  'use strict';

  const D = root.SpotiDays, A = root.SpotiAnalytics;
  const MONTHS = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
  const plDays = (n) => `${n} ${n === 1 ? 'dzień' : 'dni'}`;
  const minutes = (ms) => Math.round(ms / 60_000);
  const dayLabel = (ms) => new Date(ms).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' });
  const agoLabel = (n) => (n === 1 ? 'rok temu' : `${n} ${n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'lata' : 'lat'} temu`);

  function create({ rows, nf, esc, coverAvatar, trackList, stat, fmtDate, pick }) {
    // ─────────────────────────────────────────── W TEN DZIEŃ
    const daySec = document.getElementById('sec-day'), dayBody = document.getElementById('day-body');
    let shift = 0; // o ile dni przesunięto od dzisiaj
    let all = false; // na telefonie najpierw 3 lata, jak inne listy
    const opened = new Set(); // rozwinięte lata; strona przerysowuje się po wczytaniu zdjęć
    const refDay = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + shift).getTime(); };

    function renderOnThisDay() {
      const ref = refDay();
      const list = D.onThisDay(rows(), ref);
      const val = daySec.querySelector('.stepper__val');
      val.textContent = dayLabel(ref);
      val.classList.toggle('is-today', !shift);
      const first = window.matchMedia('(max-width: 900px)').matches ? 3 : 5;
      const more = list.length > first ? `<div class="more-wrap"><button type="button" class="more-btn" data-day-all>${all ? 'Pokaż mniej' : 'Pokaż więcej'}</button></div>` : '';
      dayBody.innerHTML = list.length ? list.slice(0, all ? undefined : first).map((e) => {
        const t = e.tracks[0];
        return `<details class="fold" data-year="${e.year}"${opened.has(e.year) ? ' open' : ''}><summary>
            ${coverAvatar(`${t.name} ${t.artist}`, t.artist, t.album, 'avatar--cover')}
            <span class="track-text"><span class="track-name">${esc(t.name)}</span><span class="track-sub">${esc(t.artist)}</span></span>
            <span class="fold-val"><b>${e.year}</b><small>${agoLabel(e.ago)}</small></span>
          </summary>
          <p class="day-sum">Tego dnia: <b>${nf.format(minutes(e.ms))} min</b>, ${nf.format(e.plays)} odtw.</p>${trackList(e.tracks, 'track')}</details>`;
      }).join('') + more : '<p class="no-data">Tego dnia w poprzednich latach nic nie grało.</p>';
    }
    daySec.addEventListener('click', (e) => {
      if (e.target.closest('[data-day-all]')) { all = !all; renderOnThisDay(); return; }
      const b = e.target.closest('[data-day-step]');
      if (!b) { pick(e); return; }
      const step = Number(b.dataset.dayStep);
      shift = step ? shift + step : 0;
      opened.clear();
      renderOnThisDay();
    });
    daySec.addEventListener('keydown', (e) => { if (e.target.closest('.track-row')) pick(e); });
    dayBody.addEventListener('toggle', (e) => {
      const y = Number(e.target.dataset.year);
      if (e.target.open) opened.add(y); else opened.delete(y);
    }, true);

    // ─────────────────────────────────────────── KALENDARZ SŁUCHANIA
    const calSec = document.getElementById('sec-cal'), grid = document.getElementById('cal-grid'), dayBox = document.getElementById('cal-day');
    let year = null, picked = null, cal = null, calRows = null; // picked = numer wybranego dnia
    const yearsOf = () => A.yearsIn(rows());

    function renderCalendar() {
      const all = rows(), years = yearsOf();
      if (!years.includes(year)) { year = years[0]; picked = null; }
      if (calRows !== all || cal.year !== year) { cal = D.calendarYear(all, year); calRows = all; }
      calSec.querySelector('.stepper__val').textContent = year;
      calSec.querySelector('[data-cal-step="-1"]').disabled = year === years[years.length - 1];
      calSec.querySelector('[data-cal-step="1"]').disabled = year === years[0];
      const now = year === new Date().getFullYear() ? D.currentStreak(D.dailyTotals(all), Date.now()) : 0;
      document.getElementById('cal-stats').innerHTML = [
        stat('Dni z muzyką', nf.format(cal.active), `z ${nf.format(cal.known)}`),
        stat('Najdłuższa seria', plDays(cal.streak.days), cal.streak.days ? `od ${fmtDate(D.dayStart(cal.streak.from))}` : ''),
        stat('Rekordowy dzień', cal.best ? `${nf.format(minutes(cal.best.ms))} min` : '—', cal.best ? dayLabel(D.dayStart(cal.best.i)) : ''),
        year === new Date().getFullYear() ? stat('Trwająca seria', plDays(now), now ? 'z rzędu' : 'zacznij dziś') : stat('Średnio', `${nf.format(minutes(cal.cells.flat().reduce((a, c) => a + c.ms, 0) / Math.max(1, cal.active)))} min`, 'w dniu z muzyką')
      ].join('');
      grid.innerHTML = cal.cells.map((days, m) => `<span class="cal-m">${MONTHS[m]}</span>${days.map((c, d) => `<i class="${c.level === null ? 'is-void' : `l${c.level}`}" data-i="${c.i}"${d ? '' : ' style="grid-column:2"'}></i>`).join('')}`).join('');
      if (picked === null && cal.best) picked = cal.best.i;
      drawDay();
    }
    function drawDay() {
      grid.querySelectorAll('.is-sel').forEach((x) => x.classList.remove('is-sel'));
      const el = grid.querySelector(`[data-i="${picked}"]`);
      if (!el) { dayBox.innerHTML = ''; return; }
      el.classList.add('is-sel');
      const from = D.dayStart(picked), slice = A.sliceRange(rows(), from, D.dayStart(picked + 1));
      const s = A.summary(slice, from, from + 1);
      const name = new Date(from).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
      dayBox.innerHTML = `<h3 class="cal-name">${name}</h3><p class="day-sum">${s.plays ? `<b>${nf.format(minutes(s.ms))} min</b>, ${nf.format(s.plays)} odtw.` : 'Cisza, żadnych odtworzeń.'}</p>${s.plays ? trackList(A.top(slice, 'track', { limit: 3 }), 'track') : ''}`;
    }
    /** Dzień pod palcem. Kratki są małe, więc bierzemy najbliższą, a nie tylko trafioną. */
    function dayAt(x, y) {
      let best = null, dist = 24 ** 2;
      for (const c of grid.querySelectorAll('i:not(.is-void)')) {
        const r = c.getBoundingClientRect(), dx = x - (r.left + r.right) / 2, dy = y - (r.top + r.bottom) / 2, q = dx * dx + dy * dy;
        if (q < dist) { dist = q; best = Number(c.dataset.i); }
      }
      return best;
    }
    const select = (i) => { if (i !== null && i !== picked) { picked = i; drawDay(); } };
    let dragging = false;
    grid.addEventListener('pointerdown', (e) => { dragging = true; select(dayAt(e.clientX, e.clientY)); });
    grid.addEventListener('pointermove', (e) => { if (dragging) select(dayAt(e.clientX, e.clientY)); });
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { dragging = false; });
    grid.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step || picked === null) return;
      e.preventDefault();
      if (grid.querySelector(`[data-i="${picked + step}"]:not(.is-void)`)) select(picked + step);
    });
    calSec.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cal-step]');
      if (b) { year += Number(b.dataset.calStep); picked = null; renderCalendar(); return; }
      if (e.target.closest('#cal-day')) pick(e);
    });
    dayBox.addEventListener('keydown', (e) => { if (e.target.closest('.track-row')) pick(e); });

    return { renderOnThisDay, renderCalendar };
  }

  root.SpotiDaysUi = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
