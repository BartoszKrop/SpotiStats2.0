/*
 * SpotiStats — Karta wykonawcy: statystyki, wykres, porównanie z innymi i wybór wykonawcy z listy.
 * Najważniejsze: renderArtist, selectArtist, addCompare, wireCombo.
 */
'use strict';

// ─── KARTA WYKONAWCY
function renderArtist(rangeFrom, rangeTo) {
  if (!sheetOpen() || state.sheetMode !== 'artist') return; // zamkniętej karty nie ma po co liczyć
  const body = document.getElementById('artist-body');
  const input = document.getElementById('artist-search');
  if (document.activeElement !== input) input.value = state.artist;
  syncSeg('artist-span', 'span', state.artistSpan);

  if (!state.artist) {
    const first = A.top(sliceOf(state.rows, rangeFrom, rangeTo), 'artist', { limit: 1 })[0];
    if (first) state.artist = first.name;
    input.value = state.artist;
  }
  const details = A.artistDetails(state.rows, state.artist);
  const top = document.getElementById('artist-top');
  if (!details.first) {
    top.innerHTML = '';
    syncSeg('artist-unit', 'unit', '', { day: false, week: false, month: false });
    body.innerHTML = state.artist
      ? `<p class="no-data">Nie ma „${esc(state.artist)}” w Twojej historii. Wybierz z podpowiedzi.</p>`
      : '<p class="no-data">Wpisz wykonawcę albo kliknij go w topce.</p>';
    return;
  }

  // Porównanie: główny wykonawca + do 4 innych (bez duplikatów i bez nieistniejących).
  state.compare = state.compare.filter((n) => n !== state.artist);
  const compared = state.compare.map((n) => ({ name: n, d: A.artistDetails(state.rows, n) })).filter((c) => c.d.first);
  let from, to;
  if (state.artistSpan === 'range') ({ from, to } = { from: rangeFrom, to: rangeTo });
  else {
    from = A.bucketStart(Math.min(details.first, ...compared.map((c) => c.d.first)), 'day');
    to = A.bucketStart(state.rows[state.rows.length - 1].t, 'day') + 86_400_000;
  }
  const unit = pickUnit(state.artistUnit || 'week', from, to);
  syncSeg('artist-unit', 'unit', unit, allowedUnits(from, to));

  const profile = A.artistProfile(state.rows, state.artist, { sortBy: state.sortBy });
  const ranking = A.top(sliceOf(state.rows, rangeFrom, rangeTo), 'artist', { sortBy: state.sortBy, limit: 0 });
  const pos = ranking.findIndex((a) => a.name === state.artist) + 1;
  const [total, totalSub] = msPlays(details);
  const [now, nowSub] = pos ? msPlays(ranking[pos - 1]) : ['—', 'brak odsłuchów'];
  const [best, bestSub] = msPlays(profile.bestMonth);

  tintSheet(artistUrl(state.artist), state.artist);
  top.innerHTML = `
      <div class="item-head">
        ${artistAvatar(details.artist, 'avatar--item avatar--round')}
        <div class="item-id">
          <span class="item-kicker">Wykonawca</span>
          <h3 class="artist-name">${esc(details.artist)}</h3>
          <span class="item-lead">${pos ? `<b>#${pos}</b> w Twojej topce ${periodName()}` : `Nie słuchany ${periodName()}`}</span>
          <span class="item-actions">${listenLink('artist', { name: details.artist }, { text: true })}<button type="button" class="listen-btn listen-btn--text listen-btn--soft" data-share-artist><svg class="ico" aria-hidden="true"><use href="#i-upload"/></svg><span>Obrazek</span></button></span>
        </div>
      </div>
      <dl class="stats">
        ${stat('Łącznie', total, totalSub)}
        ${stat(cap(periodName()), now, nowSub)}
        ${stat('Najlepszy miesiąc', monthLabel(profile.bestMonth.month), `${best} · ${bestSub}`)}
        ${stat('Pierwszy odsłuch', fmtDate(details.first), `ostatni: ${fmtDate(details.last)}`)}
      </dl>`;
  // Stała struktura (wykres nie jest tworzony od nowa — dzięki temu animuje się tylko przy zmianie danych).
  if (!document.getElementById('artist-chart')) {
    body.innerHTML = `
        <div id="artist-chart"></div>
        <div id="artist-compare" class="compare"></div>
        <div id="artist-extra"></div>
        <div id="artist-tracks"></div>`;
  }
  const alb = profile.album;
  const metric = state.sortBy === 'plays' ? 'plays' : 'ms';
  const maxYear = Math.max(1, ...profile.years.map((y) => y[metric]));
  document.getElementById('artist-extra').innerHTML = `
      ${alb ? `<h4 class="sub-title">Ulubiony album</h4>
      <button type="button" class="album-row" data-item="album" data-key="${encodeURIComponent(alb.key)}">
        ${coverAvatar(alb.name, details.artist, alb.name, 'avatar--album')}
        <span class="track-text"><span class="track-name">${esc(alb.name)}</span><span class="track-sub">${msPlays(alb).join(' · ')}</span></span>
        <svg class="ico" aria-hidden="true"><use href="#i-back"/></svg>
      </button>` : ''}
      <h4 class="sub-title">Miejsce w Twojej topce rok po roku</h4>
      <ol class="years">${profile.years.map((y) => `<li${y.rank ? ` title="${y.rank}. z ${nf.format(y.of)} wykonawców"` : ' class="is-none"'}>
        <span class="years-y">${y.year}</span>
        <b class="years-rank${y.rank && y.rank <= 3 ? ' is-top' : ''}">${y.rank ? `#${nf.format(y.rank)}` : '—'}</b>
        <span class="years-bar" aria-hidden="true"><i style="width:${((y[metric] / maxYear) * 100).toFixed(1)}%"></i></span>
        <span class="years-val">${y.rank ? msPlays(y)[0] : 'nie słuchany'}</span></li>`).join('')}</ol>`;

  // Lista utworów trzyma się tego samego przełącznika „Cały czas / Wybrany zakres” co wykres.
  const tracks = state.artistSpan === 'all' ? profile.tracks
    : A.top(sliceOf(state.rows, rangeFrom, rangeTo).filter((r) => r.artist === state.artist), 'track', { sortBy: state.sortBy, limit: 0 });
  const perAlbum = new Map(); // „Singiel” tylko, gdy z albumu o tej samej nazwie znasz jeden utwór
  for (const t of profile.tracks) perAlbum.set(t.album, (perAlbum.get(t.album) || 0) + 1);
  const shownTracks = state.artistMore ? tracks : tracks.slice(0, 10);
  document.getElementById('artist-tracks').innerHTML = `
      <h4 class="sub-title">Utwory <small>${nf.format(tracks.length)} ${state.artistSpan === 'all' ? 'od początku' : periodName()}</small></h4>
      ${trackList(shownTracks, 'track', null, (it) => (!it.album ? it.artist : it.album === it.name && perAlbum.get(it.album) === 1 ? 'Singiel' : it.album))}
      ${tracks.length > 10 ? `<button type="button" class="more-btn" data-artist-more>${state.artistMore ? 'Zwiń do 10' : `Pokaż wszystkie (${nf.format(tracks.length)})`}</button>` : ''}`;
  enter(document.getElementById('artist-tracks'), `${state.artist}|${state.artistSpan}|${dataSig()}`);

  const palette = [SPOTIFY_GREEN, ...SERIES_COLORS.filter((c) => c !== '#0aac23')];
  const all = [{ name: state.artist, color: palette[0], main: true }, ...compared.map((c, i) => ({ name: c.name, color: palette[i + 1] }))];
  const quick = A.top(sliceOf(state.rows, rangeFrom, rangeTo), 'artist', { sortBy: state.sortBy, limit: 8 })
    .map((it) => it.name).filter((n) => !all.some((a) => a.name === n)).slice(0, 3);
  const canAdd = compared.length < 4;
  document.getElementById('artist-compare').innerHTML = `
      ${compared.length ? `<div class="legend" aria-label="Legenda — kliknij, by pokazać lub ukryć">${legendHtml(all.map((a) => ({ ...a, on: !state.compareHidden.has(a.name), removable: !a.main })), { removable: true })}</div>` : ''}
      ${canAdd ? `<div class="compare-add"><span class="compare-label">Porównaj z</span>
        ${quick.map((n) => `<button type="button" class="chip chip--sm" data-add="${esc(n)}">+ ${esc(n)}</button>`).join('')}
        <div class="combo combo--sm"><label class="lbl" for="compare-input">Porównaj z kimś jeszcze</label><input id="compare-input" class="field-input" data-combo="compare" placeholder="inny wykonawca…" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-label="Dodaj wykonawcę do porównania" /></div></div>` : ''}`;

  const shown = all.filter((a) => !state.compareHidden.has(a.name));
  const names = new Set(shown.map((a) => a.name));
  const own = state.rows.filter((r) => names.has(r.artist));
  const tl = A.timeline(own, from, to, unit, shown.map((a) => ({ key: a.name, match: (r) => r.artist === a.name })));
  const chartEl = document.getElementById('artist-chart');
  if (!shown.length) { chartEl.innerHTML = '<p class="no-data">Włącz kogoś w legendzie.</p>'; chartEl._chartPrev = null; return; }
  C.lineChart(chartEl, {
    buckets: tl.buckets,
    unit,
    area: true,
    est: shown.length === 1 ? estFlags(own, tl.buckets, unit) : null,
    series: shown.map((a, i) => ({ name: a.name, color: a.color, values: tl.series[i].values }))
  });
}

function selectArtist(name, open) {
  if (name !== state.artist) state.artistMore = false;
  if (open && name !== state.artist) { state.compare = []; state.compareHidden.clear(); }
  state.artist = name;
  savePrefs();
  if (open) openSheet();
  const { from, to } = currentBounds();
  renderArtist(from, to);
  document.getElementById('sheet-title').textContent = state.artist;
}
function rerenderArtist() {
  const { from, to } = currentBounds();
  renderArtist(from, to);
}
function addCompare(raw) {
  const v = String(raw || '').trim();
  if (!v) return;
  const match = A.allArtists(state.rows).find((a) => a.toLowerCase() === v.toLowerCase());
  if (!match || match === state.artist || state.compare.includes(match) || state.compare.length >= 4) return;
  state.compare.push(match);
  state.compareHidden.delete(match);
  rerenderArtist();
}

// ─── WYBÓR WYKONAWCY (rozwijana lista z wyszukiwaniem)
const combo = { input: null, list: null, items: [], active: -1 };
function comboMatches(q) {
  const all = A.top(state.rows, 'artist', { sortBy: 'ms', limit: 0 }); // wg łącznego czasu słuchania
  const skip = combo.input && combo.input.dataset.combo === 'compare' ? new Set([state.artist, ...state.compare]) : new Set();
  const f = fold(q.trim());
  if (!f) return all.filter((a) => !skip.has(a.name)).slice(0, 40);
  const starts = [], words = [], inside = [];
  for (const a of all) {
    if (skip.has(a.name)) continue;
    const n = fold(a.name);
    if (n.startsWith(f)) starts.push(a);
    else if (n.split(/[\s\-&,.]+/).some((w) => w.startsWith(f))) words.push(a);
    else if (n.includes(f)) inside.push(a);
    if (starts.length >= 40) break;
  }
  return starts.concat(words, inside).slice(0, 40);
}
function comboRender() {
  if (!combo.input) return;
  const q = combo.input.dataset.touched ? combo.input.value : '';
  combo.items = comboMatches(q);
  if (combo.active >= combo.items.length) combo.active = combo.items.length - 1;
  combo.list.innerHTML = combo.items.length
    ? combo.items.map((a, i) => `<li role="option" class="combo-opt${i === combo.active ? ' is-active' : ''}${a.name === state.artist && combo.input.dataset.combo === 'artist' ? ' is-current' : ''}" data-i="${i}" aria-selected="${i === combo.active}">
          ${artistAvatar(a.name, 'avatar--xs')}<span class="combo-name">${esc(a.name)}</span><span class="combo-val">${nf.format(minutes(a.ms))} min</span></li>`).join('')
    : '<li class="combo-empty">Brak takiego wykonawcy w Twojej historii</li>';
  const act = combo.list.querySelector('.is-active');
  if (act) act.scrollIntoView({ block: 'nearest' });
}
function comboOpen(input) {
  if (combo.input === input) return;
  comboClose();
  combo.input = input;
  combo.active = -1;
  delete input.dataset.touched;
  combo.list = document.createElement('ul');
  combo.list.className = 'combo-list';
  combo.list.setAttribute('role', 'listbox');
  // pointerdown zamiast click — żeby wybór zdążył przed utratą fokusu
  combo.list.addEventListener('pointerdown', (e) => {
    const li = e.target.closest('[data-i]');
    if (!li) return;
    e.preventDefault();
    comboPick(combo.items[Number(li.dataset.i)]);
  });
  input.closest('.combo').appendChild(combo.list);
  input.setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => input.select());
  comboRender();
}
function comboClose() {
  if (!combo.input) return;
  combo.input.setAttribute('aria-expanded', 'false');
  if (combo.input.dataset.combo === 'artist') combo.input.value = state.artist;
  if (combo.list) combo.list.remove();
  combo.input = null;
  combo.list = null;
}
function comboPick(item) {
  if (!item || !combo.input) return;
  const kind = combo.input.dataset.combo;
  const input = combo.input;
  comboClose();
  input.blur();
  if (kind === 'compare') addCompare(item.name);
  else selectArtist(item.name, true);
}
function wireCombo() {
  document.addEventListener('focusin', (e) => { if (e.target.matches('input[data-combo]')) comboOpen(e.target); });
  document.addEventListener('focusout', (e) => { if (e.target === combo.input) setTimeout(() => { if (combo.input && document.activeElement !== combo.input) comboClose(); }, 120); });
  document.addEventListener('pointerdown', (e) => { if (combo.input && !e.target.closest('.combo')) comboClose(); });
  document.addEventListener('input', (e) => {
    if (e.target !== combo.input) return;
    combo.input.dataset.touched = '1';
    combo.active = combo.input.value.trim() ? 0 : -1;
    comboRender();
  });
  document.addEventListener('keydown', (e) => {
    if (!combo.input || e.target !== combo.input) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = combo.items.length;
      if (!n) return;
      combo.active = e.key === 'ArrowDown' ? (combo.active + 1) % n : (combo.active - 1 + n) % n;
      comboRender();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      comboPick(combo.items[Math.max(0, combo.active)]);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      const input = combo.input;
      comboClose();
      input.blur();
    }
  });
  // Klik w strzałkę otwiera listę
  document.addEventListener('click', (e) => {
    const caret = e.target.closest('.combo-caret');
    if (caret) caret.closest('.combo').querySelector('input').focus();
  });
}
