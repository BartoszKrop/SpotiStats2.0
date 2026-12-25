/*
 * SpotiStats — rysowanie topek na Przeglądzie: utwory jako fale i podium wykonawców.
 * Fala to historia słuchania utworu w wybranym okresie. Kolory fal i podium pochodzą z okładek i zdjęć. Półka z albumami jest w music-ui.js.
 */
(function (root) {
  'use strict';

  const COLORS_KEY = 'ss_kolory_v1';
  const MAX_COLORS = 400;

  /**
   * Fale utworów: Map klucz → n wartości 0–1 (szczyt = 1), kolejne równe odcinki czasu od from do to.
   * Lekko wygładzone, żeby pojedyncze odsłuchy tworzyły falę, a nie igły.
   */
  function waves(rows, keyOf, keys, from, to, n, sortBy) {
    const out = new Map(keys.map((k) => [k, new Array(n).fill(0)]));
    const step = (to - from) / n;
    for (const r of rows) {
      const w = out.get(keyOf(r));
      if (w && r.t >= from && r.t < to) w[Math.min(n - 1, Math.floor((r.t - from) / step))] += sortBy === 'plays' ? 1 : r.ms;
    }
    for (const [k, raw] of out) {
      const soft = raw.map((v, i) => (v * 2 + (raw[i - 1] || 0) + (raw[i + 1] || 0)) / 4);
      const max = Math.max(...soft);
      out.set(k, max > 0 ? soft.map((v) => v / max) : soft);
    }
    return out;
  }
  /** Podpisy pod falą: 5 chwil w równych odstępach, opisanych tak dokładnie, jak pozwala długość okresu. */
  function ticks(from, to) {
    const days = (to - from) / 86_400_000;
    const opt = days <= 2 ? { hour: '2-digit', minute: '2-digit' } : days <= 8 ? { weekday: 'short' } : days <= 190 ? { day: 'numeric', month: 'short' } : days <= 370 ? { month: 'short' } : { month: 'short', year: 'numeric' };
    return [0, 1, 2, 3, 4].map((i) => new Date(from + ((to - 1 - from) * i) / 4).toLocaleString('pl-PL', opt));
  }
  /** Udział każdej pozycji względem najwyższej (0–1). */
  function shares(items, sortBy) {
    const v = (x) => (sortBy === 'plays' ? x.plays : x.ms) || 0;
    const max = Math.max(...items.map(v), 1);
    return items.map((x) => v(x) / max);
  }

  function create({ esc, artistAvatar, coverAvatar, artistUrl, coverUrl, hueOf, listenLink, valueOf, otherValueOf, delta, moreButtons, isPhone, trackKey, sortBy: sortOf, tints, imageColor }) {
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

    // ─────────────────────────────────────────── UTWORY: FALE
    /** Kreski o zaokrąglonych końcach w jednej ścieżce; rozciąga się na szerokość wiersza bez zniekształcania kresek. */
    function wave(values, h, thick) {
      const n = values.length, room = h - thick;
      const d = values.map((v, i) => { const y = Math.max(0.02, v * room); return `M${i + 0.5} ${((h - y) / 2).toFixed(1)}v${y.toFixed(1)}`; }).join('');
      return `<svg class="wave" viewBox="0 0 ${n} ${h}" height="${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" stroke-width="${thick}"/></svg>`;
    }
    /** items = utwory od najdłużej słuchanych; total = ile ich jest razem (do „Pokaż więcej”). */
    function tracks(items, total, prev, sortBy, slice, from, to) {
      const el = $('top-tracks');
      if (!items.length) { el.innerHTML = '<p class="no-data">Brak odsłuchów w tym zakresie.</p>'; return; }
      const end = Math.min(to, Date.now(), ...(slice.length ? [slice[slice.length - 1].t + 86_400_000] : [])); // trwający rok nie kończy się pustką
      const phone = isPhone();
      const shape = waves(slice, trackKey, items.map((x) => x.key), from, end, phone ? 52 : 110, sortBy);
      const attrs = (it) => `data-artist="${esc(it.artist)}" data-item="track" data-key="${encodeURIComponent(it.key)}" tabindex="0" role="button" title="Szczegóły: ${esc(it.name)}"${tint(coverUrl(it.artist, it.album, it.name), `${it.name} ${it.artist}`)}`;
      const cover = (it, cls) => coverAvatar(`${it.name} ${it.artist}`, it.artist, it.album, cls, it.name);
      const link = (it, text) => listenLink('track', { name: it.name, artist: it.artist, album: it.album, uri: it.uri }, { text });
      const first = (it) => `<li class="wave-top" ${attrs(it)}>${cover(it, 'wave-top__img')}
          <div class="wave-top__text"><span class="wave-top__name">1. ${esc(it.name)}</span><span class="wave-top__artist">${esc(it.artist)}</span>
            <span class="wave-top__val"><b>${valueOf(it)}</b> <span>${otherValueOf(it)}</span> ${delta(prev, it, 0)}</span>${link(it, true)}</div>
          <div class="wave-top__wave">${wave(shape.get(it.key), 84, phone ? 3.6 : 4.5)}<div class="wave-axis" aria-hidden="true">${ticks(from, end).map((t) => `<span>${esc(t)}</span>`).join('')}</div></div></li>`;
      const row = (it, i) => `<li class="wave-row" ${attrs(it)}>${cover(it, 'wave-row__img')}
          <div class="wave-row__main"><div class="wave-row__line"><span class="wave-row__name">${i + 1}. ${esc(it.name)} <small>${esc(it.artist)}</small></span>${delta(prev, it, i)}<span class="wave-row__val" title="${otherValueOf(it)}">${valueOf(it)}</span></div>${wave(shape.get(it.key), 32, phone ? 3 : 4)}</div>${link(it, false)}</li>`;
      el.innerHTML = `<ol class="wave-list">${items.map((it, i) => (i ? row(it, i) : first(it))).join('')}</ol>${moreButtons('top-track', total)}`;
      loadColors(el);
    }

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

    // ─────────────────────────────────────────── „?” PRZY NAGŁÓWKU: CO WIDAĆ NA LIŚCIE
    const HELP = {
      artists: (what) => [['Obwódka kółka', `ile ${what} ma wykonawca w porównaniu z nr 1. Pełna to tyle co nr 1, a do połowy to dwa razy mniej.`], ['▲ ▼', 'o ile miejsc awans albo spadek względem poprzedniego, równie długiego okresu.']],
      tracks: (what) => [['Fala', 'kiedy słuchałeś utworu. Z lewej początek okresu, z prawej koniec, a wyższa kreska to więcej słuchania.'], ['Skala', `każda fala ma własną, więc utwory porównuj po liczbie ${what}.`], ['▲ ▼', 'o ile miejsc awans albo spadek względem poprzedniego, równie długiego okresu.']],
      albums: (what) => [['Grzbiet płyty', `im grubszy na swojej półce, tym więcej ${what}.`], ['Dotknięcie', 'wysuwa płytę, a dotknięcie okładki otwiera szczegóły albumu.']]
    };
    const btn = $('top-help'), tip = $('top-tip');
    function closeHelp() { tip.classList.add('hidden'); btn.setAttribute('aria-expanded', 'false'); }
    btn.addEventListener('click', () => {
      if (!tip.classList.contains('hidden')) { closeHelp(); return; }
      tip.innerHTML = HELP[$('sec-top').dataset.tab](sortOf() === 'plays' ? 'odtworzeń' : 'minut').map(([name, text]) => `<p><b>${name}</b> ${text}</p>`).join('');
      tip.classList.remove('hidden');
      btn.setAttribute('aria-expanded', 'true');
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('#top-help, #top-tip')) closeHelp(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeHelp(); });

    return { tracks, artists };
  }

  const API = { create, waves, ticks, shares };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.SpotiTopUi = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
