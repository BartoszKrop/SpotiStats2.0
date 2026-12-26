/*
 * SpotiStats — Podpięcie zdarzeń: przełączniki, listy, klawiatura, wykresy.
 * Najważniejsze: wire, wireInteractive, switchRender.
 */
'use strict';

// ─── INTERAKCJE: legendy, porównanie, słupki
/** Przeliczenie z krótkim przygaszeniem treści — zmiana okresu/sortowania wygląda płynnie, nie „skacze”. */
function switchRender() {
  const box = document.getElementById('state-data');
  if (reduceMotion()) { render(); return; }
  box.classList.add('is-switching');
  requestAnimationFrame(() => setTimeout(() => {
    render();
    requestAnimationFrame(() => box.classList.remove('is-switching'));
  }, 60));
}
function wireInteractive() {
  wireLegendHighlight('top-legend', 'top-chart');
  wireLegendHighlight('artist-body', 'artist-chart');

  const body = document.getElementById('artist-body');
  body.addEventListener('click', (e) => {
    if (pickItem(e)) return;
    if (e.target.closest('[data-artist-more]')) { state.artistMore = !state.artistMore; rerenderArtist(); return; }
    const add = e.target.closest('[data-add]');
    if (add) { addCompare(add.dataset.add); return; }
    const b = e.target.closest('.legend-item');
    if (!b) return;
    const name = b.dataset.name;
    if (e.target.closest('[data-remove]')) {
      state.compare = state.compare.filter((n) => n !== name);
      state.compareHidden.delete(name);
    } else if (state.compareHidden.has(name)) state.compareHidden.delete(name);
    else state.compareHidden.add(name);
    rerenderArtist();
  });

  // Słupki „Kiedy słuchasz”: najechanie / dotknięcie pokazuje wartość pod wykresem.
  const pick = (box, out, kind) => (e) => {
    const bar = e.target.closest('.bar');
    if (!bar || !whenData) return;
    const i = Number(bar.dataset.i);
    const { r, hh, totalH, share } = whenData;
    box.querySelectorAll('.bar.is-sel').forEach((b) => b.classList.remove('is-sel'));
    bar.classList.add('is-sel');
    const v = kind === 'h' ? r.hours[i] : r.days[i];
    const label = kind === 'h' ? hh(i) : DAY_NAMES[i];
    out.innerHTML = `<b>${label}</b> · ${nf.format(minutes(v))} min${share(v, totalH)}`;
  };
  for (const [id, kind] of [['when-hours', 'h'], ['when-days', 'd']]) {
    const box = document.getElementById(id);
    const out = document.getElementById(`${id}-out`);
    box.addEventListener('pointerover', pick(box, out, kind));
    box.addEventListener('click', pick(box, out, kind));
  }
}

