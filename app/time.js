/*
 * SpotiStats — Zakładka W czasie: ranking (wykres), wyścig, porównanie dwóch okresów. Do tego legendy wykresów.
 * Najważniejsze: renderTime, renderTopChart, renderRace, renderCompare, legendHtml.
 */
'use strict';

// ─── LEGENDY (wspólne)
/** Legenda z przyciskami: klik włącza/wyłącza serię, najechanie podświetla ją na wykresie. */
function legendHtml(items, { removable = false } = {}) {
  return items.map((it) => `<button type="button" class="legend-item${it.on ? '' : ' is-off'}" data-name="${esc(it.name)}" aria-pressed="${it.on}" title="${it.on ? 'Ukryj' : 'Pokaż'} na wykresie">
      <span class="swatch" style="${it.on ? `background:${it.color}` : ''}"></span>${it.rank ? `<span class="legend-rank">${it.rank}.</span> ` : ''}${esc(it.label || it.name)}${removable && it.removable ? '<span class="legend-x" data-remove title="Usuń z porównania" aria-label="Usuń">×</span>' : ''}</button>`).join('');
}
function wireLegendHighlight(legendId, chartId) {
  const legend = document.getElementById(legendId);
  const chart = () => document.getElementById(chartId)._chart;
  const on = (e) => {
    const b = e.target.closest('.legend-item:not(.is-off)');
    const c = chart();
    if (c) c.highlight(b ? b.dataset.name : null);
  };
  legend.addEventListener('pointerover', (e) => { if (e.pointerType !== 'touch') on(e); });
  // Fokus podświetla tylko przy nawigacji klawiaturą; kliknięcie/dotyk nie zostawia przygaszonego wykresu.
  legend.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) on(e); });
  legend.addEventListener('click', () => { const c = chart(); if (c) c.highlight(null); });
  legend.addEventListener('pointerleave', () => { const c = chart(); if (c) c.highlight(null); });
  legend.addEventListener('focusout', () => { const c = chart(); if (c) c.highlight(null); });
}

/** Kolory trzymają się danej pozycji (nie miejsca w rankingu), dopóki jest widoczna. */
function ensureVisible(items, signature) {
  if (state.visibleFor === signature) {
    for (const key of [...state.visible.keys()]) if (!items.some((i) => i.key === key)) state.visible.delete(key);
    return;
  }
  state.visibleFor = signature;
  state.visible = new Map();
  items.slice(0, DEFAULT_VISIBLE).forEach((it, i) => state.visible.set(it.key, SERIES_COLORS[i]));
}
function freeColor() {
  const used = new Set(state.visible.values());
  return SERIES_COLORS.find((c) => !used.has(c));
}

const DEFAULT_WINDOW = { day: 7, week: 4, month: 3 };
function windowFor(unit) {
  const n = Number(state.topWindow);
  return n >= 2 && n <= 12 ? Math.floor(n) : DEFAULT_WINDOW[unit] || 3;
}

function redrawTrend() {
  const { from, to } = currentBounds();
  renderTopChart(sliceOf(state.rows, from, to), from, to);
}

/** Ranking i porównanie dwóch okresów w jednym miejscu; rysuje się tylko wybrany widok. */
function renderTime(slice, from, to) {
  if (state.timeView !== 'compare') state.timeView = 'trend';
  syncSeg('time-view', 'view', state.timeView);
  document.getElementById('sec-time').dataset.view = state.timeView;
  if (state.timeView === 'compare') renderCompare();
  else renderTopChart(slice, from, to);
}

