/*
 * SpotiStats — rysowanie topek na Przeglądzie: utwory jako kasety w stojaku i podium wykonawców.
 * Kolory kaset i podium pochodzą z okładek i zdjęć. Półka z albumami jest w music-ui.js.
 */
(function (root) {
  'use strict';

  const VIEW_KEY = 'ss_utwory_widok';
  const COLORS_KEY = 'ss_kolory_v1';
  const MAX_COLORS = 400;

  /** Promień nawiniętej taśmy: jej pole (nie promień) odpowiada udziałowi 0–1. */
  function reelRadius(share, hub = 13, full = 36) {
    const f = Math.min(1, Math.max(0, share || 0));
    return Math.sqrt(hub * hub + f * (full * full - hub * hub));
  }
  /** Udział każdej pozycji względem najwyższej (0–1). */
  function shares(items, sortBy) {
    const v = (x) => (sortBy === 'plays' ? x.plays : x.ms) || 0;
    const max = Math.max(...items.map(v), 1);
    return items.map((x) => v(x) / max);
  }

  function create({ nf, esc, artistAvatar, coverAvatar, artistUrl, coverUrl, hueOf, listenLink, valueOf, otherValueOf, delta, moreButtons, isPhone, tints, imageColor, reduceMotion }) {
    const $ = (id) => document.getElementById(id);

    // ─────────────────────────────────────────── KOLORY Z OBRAZKÓW
    // Zapamiętane na urządzeniu, żeby przy następnym wejściu nic nie zmieniało koloru na oczach.
    try { for (const [url, c] of JSON.parse(localStorage.getItem(COLORS_KEY) || '[]')) if (!tints.has(url)) tints.set(url, c); } catch { /* bez pamięci */ }
    const asked = new Set();
    let saveTimer = 0;
    const saveColors = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { try { localStorage.setItem(COLORS_KEY, JSON.stringify([...tints].slice(-MAX_COLORS))); } catch { /* pełny magazyn — trudno */ } }, 1000);
    };
    const vars = (c) => `--th:${c.h};--ts:${Math.round(c.s * 100)}%;--tl:${Math.round(c.l * 100)}%`;
    /** Atrybuty elementu w kolorze obrazka; zanim kolor jest znany (albo bez obrazka) — w kolorze z nazwy. */
    function tint(url, name, more = '') {
      const c = (url && tints.get(url)) || { h: hueOf(name), s: 0.42, l: 0.3 };
      return `${url ? ` data-tint="${esc(url)}"` : ''} style="${vars(c)}${more ? `;${more}` : ''}"`;
    }
    function loadColors(box) {
      const urls = new Set([...box.querySelectorAll('[data-tint]')].map((el) => el.dataset.tint));
      for (const url of urls) {
        if (tints.has(url) || asked.has(url)) continue;
        asked.add(url);
        imageColor(url).then((c) => {
          if (!c) return;
          tints.set(url, c);
          saveColors();
          document.querySelectorAll('[data-tint]').forEach((el) => {
            if (el.dataset.tint !== url) return;
            el.style.setProperty('--th', c.h);
            el.style.setProperty('--ts', `${Math.round(c.s * 100)}%`);
            el.style.setProperty('--tl', `${Math.round(c.l * 100)}%`);
          });
        });
      }
    }

    // ─────────────────────────────────────────── UTWORY: STOJAK Z KASETAMI
    let view = 'tapes', picked = null, last = null;
    try { view = localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'tapes'; } catch { /* bez pamięci */ }

    const reel = (x, share) => `<circle class="cass__wound" cx="${x}" cy="28" r="${reelRadius(share).toFixed(1)}"/>
      <g class="cass__hub"><circle cx="${x}" cy="28" r="11"/>${[0, 60, 120, 180, 240, 300].map((a) => `<rect x="${x - 1.4}" y="18.5" width="2.8" height="5" rx="0.8" transform="rotate(${a} ${x} 28)"/>`).join('')}</g>`;

    function cassette(it, i, share, prev) {
      const url = coverUrl(it.artist, it.album);
      return `<div class="cass-wrap" data-artist="${esc(it.artist)}" data-item="track" data-key="${encodeURIComponent(it.key)}" tabindex="0" role="button" aria-label="${esc(`Otwórz: ${it.name}, ${it.artist}`)}"${tint(url, `${it.name} ${it.artist}`)}>
          <div class="cass"><i></i><i></i><i></i><i></i>
            <div class="cass__label">
              <div class="cass__paper"><b>${i + 1}</b><span><span class="cass__name">${esc(it.name)}</span><span class="cass__artist">${esc(it.artist)}</span></span></div>
              <div class="cass__art">${url ? `<img src="${esc(url)}" alt="" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()" />` : ''}
                <svg viewBox="0 0 200 56" aria-hidden="true"><defs><clipPath id="cass-window"><rect width="200" height="56" rx="10"/></clipPath></defs>
                  <g clip-path="url(#cass-window)"><rect class="cass__window" width="200" height="56"/>${reel(52, share)}${reel(148, 1 - share)}</g></svg></div>
            </div>
            <div class="cass__foot"></div>
          </div>
          <div class="cass-info"><span><b>${valueOf(it)}</b><small>${otherValueOf(it)}</small>${delta(prev, it, i)}</span>
            ${listenLink('track', { name: it.name, artist: it.artist, album: it.album, uri: it.uri }, { text: true })}</div>
        </div>`;
    }
    function spine(it, i, share, prev, on) {
      return `<button type="button" class="tape${on ? ' is-on' : ''}" data-tape="${encodeURIComponent(it.key)}"${on ? ' aria-current="true"' : ''}${tint(coverUrl(it.artist, it.album), `${it.name} ${it.artist}`, `--p:${(share * 100).toFixed(1)}%;--dip:${(i * 7) % 4}`)} aria-label="${esc(`Wysuń kasetę ${i + 1}: ${it.name}, ${it.artist}, ${valueOf(it)}`)}">
          ${coverAvatar(`${it.name} ${it.artist}`, it.artist, it.album, 'tape__img')}
          <span class="tape__n">${i + 1}</span>
          <span class="tape__text"><span class="tape__name">${esc(it.name)}</span><span class="tape__artist">${esc(it.artist)}</span></span>
          <span class="tape__val">${valueOf(it)}${delta(prev, it, i)}</span></button>`;
    }
    /** items = utwory od najdłużej słuchanych; total = ile ich jest razem (do „Pokaż więcej”). */
    function tapes(items, total, prev, sortBy) {
      last = [items, total, prev, sortBy];
      document.querySelectorAll('[data-tracks-view]').forEach((b) => { const on = b.dataset.tracksView === view; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); });
      $('sec-top').dataset.tracks = view;
      const el = $('tape-rack');
      if (!items.length) { el.innerHTML = '<p class="no-data">Brak odsłuchów w tym zakresie.</p>'; return; }
      const at = Math.max(0, items.findIndex((x) => x.key === picked));
      picked = items[at].key;
      const part = shares(items, sortBy);
      const inline = isPhone(); // na telefonie kaseta wysuwa się na swoim miejscu, na komputerze leży obok stojaka
      const out = cassette(items[at], at, part[at], prev);
      el.innerHTML = `<div class="tapes">${inline ? '' : `<div class="tapes__deck">${out}</div>`}
          <ol class="tapes__rack">${items.map((it, i) => `<li>${inline && i === at ? out : spine(it, i, part[i], prev, i === at)}</li>`).join('')}</ol></div>${moreButtons('tapes', total)}`;
      loadColors(el);
    }
    $('sec-top').addEventListener('click', (e) => {
      const v = e.target.closest('[data-tracks-view]');
      if (v) {
        view = v.dataset.tracksView;
        try { localStorage.setItem(VIEW_KEY, view); } catch { /* bez pamięci */ }
        tapes(...last);
        return;
      }
      const s = e.target.closest('[data-tape]');
      if (!s) return;
      const top = s.getBoundingClientRect().top;
      picked = decodeURIComponent(s.dataset.tape);
      tapes(...last);
      const out = $('tape-rack').querySelector('.cass-wrap');
      if (!reduceMotion()) out.classList.add('is-out');
      if (isPhone()) window.scrollBy({ top: out.getBoundingClientRect().top - top, behavior: 'instant' }); // poprzednia kaseta się chowa, a dotknięta zostaje pod palcem
      out.focus({ preventScroll: true });
    });

    // ─────────────────────────────────────────── WYKONAWCY: PODIUM
    function artists(items, prev, sortBy) {
      const el = $('top-artists');
      if (!items.length) { el.innerHTML = '<p class="no-data">Brak odsłuchów w tym zakresie.</p>'; return; }
      const part = shares(items, sortBy);
      const attrs = (it, i) => `data-artist="${esc(it.name)}" tabindex="0" role="button" title="Pokaż wykres: ${esc(it.name)}"${tint(artistUrl(it.name), it.name, `--p:${(part[i] * 100).toFixed(1)}%`)}`;
      const ring = (it) => `<span class="ring">${artistAvatar(it.name, 'avatar--lg')}</span>`;
      const star = (it, i) => `<div class="star star--${i + 1}" ${attrs(it, i)}>${ring(it)}
          <span class="star__step"><span class="star__n">${i + 1}${delta(prev, it, i)}</span><span class="star__name">${esc(it.name)}</span><span class="star__sub">${valueOf(it)}</span></span></div>`;
      const card = (it, i) => `<div class="artist-card" ${attrs(it, i)}>${ring(it)}
          <span class="artist-card__name"><span class="artist-card__rank">${i + 1}.</span> ${esc(it.name)}</span>
          <span class="artist-card__sub">${valueOf(it)} ${delta(prev, it, i)}</span></div>`;
      el.innerHTML = `<div class="podium">${items.slice(0, 3).map(star).join('')}</div>
        <div class="artist-grid">${items.slice(3).map((it, i) => card(it, i + 3)).join('')}</div>`;
      loadColors(el);
    }

    return { tapes, artists };
  }

  const API = { create, reelRadius, shares };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.SpotiTopUi = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