// ─── ZDARZENIA
function wire() {
  const dropZone = document.getElementById('drop-zone');
  const input = document.getElementById('import-files');
  input.addEventListener('change', (e) => { handleImport(e.target.files); e.target.value = ''; });
  dropZone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('drag-over'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', (e) => { e.preventDefault(); dropZone.classList.remove('drag-over'); handleImport(e.dataTransfer.files); });

  document.getElementById('reimport-files').addEventListener('change', (e) => { closeDialog('data-panel'); handleImport(e.target.files); e.target.value = ''; });

  document.getElementById('btn-clear-data').addEventListener('click', async () => {
    if (!confirm('Usunąć wczytaną historię z tej przeglądarki?')) return;
    try { await clearData(state.slot); } catch { /* ignoruj */ }
    closeDialog('data-panel');
    state.meta = null;
    setData([], null);
  });

  document.getElementById('btn-load-demo').addEventListener('click', () => {
    const rows = demoRows();
    state.artist = '';
    setData(rows, { demo: true, usedFiles: ['dane przykładowe'] });
  });

  document.getElementById('range-pills').addEventListener('click', (e) => {
    const pill = e.target.closest('button.chip');
    if (pill && pill.dataset.range === 'custom') { openRange(); return; }
    if (!pill || pill.dataset.range === state.range) return;
    state.range = pill.dataset.range;
    savePrefs();
    // Najpierw podświetl wybrany okres (natychmiastowa reakcja), potem przelicz resztę.
    syncRangeChips();
    switchRender();
  });

  document.querySelectorAll('.sort-group').forEach((g) => g.addEventListener('click', (e) => {
    const pill = e.target.closest('button[data-sort]');
    if (!pill || pill.dataset.sort === state.sortBy) return;
    state.sortBy = pill.dataset.sort;
    savePrefs();
    document.querySelectorAll('.sort-group button').forEach((p) => p.classList.toggle('is-active', p.dataset.sort === state.sortBy));
    switchRender();
  }));
  document.getElementById('ta-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    state.taTab = b.dataset.tab;
    savePrefs();
    syncSeg('ta-tabs', 'tab', state.taTab);
    document.getElementById('sec-top').dataset.tab = state.taTab;
  });

  document.getElementById('top-kind').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.topKind = b.dataset.kind;
    savePrefs();
    render();
  });
  document.getElementById('top-mode').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]');
    if (!b || b.dataset.mode === state.topMode) return;
    state.topMode = b.dataset.mode;
    savePrefs();
    redrawTrend();
  });
  document.getElementById('top-smooth').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-smooth]');
    if (!b || b.dataset.smooth === state.topSmooth) return;
    state.topSmooth = b.dataset.smooth;
    savePrefs();
    redrawTrend();
  });
  document.getElementById('top-window').addEventListener('input', (e) => {
    state.topWindow = Number(e.target.value);
    savePrefs();
    redrawTrend();
  });
  document.getElementById('time-view').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (!b || b.dataset.view === state.timeView) return;
    state.timeView = b.dataset.view;
    savePrefs();
    const { from, to } = currentBounds();
    renderTime(sliceOf(state.rows, from, to), from, to);
  });
  const gear = document.getElementById('trend-gear');
  const pop = document.getElementById('trend-settings');
  const setPop = (open) => { pop.classList.toggle('hidden', !open); gear.setAttribute('aria-expanded', String(open)); };
  gear.addEventListener('click', (e) => { e.stopPropagation(); setPop(pop.classList.contains('hidden')); });
  document.addEventListener('click', (e) => { if (!pop.classList.contains('hidden') && !pop.contains(e.target)) setPop(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setPop(false); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-open-days]')) return;
    goTab('habits');
    const sec = document.getElementById('sec-cal');
    if (!sec.classList.contains('hidden')) sec.scrollIntoView({ block: 'start', behavior: 'instant' });
  });
  document.getElementById('recent-more').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-more-recent]');
    if (!b) return;
    const less = b.dataset.moreRecent === 'less';
    const shown = document.querySelectorAll('#recent-list li').length;
    state.recentCount = less ? 0 : shown < 10 ? 10 : shown + 25;
    resizeList(document.getElementById('sec-recent'), renderRecent, less);
  });
  document.getElementById('top-unit').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    state.topUnit = b.dataset.unit;
    render();
  });
  document.getElementById('top-legend').addEventListener('click', (e) => {
    const b = e.target.closest('.legend-item');
    if (!b) return;
    const key = b.dataset.key;
    if (state.visible.has(key)) state.visible.delete(key);
    else if (state.visible.size < MAX_VISIBLE) state.visible.set(key, freeColor());
    else return;
    const { from, to } = currentBounds();
    renderTopChart(sliceOf(state.rows, from, to), from, to);
  });

  const onArtistPick = (e) => {
    if (pickItem(e)) return;
    const el = e.target.closest('[data-artist]');
    if (el) selectArtist(el.dataset.artist, true);
  };
  for (const id of ['top-artists', 'top-tracks', 'top-albums', 'recent-list']) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.addEventListener('click', onArtistPick);
    el.addEventListener('keydown', (e) => {
      if (e.target.closest('a, button') || !isActivate(e)) return; // przyciski i linki działają same
      e.preventDefault(); // inaczej ten sam Enter „kliknie” przycisk zamykania w otwartej karcie
      onArtistPick(e);
    });
  }

  document.getElementById('state-data').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-list]');
    if (!b) return;
    const { list, dir } = b.dataset;
    state.listLevel[list] = dir === 'less' ? 0 : listLevel(list) + 1;
    const renderers = { records: renderRecords, discover: renderDiscover, obsess: renderObsess, forgot: renderObsess, skip: renderHabits, compare: renderCompare, kept: renderKept, gone: renderKept, gaps: renderGaps, alwhole: renderAlbums, alfew: renderAlbums, trips: renderTrips, swatA: renderFriend, swatB: renderFriend, first: renderFriend, frA: renderFriend, frT: renderFriend, genres: () => musicUi.genres(), sesLong: () => musicUi.sessions(), sesStart: () => musicUi.sessions() };
    const rerender = renderers[list] || (() => {
      const { from, to } = currentBounds();
      renderTops(sliceOf(state.rows, from, to));
    });
    resizeList(b.closest('.section'), () => rerender(), dir === 'less');
  });

  document.getElementById('discover-kind').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.discoverKind = b.dataset.kind;
    state.listLevel.discover = 0;
    renderDiscover();
  });
  document.getElementById('discover-body').addEventListener('click', (e) => {
    if (pickItem(e)) return;
    const el = e.target.closest('[data-artist]');
    if (el) selectArtist(el.dataset.artist, true);
  });
  document.getElementById('discover-body').addEventListener('keydown', (e) => { if (!e.target.closest('a, button') && isActivate(e)) pickRow(e); });
  const pickRow = (e) => {
    if (pickItem(e)) return;
    const el = e.target.closest('[data-artist]');
    if (el) selectArtist(el.dataset.artist, true);
  };
  document.getElementById('sec-obsess').addEventListener('click', pickRow);
  document.getElementById('sec-habits').addEventListener('click', (e) => {
    const seg = e.target.closest('[data-skip-kind]');
    if (seg) { state.skipKind = seg.dataset.skipKind; state.listLevel.skip = 0; renderHabits(); return; }
    pickRow(e);
  });
  document.getElementById('sec-kept').addEventListener('click', (e) => {
    const y = e.target.closest('[data-kept-year]');
    if (y) { state.keptYear = Number(y.dataset.keptYear); state.listLevel.kept = state.listLevel.gone = 0; renderKept(); return; }
    pickRow(e);
  });
  document.getElementById('sec-gaps').addEventListener('click', (e) => { if (e.target.closest('[data-gaps-retry]')) { gaps.rows = null; renderGaps(); } });
  for (const id of ['sec-albums', 'sec-trips', 'sec-genres', 'sec-decades', 'sec-sessions', 'album-shelf']) document.getElementById(id).addEventListener('click', pickRow);
  for (const id of ['sec-obsess', 'sec-habits', 'sec-kept', 'sec-albums', 'sec-trips', 'sec-genres', 'sec-decades', 'sec-sessions']) {
    document.getElementById(id).addEventListener('keydown', (e) => { if (e.target.closest('.track-row') && !e.target.closest('a, button') && isActivate(e)) pickRow(e); });
  }
  document.getElementById('records-kind').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.recordsKind = b.dataset.kind;
    savePrefs();
    renderRecords();
  });
  document.getElementById('records-body').addEventListener('click', (e) => {
    if (pickItem(e)) return;
    const el = e.target.closest('[data-artist]');
    if (el) selectArtist(el.dataset.artist, true);
  });


  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-logout]')) { logout(); return; }
    const b = e.target.closest('[data-login]');
    if (b) login(Number(b.dataset.login));
  });

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Skopiowano ✓'; } catch { /* ignoruj */ }
  });

  wireCombo();

  document.getElementById('artist-span').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.artistSpan = b.dataset.span;
    savePrefs();
    const { from, to } = currentBounds();
    renderArtist(from, to);
  });
  document.getElementById('artist-unit').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    state.artistUnit = b.dataset.unit;
    const { from, to } = currentBounds();
    renderArtist(from, to);
  });

  // Przerysowanie tylko przy zmianie szerokości. Na telefonie chowanie paska adresu przy przewijaniu
  // zmienia wysokość okna — przeliczanie wtedy całej strony powodowało szarpanie.
  let resizeTimer;
  let lastWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (state.rows.length) render(); }, 150);
  });

  document.getElementById('live-banner').addEventListener('click', (e) => {
    if (e.target.closest('[data-dismiss-msg]')) setCloudMsg('');
  });
  wireMenu();
  wireOrder();
  wireSheet();
  wireProfile();
  wireRange();
  wireItem();
  wireShare();
  wireFriend();
  wireCompare();
  wireInteractive();
}

/** Bez przypadkowego przybliżania: szczypanie i podwójne stuknięcie (iOS ignoruje user-scalable=no). */
function blockZoom() {
  const stop = (e) => e.preventDefault();
  document.addEventListener('gesturestart', stop, { passive: false });
  document.addEventListener('gesturechange', stop, { passive: false });
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || (e.scale && e.scale !== 1)) e.preventDefault(); }, { passive: false });
  // Podwójne stuknięcie blokuje CSS: touch-action: manipulation.
}
