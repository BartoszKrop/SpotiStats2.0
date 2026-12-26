/*
 * SpotiStats — Serce rysowania: łączenie danych, render(), zakładki (TABS) i wspólne listy z „Pokaż więcej”.
 * Najważniejsze: setData, render, TABS, goTab, listSteps, moreButtons, trackList, warmUp.
 */
'use strict';

// ─── RENDER
/** Eksport (z IndexedDB) + odsłuchy dociągnięte automatem, tylko te nowsze niż koniec eksportu. */
function setData(rows, meta) {
  state.exportRows = rows;
  state.meta = meta;
  recombine();
}

function recombine() {
  const exp = state.exportRows;
  const exportEnd = exp.length ? exp[exp.length - 1].t : -Infinity;
  const live = state.liveCache.get(state.slot) || [];
  // Demo nie miesza się z prawdziwymi danymi.
  const extra = state.meta && state.meta.demo ? [] : I.calibrateLive(exp, live.filter((r) => r.t > exportEnd));
  state.liveAdded = extra.length;
  const rows = extra.length ? exp.concat(extra) : exp; // obie listy posortowane, a extra jest później
  state.rows = rows;
  const years = A.yearsIn(rows);
  if (!years.includes(state.year)) state.year = years[0];
  state.visibleFor = '';
  render();
  warmUp(rows);
}

function render() {
  const has = state.rows.length > 0;
  // Zanim dojdą dane z GitHuba, pokazujemy ładowanie — a nie ekran „wgraj plik”, który by tylko mignął.
  const loading = !has && (state.booting || state.cloudLoading === state.slot);
  document.getElementById('state-loading').classList.toggle('hidden', !loading);
  document.getElementById('loading-text').textContent = state.cloudLoading === state.slot ? 'Wczytuję eksport z GitHuba…' : 'Wczytuję Twoją historię…';
  document.getElementById('state-empty').classList.toggle('hidden', has || loading);
  document.getElementById('state-data').classList.toggle('hidden', !has);
  document.getElementById('topbar-actions').classList.toggle('hidden', !has);
  document.body.classList.toggle('has-data', has);
  renderAccounts();
  renderLiveBanner();
  renderCloud();
  // Bez danych nagłówek profilu tylko by powtarzał tytuł ekranu importu / ładowania.
  document.getElementById('hero').classList.toggle('hidden', !has);
  if (!has) { renderEmpty(); renderHero(null); return; }

  const m = state.meta || {};
  const parts = [`${nf.format(state.rows.length)} odsłuchów`];
  if (state.liveAdded) parts.push(`w tym ${nf.format(state.liveAdded)} z automatu${state.rows[state.rows.length - 1].est ? ' (minuty szacowane)' : ''}`);
  if (m.podcasts) parts.push(`${nf.format(m.podcasts)} podcastów pominiętych`);
  if (m.duplicates) parts.push(`${nf.format(m.duplicates)} duplikatów usuniętych`);
  if (m.importedAt && !m.demo) {
    const onGh = state.accounts && accountOf(state.slot).export && accountOf(state.slot).export.importedAt === m.importedAt;
    parts.push(m.fromCloud ? `eksport z GitHuba (wgrany ${fmtDate(m.importedAt)})`
      : `eksport zapisany w tej przeglądarce (wgrany ${fmtDate(m.importedAt)})${onGh ? ' i na GitHubie' : ', jeszcze nie na GitHubie'}`);
  }
  document.getElementById('data-info').textContent = parts.join(' · ');
  document.getElementById('data-info').title = m.usedFiles ? `Wczytane pliki:\n${m.usedFiles.join('\n')}` : '';

  syncRangeChips();
  document.querySelectorAll('.sort-group button').forEach((p) => {
    p.classList.toggle('is-active', p.dataset.sort === state.sortBy);
    p.setAttribute('aria-pressed', String(p.dataset.sort === state.sortBy));
  });
  syncSeg('ta-tabs', 'tab', state.taTab);
  document.getElementById('sec-top').dataset.tab = state.taTab;

  const { from, to } = currentBounds();
  const slice = sliceOf(state.rows, from, to);
  const lastTs = state.rows[state.rows.length - 1].t;
  let label = fmtSpan(from, to);
  // Dopisek tylko, gdy dane są nieświeże (np. sam eksport sprzed tygodni) — inaczej to szum.
  if (state.range !== 'year' && state.range !== 'all' && state.range !== 'custom' && Date.now() - lastTs > 2 * 86_400_000) label += ` · do ostatniego odsłuchu (${fmtDate(lastTs)})`;
  document.getElementById('range-label').textContent = label;

  renderTabShell();
  renderHero(A.summary(slice, from, to));
  TABS[state.tab].render(slice, from, to);
  renderArtist(from, to);
  if (state.item && sheetOpen() && state.sheetMode === 'item') renderItem();
  if (searchUi) searchUi.refresh(); // doczytane zdjęcia
}
/** Po pokazaniu strony liczy w przerwach to, co i tak będzie potrzebne w innych zakładkach. Małe kawałki, żeby nic nie przycinało. */
function warmUp(rows) {
  if (rows.length < 20_000) return;
  const idle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 1500 }) : (f) => setTimeout(f, 60);
  const jobs = [];
  for (let i = 0; i < rows.length; i += 8000) jobs.push(() => { for (const r of rows.slice(i, i + 8000)) { A.keyOf('track', r); A.keyOf('album', r); } });
  for (const f of [forgottenHits, hitLife, keptOf, tripsOf]) jobs.push(() => f(rows));
  const next = () => { if (state.rows !== rows || !jobs.length) return; jobs.shift()(); idle(next); };
  setTimeout(() => idle(next), 700);
}