function renderTopChart(slice, from, to) {
  const kind = state.topKind;
  // Pozycje tydzień po tygodniu przez pół roku i dłużej to „spaghetti” — domyślnie miesiące.
  const unit = pickUnit(state.topUnit || (state.topMode === 'rank' && (to - from) / 86_400_000 > 120 ? 'month' : null), from, to);
  syncSeg('top-kind', 'kind', kind);
  syncSeg('top-unit', 'unit', unit, allowedUnits(from, to));

  const items = A.top(slice, kind, { sortBy: state.sortBy, limit: 10 });
  ensureVisible(items, `${kind}|${state.range}|${state.customFrom}|${state.customTo}|${state.year}|${state.sortBy}`);

  const legend = document.getElementById('top-legend');
  legend.innerHTML = items.map((it, i) => {
    const color = state.visible.get(it.key);
    const name = kind === 'track' ? `${it.name} — ${it.artist}` : it.name;
    return `<button type="button" class="legend-item${color ? '' : ' is-off'}" data-key="${esc(it.key)}" data-name="${esc(name)}" aria-pressed="${Boolean(color)}" title="${color ? 'Ukryj' : 'Pokaż'} na wykresie">
        <span class="swatch" style="${color ? `background:${color}` : ''}"></span><span class="legend-rank">${i + 1}.</span> ${esc(name)}</button>`;
  }).join('');

  const shown = items.filter((it) => state.visible.has(it.key));
  const label = (it) => (kind === 'track' ? `${it.name} — ${it.artist}` : it.name);
  const mode = state.topMode;
  syncSeg('top-mode', 'mode', mode);
  const DEPTH = 10;
  const smoothOn = state.topSmooth !== 'exact';
  const win = smoothOn ? windowFor(unit) : 1;
  const unitPl = { day: 'dni', week: 'tygodni', month: 'miesięcy' }[unit];
  document.getElementById('trend-summary').textContent = `${mode === 'rank' ? 'Pozycja' : 'Minuty'} · ${kind === 'track' ? 'utwory' : 'wykonawcy'} · ${smoothOn && win > 1 ? `średnia z ${win} ${unitPl}` : 'dokładnie'}`;
  syncSeg('top-smooth', 'smooth', smoothOn ? 'avg' : 'exact');
  const wIn = document.getElementById('top-window');
  wIn.value = String(win);
  wIn.disabled = !smoothOn;
  document.getElementById('top-window-row').classList.toggle('is-off', !smoothOn);
  document.getElementById('top-window-out').textContent = `${win} ${unitPl}`;
  if (mode === 'rank') {
    const rk = A.rankSeries(slice, from, to, unit, kind, shown.map((it) => it.key), { depth: DEPTH, sortBy: state.sortBy, window: win });
    C.lineChart(document.getElementById('top-chart'), {
      buckets: rk.buckets,
      unit,
      rank: true,
      rankOut: true,
      maxRank: DEPTH + 1,
      height: 320,
      series: shown.map((it, i) => ({ name: label(it), color: state.visible.get(it.key), values: rk.series[i].values })),
      tipExtra: (i) => {
        const l = rk.leaders[i];
        if (!l) return '';
        const v = state.sortBy === 'plays' ? `${nf.format(l.plays)} odtw.` : `${nf.format(minutes(l.ms))} min`;
        return `<div class="chart-tip__lead"><svg class="ico ico--sm" aria-hidden="true"><use href="#i-crown"/></svg> ${esc(kind === 'track' ? `${l.name} — ${l.artist}` : l.name)} · ${v}</div>`;
      }
    });
  } else {
    const keyOf = kind === 'track' ? A.trackKey : (r) => r.artist;
    const tl = A.timeline(slice, from, to, unit, shown.map((it) => ({ key: it.key, match: (r) => keyOf(r) === it.key })));
    C.lineChart(document.getElementById('top-chart'), {
      buckets: tl.buckets,
      unit,
      series: shown.map((it, i) => ({ name: label(it), color: state.visible.get(it.key), values: smoothOn ? A.smooth(tl.series[i].values, win) : tl.series[i].values }))
    });
  }
  if (!items.length) document.getElementById('top-chart').innerHTML = '<p class="no-data">Brak odsłuchów w tym zakresie.</p>';
  else if (!shown.length) document.getElementById('top-chart').innerHTML = '<p class="no-data">Zaznacz kogoś w legendzie.</p>';
}

