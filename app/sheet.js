/*
 * SpotiStats — Okno karty na wierzchu, karta utworu i albumu, obrazek do wysłania.
 * Najważniejsze: openSheet, closeSheet, openItem, renderItem, tintSheet, openShare.
 */
'use strict';

// ─── KARTY: WSPÓLNE CZĘŚCI
/** Karta przejmuje kolor zdjęcia/okładki. Bez dostępu do pikseli tłem jest samo rozmyte zdjęcie. */
const tints = new Map(); // adres -> { h, s, l } | null
async function tintSheet(url, name) {
  const slot = document.getElementById('sheet-slot');
  const id = url || `:${name}`;
  if (slot.dataset.tint === id) return;
  slot.dataset.tint = id;
  if (url && !tints.has(url)) {
    const color = await SpotiArt.imageColor(url);
    if (color) tints.set(url, color); // błąd sieci nie zapisuje się na stałe
    if (slot.dataset.tint !== id) return; // w międzyczasie otwarto inną kartę
  }
  const c = url ? tints.get(url) : { h: hueOf(name), s: 0.4, l: 0.26 };
  slot.classList.toggle('tint-blur', !c);
  slot.style.setProperty('--tint', c ? `hsl(${c.h} ${c.s * 100}% ${c.l * 100}%)` : '#333');
  if (c) slot.style.removeProperty('--tint-img');
  else slot.style.setProperty('--tint-img', `url("${url.replace(/"/g, '%22')}")`);
}

// ─── OBRAZEK WYKONAWCY
let shareJob = 0, shareFile = null; // plik musi być gotowy przed stuknięciem „Wyślij” (tego wymaga iPhone)
async function openShare() {
  const P = window.SpotiPoster, name = state.artist, mine = ++shareJob;
  const d = A.artistDetails(state.rows, name);
  if (!d.first) return;
  const prof = A.artistProfile(state.rows, name, { sortBy: 'ms' });
  const box = document.getElementById('share-poster'), btn = document.getElementById('share-send');
  if (shareFile) URL.revokeObjectURL(shareFile.url);
  shareFile = null;
  box.innerHTML = '<span class="spinner" aria-hidden="true"></span>';
  btn.disabled = true;
  btn.textContent = P.canShare() ? 'Wyślij obrazek' : 'Pobierz obrazek';
  document.getElementById('share-status').textContent = '';
  openDialog('share-panel');
  const photo = await P.loadPhoto(artistUrl(name));
  const tracks = prof.tracks.slice().sort((a, b) => b.plays - a.plays);
  const canvas = P.drawArtist({
    name: d.artist, est: state.rows.some((r) => r.est && r.artist === d.artist), minutes: minutes(d.ms), plays: d.plays,
    playsLabel: plural(d.plays, 'odtworzenie', 'odtworzenia', 'odtworzeń'), since: new Date(d.first).getFullYear(),
    best: P.bestRank(prof.years), tracks: tracks.slice(0, 3)
  }, photo, { nf });
  const file = await P.toFile(canvas, `${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'wykonawca'}.png`);
  if (mine !== shareJob || !file) return;
  shareFile = file;
  box.innerHTML = `<img src="${file.url}" alt="Obrazek: ${esc(d.artist)}">`;
  btn.disabled = false;
}
function wireShare() {
  document.getElementById('artist-top').addEventListener('click', (e) => { if (e.target.closest('[data-share-artist]')) openShare(); });
  document.getElementById('share-send').addEventListener('click', async () => {
    if (shareFile && await window.SpotiPoster.send(shareFile)) document.getElementById('share-status').textContent = 'Obrazek zapisany w pobranych.';
  });
}

