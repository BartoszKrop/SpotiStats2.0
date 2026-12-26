/*
 * SpotiStats — Zakładka Odkrycia: nowości, co zostało z odkryć, białe plamy, obsesje i zapomniane hity.
 * Najważniejsze: renderDiscover, renderKept, renderGaps, renderObsess.
 */
'use strict';

// ─── ODKRYCIA
function renderDiscover(slice, from, to) {
  if (slice) lastDiscoverArgs = [slice, from, to]; else if (lastDiscoverArgs) [slice, from, to] = lastDiscoverArgs; else return;
  document.querySelectorAll('#discover-kind button').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.kind === state.discoverKind);
    b.setAttribute('aria-pressed', String(b.dataset.kind === state.discoverKind));
  });
  const kind = state.discoverKind;
  // Najwyżej ok. 60 słupków — przy większej liczbie robią się z nich szpilki.
  const days = (to - from) / 86_400_000;
  let unit = pickUnit(null, from, to);
  if (unit === 'day' && days > 60) unit = 'week';
  if (unit === 'week' && days > 60 * 7) unit = 'month';
  const d = A.discoveries(state.rows, slice, from, to, kind, { unit });
  const el = document.getElementById('discover-body');
  const noun = kind === 'artist' ? ['nowy wykonawca', 'nowych wykonawców', 'nowych wykonawców'] : ['nowy utwór', 'nowe utwory', 'nowych utworów'];
  const plural = (n) => (n === 1 ? noun[0] : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? noun[1] : noun[2]);
  if (!d.count) {
    el.innerHTML = `<p class="no-data">${d.warmup && to <= d.warmupUntil ? 'Pierwsze 30 dni historii nie liczą się jako odkrycia.' : 'Brak odkryć w tym okresie.'}</p>`;
    enter(document.getElementById('sec-discover'), dataSig());
    return;
  }
  const rows = d.list.slice(0, listLimit('discover')).map((it, i) => {
    const attrs = kind === 'artist' ? `data-artist="${esc(it.name)}" title="Pokaż wykres: ${esc(it.name)}"` : `data-artist="${esc(it.artist)}" data-item="track" data-key="${encodeURIComponent(it.key)}" title="Szczegóły: ${esc(it.name)}"`;
    const av = kind === 'artist' ? artistAvatar(it.name, 'avatar--cover avatar--round') : coverAvatar(`${it.name} ${it.artist}`, it.artist, it.album, 'avatar--cover');
    return `<li class="track-row" ${attrs} tabindex="0" role="button">
        <span class="track-rank">${i + 1}</span>${av}
        <span class="track-text"><span class="track-name">${esc(it.name)}</span><span class="track-sub">${kind === 'track' ? `${esc(it.artist)} · ` : ''}od ${fmtDate(it.first)}</span></span>
        <span class="track-val">${nf.format(minutes(it.ms))} min</span></li>`;
  }).join('');
  el.innerHTML = `<p class="discover-count"><b>${nf.format(d.count)}</b> ${plural(d.count)}${d.warmup ? ' <small>(bez pierwszych 30 dni historii)</small>' : ''}</p>
      <div class="discover-cols"><div id="discover-chart" aria-label="Odkrycia w czasie"></div>
      <div><h3 class="sub-title">Najchętniej słuchane z nowych</h3><ol class="tracklist">${rows}</ol>
      ${moreButtons('discover', d.list.length)}</div></div>`;
  // „Pokaż więcej” przerysowuje listę — wykres rośnie od zera tylko przy nowych danych.
  const chartSig = `${dataSig()}|${kind}`;
  const fresh = el.dataset.chartSig !== chartSig;
  el.dataset.chartSig = chartSig;
  C.lineChart(document.getElementById('discover-chart'), { buckets: d.buckets, unit, bars: true, count: true, animate: fresh, height: isPhone() ? 170 : 220, series: [{ name: kind === 'artist' ? 'Nowi wykonawcy' : 'Nowe utwory', color: SPOTIFY_GREEN, values: d.values }] });
  enter(document.getElementById('sec-discover'), dataSig());
}
let lastDiscoverArgs = null;