// ─── ZAKŁADKI (dolne menu / pasek boczny)
// Rysuje się tylko otwarta zakładka: ukryte sekcje nie mają szerokości (wykresy), a telefon ma mniej do policzenia.
const TABS = {
  home: { name: 'Przegląd', secs: ['sec-top', 'sec-records', 'sec-recent'], render: (s, f, t) => { if (recap) recap.syncMenu(); if (nowUi) nowUi.sync(); renderKpis(A.summary(s, f, t), s, f, t); renderTops(s); renderRecords(s, f, t); renderRecent(); } },
  discover: { name: 'Odkrycia', lead: 'Czego słuchasz i co nowego wpadło Ci w ucho', secs: ['sec-genres', 'sec-decades', 'sec-discover', 'sec-kept', 'sec-gaps', 'sec-obsess'], render: (s, f, t) => { musicUi.genres(s); musicUi.decades(s); renderDiscover(s, f, t); renderKept(); renderGaps(); renderObsess(s); } },
  habits: { name: 'Nawyki', lead: 'Jak, kiedy i gdzie słuchasz', secs: ['sec-when', 'sec-sessions', 'sec-cal', 'sec-habits', 'sec-albums', 'sec-trips'], render: (s) => { renderWhen(s); musicUi.sessions(s); if (daysUi) daysUi.renderCalendar(); renderHabits(s); renderAlbums(s); renderTrips(); } },
  time: { name: 'W czasie', lead: 'Jak zmienia się Twoja topka', secs: ['sec-race', 'sec-time'], render: (s, f, t) => { renderRace(); renderTime(s, f, t); } },
  friends: { name: 'Znajomi', lead: 'Co Was łączy i co możecie sobie polecić', secs: ['sec-friend'], render: (s, f, t) => renderFriend(s, f, t) }
};
const tabOf = (id) => Object.keys(TABS).find((k) => TABS[k].secs.includes(id));
function renderTabShell() {
  const tab = TABS[state.tab];
  const home = state.tab === 'home';
  const off = getHidden();
  document.body.dataset.tab = state.tab;
  document.querySelectorAll('[data-go]').forEach((b) => {
    const on = b.dataset.go === state.tab;
    b.classList.toggle('is-active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  document.getElementById('hero').classList.toggle('hidden', !home);
  if (!home) document.getElementById('now-strip').classList.add('hidden');
  document.getElementById('kpi-row').classList.toggle('hidden', !home);
  document.getElementById('page-head').classList.toggle('hidden', home);
  document.getElementById('page-title').textContent = tab.name;
  document.getElementById('page-lead').textContent = tab.lead || '';
  for (const id of ORDER_DEFAULT) document.getElementById(id).classList.toggle('hidden', !tab.secs.includes(id) || off.has(id));
  document.getElementById('tab-empty').classList.toggle('hidden', tab.secs.some((id) => !off.has(id)));
}
const tabScroll = {};
function goTab(id) {
  if (!TABS[id]) return;
  if (id === state.tab) { window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' }); return; }
  tabScroll[state.tab] = window.scrollY;
  state.tab = id;
  savePrefs();
  render();
  const box = document.getElementById('state-data');
  box.classList.remove('tab-in');
  void box.offsetWidth;
  box.classList.add('tab-in');
  window.scrollTo({ top: tabScroll[id] || 0, behavior: 'instant' });
}
function wireTabs() {
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) goTab(b.dataset.go); });
}

// ─── „POKAŻ WIĘCEJ”
/** Ile pozycji pokazują kolejne stopnie listy. Na telefonie zaczynamy od 3, żeby strona była krótka. */
function listSteps(list) {
  const phone = isPhone();
  if (list === 'top-artist') return phone ? [9, 27] : [9, 33]; // podium i pełne rzędy: po 3 na telefonie, po 6 na komputerze
  if (list === 'top-track') return phone ? [7, 25] : [10, 25];
  if (list === 'records') return phone ? [3, 5] : [5];
  if (list === 'compare') return phone ? [3, 10] : [10];
  if (['obsess', 'forgot', 'skip', 'kept', 'gone', 'alwhole', 'alfew', 'gaps', 'trips', 'swatA', 'swatB', 'first', 'frA', 'frT', 'sesLong', 'sesStart'].includes(list)) return phone ? [3, 10, 25] : [5, 25];
  if (list === 'genres') return phone ? [5, 20] : [8, 20];
  const last = list === 'discover' ? 40 : 25;
  return phone ? [3, 10, last] : [10, last];
}
const listLevel = (list) => Math.min(state.listLevel[list] || 0, listSteps(list).length - 1);
const listLimit = (list) => listSteps(list)[listLevel(list)];
function moreButtons(list, total) {
  const steps = listSteps(list);
  const level = listLevel(list);
  const btn = (dir, text) => `<button type="button" class="more-btn" data-list="${list}" data-dir="${dir}">${text}</button>`;
  const html = (level < steps.length - 1 && total > steps[level] ? btn('more', 'Pokaż więcej') : '')
    + (level > 0 && total > steps[0] ? btn('less', 'Pokaż mniej') : '');
  return html ? `<div class="more-wrap">${html}</div>` : '';
}
/** Rozwija lub zwija listę. Animują się tylko nowe wiersze; po zwinięciu wracamy do początku sekcji. */
function resizeList(section, rerender, collapse) {
  const lists = () => [...section.querySelectorAll('ol, .artist-grid')];
  const before = lists().map((l) => l.children.length);
  rerender();
  if (collapse) {
    if (section.getBoundingClientRect().top < 0) section.scrollIntoView({ block: 'start' });
    return;
  }
  lists().forEach((l, i) => [...l.children].slice(before[i]).forEach((row, k) => {
    row.classList.add('is-added');
    row.style.setProperty('--d', `${Math.min(k, 8) * 25}ms`);
  }));
}

/** Lista w stylu tracklisty: numer, okładka, tytuł + wykonawca, wartość. */
function trackList(items, kind, prev, subOf = (it) => it.artist) {
  if (!items.length) return '<p class="no-data">Brak odsłuchów w tym zakresie.</p>';
  return `<ol class="tracklist">${items.map((it, i) => {
    return `<li class="track-row" data-artist="${esc(it.artist)}" data-item="${kind}" data-key="${encodeURIComponent(it.key)}" tabindex="0" role="button" title="Szczegóły: ${esc(it.name)}">
        <span class="track-rank">${i + 1}${delta(prev, it, i)}</span>
        ${coverAvatar(kind === 'album' ? it.name : `${it.name} ${it.artist}`, it.artist, kind === 'album' ? it.name : it.album, 'avatar--cover', kind === 'album' ? '' : it.name)}
        <span class="track-text"><span class="track-name">${esc(it.name)}</span><span class="track-sub">${esc(subOf(it))}</span></span>
        <span class="track-val" title="${otherValueOf(it)}">${valueOf(it)}</span>
        ${listenLink(kind, { name: it.name, artist: it.artist, album: it.album, uri: it.uri })}
      </li>`;
  }).join('')}</ol>`;
}
function pickedTrackRow(it, i, sub, val) {
  return `<li class="track-row" data-artist="${esc(it.artist)}" data-item="track" data-key="${encodeURIComponent(it.key)}" tabindex="0" role="button" title="Szczegóły: ${esc(it.name)}">
      <span class="track-rank">${i + 1}</span>${coverAvatar(`${it.name} ${it.artist}`, it.artist, it.album, 'avatar--cover')}
      <span class="track-text"><span class="track-name">${esc(it.name)}</span><span class="track-sub">${sub}</span></span>
      <span class="track-val">${val}</span></li>`;
}