// ─── KARTA UTWORU / ALBUMU
/** Klik w utwór/album (wiersz z data-item) otwiera jego kartę. Zwraca true, gdy obsłużono. */
function pickItem(e) {
  if (e.type === 'keydown' && !isActivate(e)) return false;
  const el = e.target.closest('[data-item][data-key]');
  if (!el) return false;
  openItem(el.dataset.item, decodeURIComponent(el.dataset.key));
  return true;
}
function openItem(kind, key) {
  state.item = { kind, key };
  state.itemUnit = null;
  openSheet('item');
  renderItem(true);
}
/** Krzywa życia: rozkręcanie, szczyt, znudzenie (I.lifeCurve). */
function lifeHtml(c) {
  if (!c) return '';
  const end = c.faded === null ? ['Jeszcze nie', `trwa od szczytu: ${plSpan(c.lifeDays)}`] : [`Po ${plSpan(c.lifeDays)}`, c.comeback ? `powrót: ${monthLabel(c.comeback).toLowerCase()}` : fmtDate(c.faded)];
  return `<div class="life"><h4 class="sub-title">Krzywa życia</h4>
      <dl class="stats stats--life">${stat('Rozkręcanie', c.riseDays < 7 ? 'Od razu' : plSpan(c.riseDays), `od ${fmtDate(c.first)}`)}${stat('Szczyt', `${nf.format(c.peak.n)} odtw.`, fmtSpan(c.peak.from, c.peak.to + 1))}${stat('Znudzenie', end[0], end[1])}</dl>
      <div id="life-chart" aria-label="Odtworzenia w czasie"></div></div>`;
}
function drawLife(c, rows) {
  const DAY = 86_400_000, end = state.rows[state.rows.length - 1].t;
  const from = Math.max(c.first, c.peak.from - 84 * DAY);
  const to = Math.min(end, (c.faded === null ? end : c.faded) + 56 * DAY) + 1;
  const days = (to - from) / DAY;
  const unit = days <= 45 ? 'day' : days <= 420 ? 'week' : 'month';
  const buckets = A.bucketList(from, to, unit), at = new Map(buckets.map((b, i) => [b, i]));
  const values = buckets.map(() => 0);
  for (const r of rows) if (r.t >= from && r.t < to && r.ms >= A.MIN_STREAM_MS) values[at.get(A.bucketStart(r.t, unit))]++;
  C.lineChart(document.getElementById('life-chart'), { buckets, unit, bars: true, count: true, height: 170, series: [{ name: 'Odtworzenia', color: SPOTIFY_GREEN, values }] });
}
function albumLine(rows) {
  const a = I.albumHabits(rows)[0];
  if (!a) return '';
  const text = a.kind === 'whole' ? `<b>Słuchasz w całości.</b> Ciągiem poleciał ${nf.format(a.runs)} ${a.runs === 1 ? 'raz' : 'razy'}.`
    : a.kind === 'few' ? `<b>Album dla dwóch utworów.</b> ${esc(a.top[0].name)} i ${esc(a.top[1].name)} to ${pctOf(a.topShare)} odtworzeń.`
      : '<b>Trochę stąd, trochę stamtąd.</b> Różne utwory, ale rzadko po kolei.';
  return `<p class="album-line">${text}</p>`;
}
let itemCache = { rows: null, key: '', d: null };
/** „Co po czym”: co zwykle leci zaraz po tym utworze (I.playedAfter). */
function afterHtml(a) {
  if (!a.list.length && a.again < 2) return '';
  const times = (n) => `${nf.format(n)} razy`;
  return `<div class="block-head"><h4 class="sub-title">Co po nim włączasz</h4>${a.again >= 2 ? `<span class="section-hint">jeszcze raz to samo: ${times(a.again)}</span>` : ''}</div>
      ${a.list.length ? `<ol class="tracklist">${a.list.map((it, i) => pickedTrackRow(it, i, esc(it.artist), `${times(it.times)} <small>${Math.max(1, Math.round((it.times / a.total) * 100))}% przypadków</small>`)).join('')}</ol>` : ''}`;
}
function renderItem(fresh) {
  const box = document.getElementById('item-card');
  const { kind, key } = state.item;
  if (itemCache.rows !== state.rows || itemCache.key !== `${kind}|${key}`) itemCache = { rows: state.rows, key: `${kind}|${key}`, d: A.itemDetails(state.rows, kind, key) };
  const d = itemCache.d;
  if (!d) { box.innerHTML = '<p class="no-data">Brak odsłuchów.</p>'; return; }
  document.getElementById('sheet-title').textContent = d.name;
  const { from: rf, to: rt } = currentBounds();
  const inRange = sliceOf(d.rows, rf, rt);
  const rs = A.summary(inRange, rf, rt);
  const rankList = A.top(sliceOf(state.rows, rf, rt), kind, { sortBy: state.sortBy, limit: 0 });
  const pos = rankList.findIndex((x) => x.key === key) + 1;
  const [total, totalSub] = msPlays(d);
  const [now, nowSub] = rs.ms ? msPlays(rs) : ['—', 'brak odsłuchów'];
  const from = A.bucketStart(d.first, 'day');
  const to = A.bucketStart(state.rows[state.rows.length - 1].t, 'day') + 86_400_000;
  const auto = to - from > 400 * 86_400_000 ? 'month' : to - from > 70 * 86_400_000 ? 'week' : 'day';
  const unit = pickUnit(state.itemUnit || auto, from, to);
  const title = kind === 'album' ? d.name : `${d.name} ${d.artist}`;
  const ofTrack = kind === 'track' ? d.name : '';
  tintSheet(coverUrl(d.artist, d.album, ofTrack), title);
  const skipPct = d.plays + d.skips ? Math.round((d.skips / (d.plays + d.skips)) * 100) : 0;
  const life = kind === 'track' ? I.lifeCurve(d.rows, state.rows[state.rows.length - 1].t) : null;
  if (kind === 'track' && !itemCache.after) itemCache.after = I.playedAfter(state.rows, key);
  const after = kind === 'track' ? itemCache.after : null;
  box.innerHTML = `
      <div class="item-head">
        ${coverAvatar(title, d.artist, d.album, 'avatar--item', ofTrack)}
        <div class="item-id">
          <span class="item-kicker">${kind === 'album' ? 'Album' : 'Utwór'}</span>
          <h3 class="artist-name">${esc(d.name)}</h3>
          <span class="item-links"><button type="button" class="link-chip" data-goto-artist="${esc(d.artist)}">${artistAvatar(d.artist, 'avatar--xs')}<span class="lc-t">${esc(d.artist)}</span></button>
          ${kind === 'track' && d.album ? `<button type="button" class="link-chip" data-item="album" data-key="${encodeURIComponent(A.keyOf('album', d.rows[0]))}"><span class="lc-t">${esc(d.album)}</span></button>` : ''}</span>
          <span class="item-lead">${pos ? `<b>#${pos}</b> w Twojej topce ${periodName()}` : `Nie słuchany ${periodName()}`}</span>
          ${listenLink(kind, { name: d.name, artist: d.artist, album: d.album, uri: d.rows[0].uri }, { text: true })}
        </div>
      </div>
      <dl class="stats stats--3">
        ${stat('Łącznie', total, totalSub)}
        ${stat(cap(periodName()), now, nowSub)}
        ${stat('Najlepszy dzień', d.bestDay ? fmtDate(d.bestDay.day) : '—', d.bestDay ? `${nf.format(d.bestDay.plays)} odtw.` : '')}
        ${stat('Pierwszy odsłuch', fmtDate(d.first), `ostatni: ${fmtDate(d.last)}`)}
        ${stat('Dni ze słuchaniem', nf.format(d.days), kind === 'album' ? `utwory: ${nf.format(d.tracks.length)}` : '')}
        ${stat('Pominięcia', `${skipPct}%`, d.skipKnown ? `przewinięte: ${nf.format(d.skipFwd)} z ${nf.format(d.skipKnown)}` : `${nf.format(d.skips)} poniżej 30 s`)}
      </dl>
      ${kind === 'track' ? lifeHtml(life) : albumLine(d.rows)}
      ${after ? afterHtml(after) : ''}
      ${kind === 'track' ? versionsHtml(d.rows) : ''}
      <div class="block-head"><h4 class="sub-title">Słuchanie w czasie</h4>
        <div class="seg seg--sm" id="item-unit" role="group" aria-label="Agregacja"><button type="button" data-unit="day">Dni</button><button type="button" data-unit="week">Tyg.</button><button type="button" data-unit="month">Mies.</button></div></div>
      <div id="item-chart"></div>
      ${kind === 'album' ? `<h4 class="sub-title">Utwory z albumu <small>od początku</small></h4><div id="item-tracks">${trackList(d.tracks, 'track')}</div>` : ''}`;
  syncSeg('item-unit', 'unit', unit, allowedUnits(from, to));
  const tl = A.timeline(d.rows, from, to, unit, [{ key: d.name, match: () => true }]);
  C.lineChart(document.getElementById('item-chart'), { buckets: tl.buckets, unit, area: true, est: estFlags(d.rows, tl.buckets, unit), series: [{ name: d.name, color: SPOTIFY_GREEN, values: tl.series[0].values }] });
  if (life) drawLife(life, d.rows);
  if (fresh) enter(box, `${kind}|${key}|${Date.now()}`);
}
function wireItem() {
  const box = document.getElementById('item-card');
  box.addEventListener('click', (e) => {
    const a = e.target.closest('[data-goto-artist]');
    if (a) { selectArtist(a.dataset.gotoArtist, true); return; }
    const u = e.target.closest('#item-unit button');
    if (u && !u.disabled) { state.itemUnit = u.dataset.unit; renderItem(); return; }
    pickItem(e);
  });
  box.addEventListener('keydown', pickItem);
}

// ─── OKNO KARTY (na wierzchu)
// Klik w wykonawcę otwiera jego kartę nad stroną (zamiast przewijać na sam dół).
// Karta #artist-card (wykres w czasie, porównanie) mieszka tylko w tym oknie — nie ma osobnej sekcji na stronie.
// Każda karta to osobny wpis na stosie widoków (nav.js), więc „wstecz” wraca do poprzedniej.
let sheetReturnFocus = null;
let sheetTimer = 0; // trwające zamykanie
let sheetOrigin = null; // wiersz, z którego wyrosło zdjęcie
const sheetOpen = () => document.getElementById('artist-sheet').classList.contains('is-open');
/** Okno pokazuje kartę wykonawcy (przeniesioną ze strony) albo kartę utworu/albumu. */
function sheetMode(mode) {
  const slot = document.getElementById('sheet-slot');
  document.getElementById('artist-card').classList.toggle('hidden', mode !== 'artist');
  if (mode === 'artist') document.getElementById('sheet-title').textContent = state.artist;
  document.getElementById('item-card').classList.toggle('hidden', mode !== 'item');
  document.getElementById('artist-combo').classList.toggle('hidden', mode !== 'artist');
  state.sheetMode = mode;
  slot.scrollTop = 0;
}
const cardKey = (mode) => (mode === 'artist' ? state.artist : `${state.item.kind}|${state.item.key}`);
const topCard = () => [...navStack].reverse().find((v) => v.kind === 'card') || null;
function openSheet(mode = 'artist') {
  const sheet = document.getElementById('artist-sheet');
  const slot = document.getElementById('sheet-slot');
  const current = topCard();
  const key = cardKey(mode);
  if (current && current.mode === mode && current.key === key) { sheetMode(mode); return; }
  if (current) current.scroll = slot.scrollTop;
  else sheetReturnFocus = document.activeElement;
  navPush({ kind: 'card', mode, key, item: mode === 'item' ? { ...state.item } : null, artist: state.artist, scroll: 0, close: closeCard });
  sheetMode(mode);
  if (!current) showSheet(sheet);
  slot.scrollTop = 0;
  sheet.classList.remove('is-scrolled');
  sheet.querySelector('.sheet__bar .icon-btn').focus({ preventScroll: true });
}
function showSheet(sheet) {
  clearTimeout(sheetTimer);
  sheet.classList.remove('hidden');
  document.body.classList.add('sheet-open');
  sheetOrigin = zoomIn(sheet);
  void sheet.offsetWidth;
  sheet.classList.add('is-open');
}
/** Po zdjęciu karty ze stosu: pokaż poprzednią albo schowaj okno. */
function closeCard() {
  const prev = topCard();
  if (!prev) { hideSheet(); return; }
  if (prev.mode === 'item') { state.item = { ...prev.item }; state.itemUnit = null; }
  else if (state.artist !== prev.artist) { state.artist = prev.artist; state.compare = []; state.compareHidden.clear(); state.artistMore = false; savePrefs(); }
  sheetMode(prev.mode);
  if (prev.mode === 'item') renderItem(); else rerenderArtist();
  const slot = document.getElementById('sheet-slot');
  slot.scrollTop = prev.scroll || 0;
}
function hideSheet() {
  const sheet = document.getElementById('artist-sheet');
  if (!sheetOpen()) return;
  const ms = reduceMotion() ? 0 : zoomOut(sheet, sheetOrigin);
  sheet.classList.remove('is-open');
  document.body.classList.remove('sheet-open');
  const done = () => {
    sheet.classList.add('hidden');
    document.getElementById('item-card').classList.add('hidden');
    state.sheetMode = null;
    if (sheetReturnFocus && document.contains(sheetReturnFocus)) sheetReturnFocus.focus({ preventScroll: true });
  };
  clearTimeout(sheetTimer);
  if (!ms) done(); else sheetTimer = setTimeout(done, ms);
}
function wireSheet() {
  const sheet = document.getElementById('artist-sheet');
  // Krótkie stuknięcie cofa o jedną kartę, przytrzymanie strzałki zamyka wszystko.
  let hold = 0, held = false;
  const back = sheet.querySelector('.sheet__bar .icon-btn');
  back.addEventListener('pointerdown', () => { held = false; hold = setTimeout(() => { held = true; navCloseAll(); }, 550); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) back.addEventListener(ev, () => clearTimeout(hold));
  back.addEventListener('contextmenu', (e) => e.preventDefault());
  sheet.addEventListener('click', (e) => {
    const c = e.target.closest('[data-sheet-close]');
    if (!c || held) { held = false; return; }
    // Tło zamyka wszystkie karty, strzałka tylko wierzchnią.
    if (c.classList.contains('sheet__backdrop')) { for (const v of navStack.filter((x) => x.kind === 'card' || x.kind === 'dialog')) navRemove(v); }
    else if (topCard()) navRemove(topCard());
  });
  // Pasek karty jest przezroczysty na kolorze okładki; po przewinięciu dostaje tło i nazwę.
  const slot = document.getElementById('sheet-slot');
  let scrolled = false;
  slot.addEventListener('scroll', () => {
    const on = slot.scrollTop > 150;
    if (on !== scrolled || on !== sheet.classList.contains('is-scrolled')) sheet.classList.toggle('is-scrolled', (scrolled = on));
  }, { passive: true });
}