// ─── WYŚCIG
// Zawsze cała historia. Liczy się dopiero, gdy sekcja zbliża się do ekranu, i tylko gdy zmienią się dane.
let raceNear = false;
let raceFor = {};
function renderRace() {
  if (!race) return;
  const { rows, sortBy, raceMode, raceKind } = state;
  syncSeg('race-mode', 'mode', raceMode);
  syncSeg('race-kind', 'kind', raceKind);
  // Przy historii krótszej niż okno widok pokazałby to samo co „Od początku”.
  const days = rows.length ? (rows[rows.length - 1].t - rows[0].t) / 86_400_000 : 0;
  document.getElementById('race-mode').classList.toggle('hidden', days < 184);
  document.querySelector('#race-mode [data-mode=year]').classList.toggle('hidden', days < 366);
  if (!raceNear || !rows.length) return;
  if (raceFor.rows === rows && raceFor.sortBy === sortBy && raceFor.raceMode === raceMode && raceFor.raceKind === raceKind) { race.refreshImages(); return; }
  const keepPosition = raceFor.slot === state.slot;
  raceFor = { rows, sortBy, raceMode, raceKind, slot: state.slot };
  const frames = A.raceFrames(rows, { sortBy, mode: raceMode, kind: raceKind });
  race.setData({ ...frames, turns: frames.times.length ? I.raceTurns(frames) : [] }, { keepPosition });
}
function wireRace() {
  const el = document.getElementById('sec-race');
  race = window.SpotiRace.create({
    el,
    colors: SERIES_COLORS,
    esc,
    reduceMotion,
    avatar: (it) => (state.raceKind === 'artist' ? artistAvatar(it.name, 'avatar--sm') : coverAvatar(state.raceKind === 'album' ? it.name : `${it.name} ${it.artist}`, it.artist, it.album, 'avatar--sm avatar--square')),
    attrs: (it) => (state.raceKind === 'artist' ? { artist: it.name } : { artist: it.artist, item: state.raceKind, key: encodeURIComponent(it.key) }),
    sub: (it) => (state.raceKind === 'artist' ? '' : it.artist),
    format: (v) => (state.sortBy === 'plays' ? `${nf.format(Math.round(v))} odtw.` : `${nf.format(minutes(v))} min`),
    onStop: () => { if (renderAfterRace) { renderAfterRace = false; scheduleRender(); } }
  });
  document.getElementById('race-mode').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]');
    if (!b || b.dataset.mode === state.raceMode) return;
    state.raceMode = b.dataset.mode;
    savePrefs();
    renderRace();
  });
  document.getElementById('race-kind').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-kind]');
    if (!b || b.dataset.kind === state.raceKind) return;
    state.raceKind = b.dataset.kind;
    savePrefs();
    renderRace();
  });
  el.querySelector('.race-stage').addEventListener('click', (e) => {
    const row = e.target.closest('[data-artist]');
    if (!row) return;
    race.pause();
    if (!pickItem(e)) selectArtist(row.dataset.artist, true);
  });
  if (!('IntersectionObserver' in window)) { raceNear = true; return; }
  const io = new IntersectionObserver((es) => {
    if (!es.some((x) => x.isIntersecting)) return;
    io.disconnect();
    raceNear = true;
    renderRace();
  }, { rootMargin: '600px 0px' });
  io.observe(el);
}

// ─── PORÓWNANIE DWÓCH OKRESÓW
const CMP_KEY = 'ss_compare';
const CMP_ROLLING = [['28d', 'Ostatnie 28 dni'], ['p28d', 'Poprzednie 28 dni'], ['6m', 'Ostatnie 6 miesięcy'], ['p6m', 'Poprzednie 6 miesięcy']];
let cmp = null;
function cmpPrefs() {
  if (cmp) return cmp;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(CMP_KEY) || 'null'); } catch { /* ignoruj */ }
  cmp = { kind: 'artist', a: '', b: '', dates: {}, ...(saved && typeof saved === 'object' ? saved : {}) };
  return cmp;
}
function saveCmp() {
  try { localStorage.setItem(CMP_KEY, JSON.stringify(cmp)); } catch { /* ignoruj */ }
}
/** Granice [from, to) jednej strony porównania; null, gdy własne daty są niepełne lub złe. */
function cmpBounds(side) {
  const id = cmp[side];
  const rows = state.rows;
  const anchor = rows[rows.length - 1].t;
  if (id.startsWith('y:')) {
    const year = Number(id.slice(2));
    const full = A.rangeBounds('year', anchor, { year });
    const other = cmp[side === 'a' ? 'b' : 'a'];
    const cut = other && other.startsWith('y:') && !cmp.whole ? window.SpotiDays.sameSpan(year, Number(other.slice(2)), anchor, Date.now()) : null;
    return cut ? { ...full, to: cut, cut } : full;
  }
  if (id === 'custom') {
    const { from: f, to: t } = cmp.dates[side] || {};
    if (validateCustom(f, t)) return null;
    const end = new Date(parseDay(t));
    return { from: parseDay(f), to: new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1).getTime() };
  }
  const prev = id[0] === 'p';
  const kind = prev ? id.slice(1) : id;
  const now = A.rangeBounds(kind, anchor);
  if (!prev) return now;
  // „Poprzednie” = tyle samo czasu tuż przed bieżącym okresem.
  if (kind === '6m') {
    const d = new Date(now.from);
    return { from: new Date(d.getFullYear(), d.getMonth() - 6, d.getDate()).getTime(), to: now.from };
  }
  return { from: now.from - (now.to - now.from), to: now.from };
}
const cmpName = (id, b) => (id.startsWith('y:') ? id.slice(2) : id === 'custom' ? (b ? fmtSpan(b.from, b.to) : 'Własne daty') : CMP_ROLLING.find((x) => x[0] === id)[1]);