// ─── OBSESJE I ZAPOMNIANE HITY
const obsessCache = new WeakMap(); // tablica odsłuchów -> wynik (render() bywa wołany wielokrotnie)
const forgottenHits = (rows) => cached(forgotCache, rows, () => A.forgotten(rows, rows[rows.length - 1].t, { limit: 0 }));
const hitLife = (rows) => cached(hitLifeCache, rows, () => I.typicalHitLife(rows));
const keptOf = (rows) => cached(keptCache, rows, () => I.keptDiscoveries(rows));
const tripsOf = (rows) => cached(tripsCache, rows, () => I.trips(rows));
let lastObsessSlice = null;
const forgotCache = new WeakMap();
function renderObsess(slice) {
  if (slice) lastObsessSlice = slice; else slice = lastObsessSlice;
  if (!slice) return;
  const obs = cached(obsessCache, slice, () => A.obsessions(slice, { limit: 0 }));
  const old = forgottenHits(state.rows);
  const block = (list, which, row, empty) => (list.length
    ? `<ol class="tracklist">${list.slice(0, listLimit(which)).map(row).join('')}</ol>${moreButtons(which, list.length)}`
    : `<p class="no-data">${empty}</p>`);
  document.getElementById('obsess-list').innerHTML = block(obs, 'obsess', (o, i) => {
    const n = Math.round((o.to - o.from) / 86_400_000) + 1;
    return pickedTrackRow(o, i, `${esc(o.artist)} · ${n === 1 ? fmtDate(o.from) : fmtSpan(o.from, o.to + 1)}`, `${nf.format(o.plays)} razy <small>w ${plDays(n)}</small>`);
  }, 'W tym okresie nic nie leciało aż tak w kółko.');
  document.getElementById('forgot-list').innerHTML = block(old.list, 'forgot', (f, i) => pickedTrackRow(f, i, `${esc(f.artist)} · ostatnio ${fmtDate(f.last)}`, `${nf.format(f.plays)} odtw.`),
    old.tooShort ? 'Twoja historia jest krótsza niż rok, więc nic nie zdążyło się jeszcze zapomnieć.' : 'Do wszystkich ulubionych wracałeś w ciągu ostatniego roku.');
  const life = hitLife(state.rows);
  const lifeEl = document.getElementById('obsess-life');
  lifeEl.classList.toggle('hidden', !life.days);
  if (life.days) lifeEl.innerHTML = `Hit trzyma Cię zwykle <b>${plSpan(life.days)}</b>, potem się nudzi <small>(mediana z ${nf.format(life.count)} utworów). Krzywą życia znajdziesz w karcie utworu.</small>`;
  enter(document.getElementById('sec-obsess'), dataSig());
}

const hitLifeCache = new WeakMap();

// ─── CO ZOSTAŁO Z ODKRYĆ
const keptCache = new WeakMap();
function renderKept() {
  const el = document.getElementById('kept-body');
  const k = keptOf(state.rows);
  if (!k.years.length) { el.innerHTML = '<p class="no-data">Za krótka historia: odkrycie musi mieć co najmniej 4 miesiące.</p>'; return; }
  const cur = k.years.find((y) => y.year === state.keptYear) || k.years.find((y) => y.found >= 5) || k.years[0];
  const total = k.years.reduce((s, y) => ({ found: s.found + y.found, kept: s.kept + y.kept.length }), { found: 0, kept: 0 });
  const row = (it, i, sub, val) => `<li class="track-row" data-artist="${esc(it.name)}" tabindex="0" role="button"><span class="track-rank">${i + 1}</span>${artistAvatar(it.name, 'avatar--cover avatar--round')}
      <span class="track-text"><span class="track-name">${esc(it.name)}</span><span class="track-sub">${sub}</span></span><span class="track-val">${val}</span></li>`;
  const col = (list, id, make, empty) => (list.length ? `<ol class="tracklist">${list.slice(0, listLimit(id)).map(make).join('')}</ol>${moreButtons(id, list.length)}` : `<p class="no-data">${empty}</p>`);
  el.innerHTML = `<p class="habits-big"><b>${pctOf(total.kept / total.found)}</b> odkrytych wykonawców zostaje z Tobą po 3 miesiącach <small>${nf.format(total.kept)} z ${nf.format(total.found)}</small></p>
      <div class="kept-years" role="group" aria-label="Rok odkrycia">${k.years.map((y) => `<button type="button" class="kept-year${y === cur ? ' is-active' : ''}" data-kept-year="${y.year}" aria-pressed="${y === cur}">
        <span>${y.year}</span><span class="kept-bar" aria-hidden="true"><i style="width:${(y.rate * 100).toFixed(1)}%"></i></span><span class="kept-val"><b>${pctOf(y.rate)}</b> ${nf.format(y.kept.length)} z ${nf.format(y.found)}</span></button>`).join('')}</div>
      <div class="duo"><div><h3 class="sub-title">Zostali z Tobą <small>odkryci w ${cur.year}</small></h3>${col(cur.kept, 'kept', (it, i) => row(it, i, `od ${fmtDate(it.first)}`, `${nf.format(minutes(it.laterMs))} min <small>po 3 mies.</small>`), 'Nikt nie został na dłużej.')}</div>
      <div><h3 class="sub-title">Szybko przeszło</h3>${col(cur.gone, 'gone', (it, i) => row(it, i, `ostatnio ${fmtDate(it.last)}`, `${nf.format(it.earlyPlays)} odtw. <small>na początku</small>`), 'Wszyscy zostali.')}</div></div>
      ${k.waiting ? `<p class="hint">Jeszcze ${nf.format(k.waiting)} ${plural(k.waiting, 'świeże odkrycie czeka', 'świeże odkrycia czekają', 'świeżych odkryć czeka')} na wynik.</p>` : ''}`;
  enter(document.getElementById('sec-kept'), `${state.slot}|${cur.year}|${state.rows.length}`);
}

