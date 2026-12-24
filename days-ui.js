/*
 * SpotiStats — sekcja „Dzień po dniu”: kalendarz roku, odsłuchy wybranego dnia i ten sam dzień w innych latach.
 * Liczby przygotowuje days.js; tu jest tylko rysowanie i obsługa stuknięć.
 */
(function (root) {
  'use strict';

  const D = root.SpotiDays, A = root.SpotiAnalytics;
  const MONTHS = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
  const plDays = (n) => `${n} ${n === 1 ? 'dzień' : 'dni'}`;
  const minutes = (ms) => Math.round(ms / 60_000);
  const dayLabel = (ms) => new Date(ms).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' });
  const years = (n) => `${n} ${n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'lata' : 'lat'}`;
  const agoLabel = (n) => (n === 1 ? 'rok wcześniej' : n === -1 ? 'rok później' : n > 0 ? `${years(n)} wcześniej` : `${years(-n)} później`);

  function create({ rows, nf, esc, coverAvatar, listenLink, stat, fmtDate, pick }) {
    // ─────────────────────────────────────────── KALENDARZ SŁUCHANIA
    const calSec = document.getElementById('sec-cal'), grid = document.getElementById('cal-grid'), dayBox = document.getElementById('cal-day');
    const yearBox = document.getElementById('cal-years'), dateIn = document.getElementById('cal-pick');
    const isPhone = () => window.matchMedia('(max-width: 900px)').matches;
    let year = null, picked = null, cal = null, calRows = null; // picked = numer wybranego dnia
    let calLast = null;
    let count = 0, allYears = false; // rozwinięcie list; 0 = tyle, ile na start
    const lastDay = () => D.dayIndex(rows()[rows().length - 1].t), firstDay = () => D.dayIndex(rows()[0].t);
    const yearOf = (i) => new Date(D.dayStart(i)).getFullYear();
    const isoOf = (i) => new Date(i * 86_400_000).toISOString().slice(0, 10);

    function renderCalendar() {
      const all = rows(), years = A.yearsIn(all);
      // Nowe dane: zostajemy przy wybranym dniu, a kto patrzył na ostatni, ten widzi nowy ostatni.
      if (picked === null || picked > lastDay() || picked < firstDay() || (calRows !== all && picked === calLast)) picked = lastDay();
      calLast = lastDay();
      year = yearOf(picked);
      if (calRows !== all || cal.year !== year) { cal = D.calendarYear(all, year); calRows = all; }
      calSec.querySelector('.stepper__val--year').textContent = year;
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
      drawDay();
    }
    function drawDay() {
      grid.querySelectorAll('.is-sel').forEach((x) => x.classList.remove('is-sel'));
      const el = grid.querySelector(`[data-i="${picked}"]`);
      if (el) el.classList.add('is-sel');
      const from = D.dayStart(picked), slice = A.sliceRange(rows(), from, D.dayStart(picked + 1));
      document.getElementById('cal-date').textContent = new Date(from).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
      dateIn.value = isoOf(picked);
      dateIn.min = isoOf(firstDay());
      dateIn.max = isoOf(lastDay());
      calSec.querySelector('[data-day-step="-1"]').disabled = picked <= firstDay();
      calSec.querySelector('[data-day-step="1"]').disabled = picked >= lastDay();
      calSec.querySelector('[data-day-last]').classList.toggle('hidden', picked === lastDay());
      const s = A.summary(slice, from, from + 1);
      const plays = slice.filter((r) => r.ms >= A.MIN_STREAM_MS), base = isPhone() ? 5 : 8;
      const shown = plays.slice(0, Math.max(count, base));
      const best = s.plays > 1 ? A.top(slice, 'artist', { limit: 1 })[0] : null;
      dayBox.innerHTML = `<h3 class="sub-title">Odsłuchy</h3><p class="day-sum">${s.plays ? `<b>${nf.format(minutes(s.ms))} min</b>, ${nf.format(s.plays)} odtw.${best ? ` Najwięcej: ${esc(best.name)}.` : ''}` : 'Cisza, żadnych odtworzeń.'}</p>
        ${shown.length ? `<ol class="tracklist">${shown.map((r) => `<li class="track-row track-row--time" data-artist="${esc(r.artist)}" data-item="track" data-key="${encodeURIComponent(A.keyOf('track', r))}" tabindex="0" role="button" title="Szczegóły: ${esc(r.track)}">
          <span class="track-time">${new Date(r.t).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}</span>
          ${coverAvatar(`${r.track} ${r.artist}`, r.artist, r.album, 'avatar--cover')}
          <span class="track-text"><span class="track-name">${esc(r.track)}</span><span class="track-sub">${esc(r.artist)}</span></span>
          ${listenLink('track', { name: r.track, artist: r.artist, album: r.album, uri: r.uri })}</li>`).join('')}</ol>` : ''}
        ${plays.length > base ? `<div class="more-wrap">${plays.length > shown.length ? `<button type="button" class="more-btn" data-day-more>Pokaż więcej (${shown.length} z ${nf.format(plays.length)})</button>` : ''}${shown.length > base ? '<button type="button" class="more-btn" data-day-less>Pokaż mniej</button>' : ''}</div>` : ''}`;
      const other = D.onThisDay(rows(), from, { limit: 1, later: true }), first = isPhone() ? 3 : 6;
      yearBox.innerHTML = other.length ? `<h3 class="sub-title">${dayLabel(from)} w innych latach</h3>
        <ol class="tracklist">${other.slice(0, allYears ? undefined : first).map((e) => {
        const t = e.tracks[0];
        return `<li><button type="button" class="day-year" data-day="${D.dayIndex(e.t)}">
          ${coverAvatar(`${t.name} ${t.artist}`, t.artist, t.album, 'avatar--cover')}
          <span class="track-text"><span class="track-name"><b>${e.year}</b> · ${nf.format(minutes(e.ms))} min</span><span class="track-sub">${esc(t.name)} — ${esc(t.artist)}</span></span>
          <small>${agoLabel(e.ago)}</small><svg class="ico stepper__next" aria-hidden="true"><use href="#i-back"/></svg></button></li>`;
      }).join('')}</ol>${other.length > first ? `<div class="more-wrap"><button type="button" class="more-btn" data-years-all>${allYears ? 'Pokaż mniej' : 'Pokaż więcej'}</button></div>` : ''}` : '';
    }
    /** Przejście do dnia; kalendarz przerysowuje się tylko przy zmianie roku. */
    function goDay(i) {
      const to = Math.max(firstDay(), Math.min(lastDay(), i));
      if (to === picked) return;
      picked = to;
      count = 0;
      if (yearOf(picked) !== year) renderCalendar(); else drawDay();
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
    const select = (i) => { if (i !== null) goDay(i); };
    let dragging = false;
    grid.addEventListener('pointerdown', (e) => { dragging = true; select(dayAt(e.clientX, e.clientY)); });
    grid.addEventListener('pointermove', (e) => { if (dragging) select(dayAt(e.clientX, e.clientY)); });
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { dragging = false; });
    grid.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step || picked === null) return;
      e.preventDefault();
      goDay(picked + step);
    });
    calSec.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b && b.dataset.calStep) {
        const d = new Date(D.dayStart(picked)), y = year + Number(b.dataset.calStep);
        goDay(D.dayIndex(new Date(y, d.getMonth(), Math.min(d.getDate(), new Date(y, d.getMonth() + 1, 0).getDate())).getTime()));
      } else if (b && b.dataset.dayStep) goDay(picked + Number(b.dataset.dayStep));
      else if (b && b.dataset.day) goDay(Number(b.dataset.day));
      else if (b && 'dayLast' in b.dataset) goDay(lastDay());
      else if (b && 'dayMore' in b.dataset) { count = dayBox.querySelectorAll('.track-row').length + 25; drawDay(); }
      else if (b && 'dayLess' in b.dataset) { count = 0; drawDay(); calSec.querySelector('.cal-bar').scrollIntoView({ block: 'nearest' }); }
      else if (b && 'yearsAll' in b.dataset) { allYears = !allYears; drawDay(); }
      else if (e.target.closest('#cal-day')) pick(e);
    });
    dateIn.addEventListener('change', () => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIn.value);
      if (m) goDay(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000);
      dateIn.value = isoOf(picked);
    });
    dateIn.addEventListener('click', () => { try { dateIn.showPicker(); } catch { /* telefon sam otwiera kalendarz */ } });
    dayBox.addEventListener('keydown', (e) => { if (e.target.closest('.track-row')) pick(e); });

    return { renderCalendar };
  }

  root.SpotiDaysUi = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