function syncCmpPicks() {
  const years = A.yearsIn(state.rows);
  const valid = (id) => id === 'custom' || CMP_ROLLING.some((x) => x[0] === id) || (id.startsWith('y:') && years.includes(Number(id.slice(2))));
  // Domyślnie dwa ostatnie lata, a przy historii z jednego roku — 28 dni do poprzednich 28.
  const defaults = years.length > 1 ? { a: `y:${years[1]}`, b: `y:${years[0]}` } : { a: 'p28d', b: '28d' };
  const opt = (v, label) => `<option value="${v}">${label}</option>`;
  const html = `<optgroup label="Lata">${years.map((y) => opt(`y:${y}`, y)).join('')}</optgroup><optgroup label="Od ostatniego odsłuchu">${CMP_ROLLING.map((x) => opt(...x)).join('')}</optgroup>${opt('custom', 'Własne daty…')}`;
  ['a', 'b'].forEach((side) => {
    const sel = document.querySelector(`.cmp-select[data-side="${side}"]`);
    if (sel.dataset.sig !== html) { sel.innerHTML = html; sel.dataset.sig = html; }
    // Zapamiętany rok może nie istnieć na tym koncie — pokazujemy domyślny, nie kasując wyboru.
    sel.value = valid(cmp[side]) ? cmp[side] : defaults[side];
    cmp[side] = sel.value;
    const box = document.querySelector(`.cmp-dates[data-dates="${side}"]`);
    box.classList.toggle('hidden', cmp[side] !== 'custom');
    box.querySelectorAll('input').forEach((i) => {
      i.max = isoDay(Date.now());
      const v = (cmp.dates[side] || {})[i.dataset.end] || '';
      if (document.activeElement !== i) i.value = v;
    });
  });
}