// ─── BIAŁE PLAMY
// Listy utworów dociągają się po jednym albumie, gdy zakładka jest otwarta; wynik zostaje na urządzeniu.
const favCache = new WeakMap();
const favouriteAlbumsOf = (rows) => cached(favCache, rows, () => I.favouriteAlbums(rows));
const gaps = { rows: null, albums: [], done: [], failed: 0, running: false };
let tracklistOf = null;
async function loadGaps() {
  if (gaps.running) return;
  gaps.running = true;
  const { rows } = gaps;
  try {
    tracklistOf ||= SpotiArt.createTracklists({ storage: localStorage });
    for (const al of gaps.albums) {
      let titles = null;
      try { titles = await tracklistOf(al.artist, al.name); } catch { if (gaps.rows === rows) gaps.failed++; }
      if (gaps.rows !== rows) return;
      gaps.done.push({ ...al, ...(titles ? I.missingTracks(rows, al.artist, titles) : { total: 0, missing: [] }) });
      if (gaps.failed >= 3 && !gaps.done.some((x) => x.total)) { gaps.albums = []; break; } // brak sieci: nie próbujemy dalej
      if (state.tab === 'discover') renderGaps();
    }
  } finally {
    gaps.running = false;
    if (state.tab === 'discover') renderGaps();
  }
}
function renderGaps() {
  const el = document.getElementById('gaps-body');
  if (isDemo()) { el.innerHTML = '<p class="no-data">Ta sekcja działa na prawdziwej historii, bo pyta o pełne listy utworów z albumów.</p>'; return; }
  if (gaps.rows !== state.rows) {
    Object.assign(gaps, { rows: state.rows, albums: favouriteAlbumsOf(state.rows), done: [], failed: 0 });
    if (gaps.albums.length) loadGaps();
  }
  const found = gaps.done.filter((a) => a.missing.length);
  const full = gaps.done.filter((a) => a.total && !a.missing.length).length;
  const busy = gaps.running && gaps.done.length < gaps.albums.length;
  const open = new Set([...el.querySelectorAll('details[open]')].map((d) => d.dataset.album));
  const item = (a) => `<details class="fold" data-album="${esc(a.key)}"${open.has(a.key) ? ' open' : ''}><summary>${coverAvatar(a.name, a.artist, a.name, 'avatar--cover')}
        <span class="track-text"><span class="track-name">${esc(a.name)}</span><span class="track-sub">${esc(a.artist)}</span></span>
        <span class="fold-val"><b>${nf.format(a.missing.length)}</b><small>z ${nf.format(a.total)} nieznane</small></span></summary>
        <ul class="fold-list">${a.missing.map((t) => `<li><span>${esc(t)}</span>${listenLink('track', { name: t, artist: a.artist })}</li>`).join('')}</ul></details>`;
  el.innerHTML = `${found.length ? `<div class="folds">${found.slice(0, listLimit('gaps')).map(item).join('')}</div>${moreButtons('gaps', found.length)}` : ''}
      ${busy ? `<p class="who-loading"><span class="spinner spinner--sm" aria-hidden="true"></span>Sprawdzam albumy: ${gaps.done.length} z ${gaps.albums.length}</p>` : ''}
      ${!busy && gaps.failed ? '<p class="no-data">Nie udało się pobrać list utworów części albumów. <button type="button" class="link-btn" data-gaps-retry>Spróbuj ponownie</button></p>' : ''}
      ${!busy && !gaps.failed && !found.length ? `<p class="no-data">${full ? 'Znasz swoje ulubione albumy w całości.' : 'Nie znalazłem jeszcze albumu, z którego znasz co najmniej 4 utwory.'}</p>` : ''}
      ${!busy && found.length && full ? `<p class="hint">W całości znasz ${full === 1 ? '1 album' : `albumy: ${full}`} ze sprawdzonych.</p>` : ''}`;
}
