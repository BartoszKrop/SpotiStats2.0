/*
 * SpotiStats — jedna wyszukiwarka wykonawców, utworów i albumów z całej historii.
 * Przeglądarka: window.SpotiSearch, Node: module.exports (testy samego wyszukiwania).
 */
(function (root) {
  'use strict';

  const A = root.SpotiAnalytics || (typeof require === 'function' ? require('./analytics.js') : null);
  const KINDS = ['artist', 'track', 'album'];

  /** Bez wielkości liter, polskich znaków i interpunkcji: „Dawid Podsiadło” = „dawid podsiadlo”. */
  const fold = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/['’`.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  /** Spis całej historii, od najczęściej słuchanych: { artist: [{ it, name, text }], track, album }. Krokami. */
  function* indexSteps(rows) {
    const out = {};
    for (const kind of KINDS) {
      const items = A.top(rows, kind, { limit: 0 }).filter((it) => it.name);
      yield;
      const list = out[kind] = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i], name = fold(it.name);
        list.push({ it, name, text: kind === 'artist' ? name : `${name} ${fold(it.artist)}` });
        if (i % 2000 === 1999) yield;
      }
    }
    return out;
  }
  function buildIndex(rows) {
    const steps = indexSteps(rows);
    let s = steps.next();
    while (!s.done) s = steps.next();
    return s.value;
  }

  /**
   * Każde słowo zapytania musi wystąpić w nazwie albo u wykonawcy („mata schodki” znajdzie utwór).
   * Najpierw nazwy zaczynające się od zapytania, potem trafienia od początku słowa, na końcu ze środka;
   * w każdej grupie decyduje czas słuchania. Zwraca { artist: [...], track: [...], album: [...] }.
   */
  function find(index, query, { limit = 5 } = {}) {
    const q = fold(query), words = q.split(' ').filter(Boolean);
    const out = {};
    for (const kind of KINDS) {
      const groups = [[], [], [], []];
      if (words.length) {
        for (const e of index[kind]) {
          if (!words.every((w) => e.text.includes(w))) continue;
          const g = e.name === q ? 0 : e.name.startsWith(q) ? 1 : words.every((w) => ` ${e.text}`.includes(` ${w}`)) ? 2 : 3;
          if (groups[g].length < limit) groups[g].push(e.it);
        }
      }
      out[kind] = groups.flat().slice(0, limit);
    }
    return out;
  }

  function create({ rows, nf, esc, artistAvatar, coverAvatar, pick, navPush, navRemove }) {
    const el = document.getElementById('search'), input = document.getElementById('search-input'), body = document.getElementById('search-body');
    const TITLES = { artist: 'Wykonawcy', track: 'Utwory', album: 'Albumy' };
    let index = null, indexRows = null, shown = '', returnFocus = null;
    const levels = {}; // rozwinięte grupy: rodzaj -> true

    const isOpen = () => !el.classList.contains('hidden');
    const cardOpen = () => document.getElementById('artist-sheet').classList.contains('is-open');
    let view = null;

    function row(kind, it) {
      const data = kind === 'artist' ? `data-artist="${esc(it.name)}"` : `data-artist="${esc(it.artist)}" data-item="${kind}" data-key="${encodeURIComponent(it.key)}"`;
      const pic = kind === 'artist' ? artistAvatar(it.name, 'avatar--cover avatar--round') : coverAvatar(kind === 'album' ? it.name : `${it.name} ${it.artist}`, it.artist, kind === 'album' ? it.name : it.album, 'avatar--cover');
      return `<li class="track-row search-row" ${data} tabindex="0" role="button">${pic}
        <span class="track-text"><span class="track-name">${esc(it.name)}</span>${kind === 'artist' ? '' : `<span class="track-sub">${esc(it.artist)}</span>`}</span>
        <span class="track-val">${nf.format(Math.round(it.ms / 60_000))} min</span></li>`;
    }
    function draw() {
      if (indexRows !== rows()) { indexRows = rows(); index = buildIndex(indexRows); }
      const q = input.value.trim();
      if (q !== shown) { shown = q; for (const k of KINDS) delete levels[k]; body.scrollTop = 0; }
      if (!q) {
        body.innerHTML = `<h3 class="sub-title">Najczęściej słuchani</h3><ol class="tracklist">${index.artist.slice(0, 8).map((e) => row('artist', e.it)).join('')}</ol>`;
        return;
      }
      const res = find(index, q, { limit: 31 });
      const html = KINDS.map((kind) => {
        const list = res[kind];
        if (!list.length) return '';
        const n = levels[kind] ? 30 : 4;
        return `<section class="search-group"><h3 class="sub-title">${TITLES[kind]}</h3><ol class="tracklist">${list.slice(0, n).map((it) => row(kind, it)).join('')}</ol>
          ${list.length > 4 ? `<div class="more-wrap"><button type="button" class="more-btn" data-search-more="${kind}">${levels[kind] ? 'Pokaż mniej' : 'Pokaż więcej'}</button></div>` : ''}</section>`;
      }).join('');
      body.innerHTML = html || `<p class="no-data">W Twojej historii nie ma „${esc(q)}”.</p>`;
    }

    function open() {
      if (!rows().length || isOpen()) return;
      returnFocus = document.activeElement;
      input.value = '';
      draw();
      el.classList.remove('hidden');
      document.body.classList.add('search-on');
      input.focus({ preventScroll: true }); // od razu po stuknięciu, inaczej iPhone nie pokaże klawiatury
      requestAnimationFrame(() => el.classList.add('is-open'));
      view = navPush({ kind: 'search', close: hide });
    }
    function hide() {
      view = null;
      el.classList.remove('is-open');
      el.classList.add('hidden');
      document.body.classList.remove('search-on');
      input.blur();
      if (returnFocus && document.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
    }
    const close = () => { if (view) navRemove(view); };

    document.getElementById('btn-search').addEventListener('click', open);
    input.addEventListener('input', draw);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const first = input.value.trim() && body.querySelector('.search-row');
      if (first) first.click(); else input.blur();
    });
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-search-close]')) { close(); return; }
      const more = e.target.closest('[data-search-more]');
      if (more) { levels[more.dataset.searchMore] = !levels[more.dataset.searchMore]; draw(); return; }
      if (e.target.closest('.search-row')) pick(e); // karta otwiera się nad wyszukiwarką, „wstecz” wraca do wyników
    });
    body.addEventListener('keydown', (e) => { if (e.target.closest('.search-row')) pick(e); });
    // Przewijanie wyników chowa klawiaturę, żeby było je widać.
    body.addEventListener('touchmove', () => { if (document.activeElement === input) input.blur(); }, { passive: true });
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !isOpen() && !cardOpen() && !/^(input|textarea|select)$/i.test(e.target.tagName)) { e.preventDefault(); open(); }
    });
    /** Rozgrzewka: spis gotowy zanim ktoś otworzy wyszukiwarkę. */
    function* warm() {
      const all = rows();
      if (indexRows === all) return;
      const built = yield* indexSteps(all);
      if (rows() === all) { indexRows = all; index = built; }
    }

    return { open, warm, refresh: () => { if (isOpen()) draw(); } };
  }

  const API = { fold, buildIndex, find, create };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.SpotiSearch = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
