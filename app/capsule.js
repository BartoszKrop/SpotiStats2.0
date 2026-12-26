/*
 * SpotiStats — Playlisty z historii: „Kapsuła czasu” (miesiące) i „Wspólna playlista” ze znajomym.
 * Najważniejsze: openCapsule, openShared, wireCapsule.
 */
'use strict';

// ─── KAPSUŁA CZASU
const MONTH_NAMES = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
let capsule = null; // wybrany miesiąc: { year, month }
let capsuleTracks = [];
/** Siatka lat i miesięcy; cell(wpis) zwraca atrybuty i treść kafelka. Wspólna z „Twoimi podsumowaniami”. */
function monthGrid(months, cell, yearHead = (y) => `<h3 class="sub-title">${y}</h3>`) {
  const years = [...new Set(months.map((m) => m.year))];
  return years.map((y) => `<section class="months">${yearHead(y)}<div class="months-grid">${Array.from({ length: 12 }, (_, i) => {
    const m = months.find((x) => x.year === y && x.month === i);
    return m ? cell(m) : `<span class="month is-empty"><b>${MONTHS_SHORT[i]}</b></span>`;
  }).join('')}</div></section>`).join('');
}
function renderCapsule() {
  const body = document.getElementById('capsule-body');
  const D = window.SpotiDays;
  if (!capsule) {
    const months = D.monthList(state.rows).filter((m) => m.plays);
    body.innerHTML = `<p class="panel-text">Kolor miesiąca to Twój ulubiony wykonawca z tamtego czasu. Dotknij, żeby wrócić.</p>${monthGrid(months, (m) => `<button type="button" class="month" style="--h:${hueOf(m.artist)}" data-month="${m.year}-${m.month}" aria-label="${MONTH_NAMES[m.month]} ${m.year}, najwięcej: ${esc(m.artist)}"><b>${MONTHS_SHORT[m.month]}</b><small>${esc(m.artist)}</small></button>`)}`;
    return;
  }
  capsuleTracks = D.monthTracks(state.rows, capsule.year, capsule.month);
  body.innerHTML = `<button type="button" class="link-btn" data-capsule-back>← Wszystkie miesiące</button>
    <h3 class="artist-name">${MONTH_NAMES[capsule.month]} ${capsule.year}</h3>
    <div class="play-box">${playListHtml()}</div>
    ${trackList(capsuleTracks, 'track')}`;
}
function openCapsule() {
  capsule = null;
  renderCapsule();
  openDialog('capsule-panel');
}

// ─── WSPÓLNA PLAYLISTA
let sharedTracks = [];
function openShared(mine, other, meName, frName) {
  sharedTracks = I.sharedPlaylist(mine, other);
  const who = { both: 'oboje', a: meName, b: frName };
  const body = document.getElementById('shared-body');
  body.innerHTML = sharedTracks.length
    ? `<p class="panel-text">${sharedTracks.length} utworów: wspólne i polecenia w obie strony. Przy każdym widać, od kogo pochodzi.</p>
      <div class="play-box">${playListHtml()}</div>
      <ol class="tracklist">${sharedTracks.map((t, i) => pickedTrackRow(t, i, `${esc(t.artist)} · <b class="fr-${t.from}">${esc(who[t.from])}</b>`, listenLink('track', { name: t.name, artist: t.artist, uri: t.uri }))).join('')}</ol>`
    : '<p class="no-data">Za mało wspólnego słuchania, żeby ułożyć playlistę.</p>';
  body.dataset.friend = frName;
  openDialog('shared-panel');
}
function wireCapsule() {
  document.addEventListener('click', (e) => { if (e.target.closest('[data-open-capsule]')) openCapsule(); });
  const body = document.getElementById('capsule-body');
  body.addEventListener('click', (e) => {
    const m = e.target.closest('[data-month]');
    if (m) { const [year, month] = m.dataset.month.split('-').map(Number); capsule = { year, month }; renderCapsule(); body.scrollTop = 0; return; }
    if (e.target.closest('[data-capsule-back]')) { capsule = null; renderCapsule(); return; }
    if (e.target.closest('[data-play-list]')) { playList(body.querySelector('.play-box'), capsuleTracks, (n) => `Kapsuła: ${MONTH_NAMES[capsule.month].toLowerCase()} ${capsule.year} (${n})`); return; }
    pickItem(e);
  });
  body.addEventListener('keydown', pickItem);
  const shared = document.getElementById('shared-body');
  shared.addEventListener('click', (e) => {
    if (e.target.closest('[data-play-list]')) { playList(shared.querySelector('.play-box'), sharedTracks, (n) => `My i ${shared.dataset.friend}: ${n} utworów (SpotiStats)`); return; }
    pickItem(e);
  });
  shared.addEventListener('keydown', pickItem);
}