function renderCompare() {
  cmpPrefs();
  const stored = { a: cmp.a, b: cmp.b };
  syncCmpPicks();
  syncSeg('cmp-kind', 'kind', cmp.kind);
  const body = document.getElementById('cmp-body');
  const ba = cmpBounds('a'), bb = cmpBounds('b');
  const ids = { a: cmp.a, b: cmp.b };
  // Wartości domyślne nie nadpisują tego, co ktoś zapisał (np. rok z innego konta).
  Object.assign(cmp, { a: stored.a || ids.a, b: stored.b || ids.b });
  if (!ba || !bb) { body.innerHTML = '<p class="no-data">Wybierz obie daty: od i do.</p>'; return; }
  const ra = sliceOf(state.rows, ba.from, ba.to), rb = sliceOf(state.rows, bb.from, bb.to);
  const until = (b) => (b.cut ? ` (do ${new Date(b.cut - 1).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' })})` : '');
  const na = cmpName(ids.a, ba) + until(ba), nb = cmpName(ids.b, bb) + until(bb);
  // Wybór „cały rok” ma sens tylko, gdy któryś z dwóch lat jeszcze trwa.
  const running = window.SpotiDays.sameSpan(Number(ids.a.slice(2)), Number(ids.b.slice(2)), state.rows[state.rows.length - 1].t, Date.now()) !== null
    || window.SpotiDays.sameSpan(Number(ids.b.slice(2)), Number(ids.a.slice(2)), state.rows[state.rows.length - 1].t, Date.now()) !== null;
  const wholeBtn = running && ids.a.startsWith('y:') && ids.b.startsWith('y:')
    ? `<div class="seg seg--sm cmp-whole" role="group" aria-label="Ile roku porównać"><button type="button" data-whole="0" class="${cmp.whole ? '' : 'is-active'}" aria-pressed="${!cmp.whole}">te same dni</button><button type="button" data-whole="1" class="${cmp.whole ? 'is-active' : ''}" aria-pressed="${Boolean(cmp.whole)}">cały rok</button></div>` : '';
  if (!ra.length || !rb.length) { body.innerHTML = `<p class="no-data">Brak odsłuchów w okresie: ${esc(!ra.length ? na : nb)}.</p>`; return; }
  const c = A.compareRanks(ra, rb, cmp.kind, { sortBy: state.sortBy, limit: 10 });
  const sa = A.summary(ra, ba.from, ba.to), sb = A.summary(rb, bb.from, bb.to);
  const total = (label, a, b) => {
    const pct = a ? Math.round(((b - a) / a) * 100) : 0;
    return `<div class="cmp-total"><span class="cmp-total__label">${label}</span><span class="cmp-total__vals">${nf.format(a)} → <b>${nf.format(b)}</b></span><span class="cmp-delta ${pct > 0 ? 'is-up' : pct < 0 ? 'is-down' : ''}">${pct > 0 ? '+' : ''}${nf.format(pct)}%</span></div>`;
  };
  const val = (e) => (state.sortBy === 'plays' ? `${nf.format(e.plays)} odtw.` : `${nf.format(minutes(e.ms))} min`);
  const badge = (e, side) => {
    if (side === 'a') return e.dropped ? `<span class="cmp-badge is-down">wypada${e.otherRank ? ` → #${nf.format(e.otherRank)}` : ''}</span>` : '';
    if (e.status === 'new') return '<span class="cmp-badge is-new">nowość</span>';
    if (e.status === 'same') return '<span class="cmp-badge">bez zmian</span>';
    return `<span class="cmp-badge is-${e.status}" title="Było #${e.prevRank}">${e.status === 'up' ? '▲' : '▼'} ${nf.format(Math.abs(e.move))}</span>`;
  };
  const row = (e, side) => {
    const attrs = cmp.kind === 'artist' ? `data-artist="${esc(e.name)}"` : `data-artist="${esc(e.artist)}" data-item="${cmp.kind}" data-key="${encodeURIComponent(e.key)}"`;
    const pic = cmp.kind === 'artist' ? artistAvatar(e.name, 'avatar--cover avatar--round') : coverAvatar(`${e.name} ${e.artist}`, e.artist, e.album, 'avatar--cover');
    return `<li class="cmp-row${side === 'a' && e.dropped ? ' is-dropped' : ''}" ${attrs} tabindex="0" role="button" title="${esc(e.name)}">
        <span class="cmp-rank">${e.rank}</span>${pic}
        <span class="cmp-text"><span class="track-name">${esc(e.name)}</span>${cmp.kind === 'artist' ? '' : `<span class="track-sub">${esc(e.artist)}</span>`}
          <span class="cmp-meta"><span>${val(e)}</span>${badge(e, side)}</span></span></li>`;
  };
  const col = (list, side, name) => `<div class="cmp-col"><h3 class="sub-title">${esc(name)}</h3><ol class="cmp-list">${list.slice(0, listLimit('compare')).map((e) => row(e, side)).join('')}</ol></div>`;
  const fresh = c.b.filter((e) => e.status === 'new').length;
  const ups = c.b.filter((e) => e.status === 'up').length;
  body.innerHTML = `${wholeBtn}
      <div class="cmp-totals">${total('Minuty', minutes(sa.ms), minutes(sb.ms))}${total('Odtworzenia', sa.plays, sb.plays)}${total('Wykonawcy', sa.artists, sb.artists)}</div>
      <p class="cmp-verdict">W Top ${c.b.length}: <b>${ups}</b> w górę · <b>${c.entered.length}</b> spoza poprzedniej topki${fresh ? ` (w tym ${fresh} ${plural(fresh, 'całkiem nowy', 'całkiem nowe', 'całkiem nowych')})` : ''} · <b>${c.dropped.length}</b> wypada</p>
      <div class="cmp-cols">${col(c.a, 'a', na)}${col(c.b, 'b', nb)}</div>${moreButtons('compare', Math.max(c.a.length, c.b.length))}`;
  enter(body, `${dataSig()}|${ids.a}|${ids.b}|${cmp.kind}|${ba.from}|${bb.from}`);
}
function wireCompare() {
  const sec = document.getElementById('sec-compare');
  sec.addEventListener('change', (e) => {
    const side = e.target.dataset.side;
    if (!side) return;
    if (e.target.matches('select')) {
      cmp[side] = e.target.value;
      // „Własne daty” startują od tego, co było przed chwilą na ekranie.
      if (cmp[side] === 'custom' && !cmp.dates[side]) {
        const { from, to } = currentBounds();
        cmp.dates[side] = { from: isoDay(from), to: isoDay(Math.min(to - 1, Date.now())) };
      }
    } else {
      cmp.dates[side] = { ...cmp.dates[side], [e.target.dataset.end]: e.target.value };
    }
    saveCmp(); renderCompare();
  });
  document.getElementById('cmp-kind').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    cmp.kind = b.dataset.kind;
    saveCmp(); renderCompare();
  });
  const body = document.getElementById('cmp-body');
  const go = (e) => {
    const w = e.target.closest('[data-whole]');
    if (w) { if (e.type === 'click') { cmp.whole = w.dataset.whole === '1'; saveCmp(); renderCompare(); } return; }
    if (pickItem(e)) return;
    if (e.type === 'keydown' && (e.target.closest('a, button') || !isActivate(e))) return;
    const el = e.target.closest('[data-artist]');
    if (el) selectArtist(el.dataset.artist, true);
  };
  body.addEventListener('click', go);
  body.addEventListener('keydown', go);
}
