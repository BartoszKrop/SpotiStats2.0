/*
 * SpotiStats — sekcje o dniach: „W ten dzień”.
 * Liczby przygotowuje days.js; tu jest tylko rysowanie i obsługa stuknięć.
 */
(function (root) {
  'use strict';

  const D = root.SpotiDays;
  const minutes = (ms) => Math.round(ms / 60_000);
  const dayLabel = (ms) => new Date(ms).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' });
  const agoLabel = (n) => (n === 1 ? 'rok temu' : `${n} ${n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'lata' : 'lat'} temu`);

  function create({ rows, nf, esc, coverAvatar, trackList, pick }) {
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

    return { renderOnThisDay };
  }

  root.SpotiDaysUi = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
