/*
 * SpotiStats — rysowanie: półka z albumami (Topki), „Gatunki”, „Z jakich lat jest Twoja muzyka”, „Sesje słuchania”
 * i wspólne pole ze znajomym. Liczby przygotowują music.js i analytics.js.
 */
(function (root) {
  'use strict';

  const M = root.SpotiMusic, A = root.SpotiAnalytics;
  const VIEW_KEY = 'ss_albumy_widok';

  function create({ nf, esc, artistAvatar, coverAvatar, coverUrl, hueOf, listenLink, stat, fmtDate, listLimit, moreButtons, plural, info, allRows, reduceMotion }) {
    const minutes = (ms) => Math.round(ms / 60_000);
    const mins = (ms) => `${nf.format(minutes(ms))} min`;
    const pct = (x) => (x > 0 && x < 0.01 ? '<1%' : `${Math.round(x * 100)}%`);
    const $ = (id) => document.getElementById(id);
    const memo = (make) => { const c = new WeakMap(); return (rows) => { let e = c.get(rows); if (!e || e.info !== info()) c.set(rows, (e = { info: info(), v: make(rows) })); return e.v; }; };
    const ready = () => Object.keys(info().albumy).length > 0;
    const WAIT = '<p class="no-data">Automat właśnie zbiera te dane. Pojawią się tu w ciągu kilku godzin.</p>';
    const coverage = (known, what) => (known < 0.97 ? `<p class="hint">${what} znamy dla ${pct(known)} minut z tego okresu.</p>` : '');

    // ─────────────────────────────────────────── PÓŁKA Z ALBUMAMI
    let view = 'shelf', picked = null, shelfItems = [], shelfValue = null;
    try { view = localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'shelf'; } catch { /* bez pamięci */ }
    const phone = () => window.matchMedia('(max-width: 900px)').matches;

    function spine(it, weight, i) {
      const url = coverUrl(it.artist, it.name);
      return `<button type="button" class="spine${url ? ' has-img' : ''}" data-spine="${encodeURIComponent(it.key)}" style="--w:${weight.toFixed(2)};--dip:${(i * 7) % 4};--h:${hueOf(it.name)}" title="${esc(it.name)}" aria-label="${esc(`${it.name}, ${it.artist}`)}">${url ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()" />` : ''}<span>${esc(it.name)}</span></button>`;
    }
    /** items = albumy od najdłużej słuchanych; grubość grzbietu rośnie z minutami (albo odtworzeniami). */
    function shelf(items, valueOf, sortBy) {
      shelfItems = items; shelfValue = { valueOf, sortBy };
      document.querySelectorAll('[data-albums-view]').forEach((b) => { const on = b.dataset.albumsView === view; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); });
      $('sec-top').dataset.albums = view;
      const el = $('album-shelf');
      if (!items.length) { el.innerHTML = '<p class="no-data">Brak odsłuchów w tym zakresie.</p>'; return; }
      if (!items.some((x) => x.key === picked)) picked = items[0].key;
      const rows = phone() ? [items.slice(0, 6), items.slice(6, 16)] : [items.slice(0, 22)];
      el.innerHTML = rows.filter((r) => r.length).map((r) => {
        const v = (x) => (sortBy === 'plays' ? x.plays : x.ms);
        const max = Math.max(...r.map(v), 1);
        return `<div class="shelf">${r.map((it, i) => (it.key === picked
          ? `<button type="button" class="sleeve" data-artist="${esc(it.artist)}" data-item="album" data-key="${encodeURIComponent(it.key)}" aria-label="${esc(`Otwórz: ${it.name}, ${it.artist}`)}">${coverAvatar(it.name, it.artist, it.name, 'sleeve__img')}
              <span class="sleeve__name">${items.indexOf(it) + 1}. ${esc(it.name)}</span><span class="sleeve__sub">${esc(it.artist)}</span><span class="sleeve__sub">${valueOf(it)}</span></button>`
          : spine(it, 0.35 + 0.65 * (v(it) / max), i))).join('')}</div>`;
      }).join('');
    }
    $('sec-top').addEventListener('click', (e) => {
      const v = e.target.closest('[data-albums-view]');
      if (v) {
        view = v.dataset.albumsView;
        try { localStorage.setItem(VIEW_KEY, view); } catch { /* bez pamięci */ }
        shelf(shelfItems, shelfValue.valueOf, shelfValue.sortBy);
        return;
      }
      const s = e.target.closest('[data-spine]');
      if (!s) return;
      picked = decodeURIComponent(s.dataset.spine);
      shelf(shelfItems, shelfValue.valueOf, shelfValue.sortBy);
      const out = $('album-shelf').querySelector('.sleeve');
      if (out) { if (!reduceMotion()) out.classList.add('is-out'); out.focus({ preventScroll: true }); }
    });

    // ─────────────────────────────────────────── GATUNKI
    const genresOf = memo((rows) => M.genres(rows, info(), allRows()));
    let genreRows = null;
    function genres(slice) {
      if (slice) genreRows = slice;
      const el = $('genres-body');
      if (!ready()) { el.innerHTML = WAIT; return; }
      const g = genresOf(genreRows);
      if (!g.list.length) { el.innerHTML = '<p class="no-data">Brak gatunków dla muzyki z tego okresu.</p>'; return; }
      const open = new Set([...el.querySelectorAll('details[open]')].map((d) => d.dataset.genre));
      const max = g.list[0].share;
      const artist = (a, i) => `<li class="track-row" data-artist="${esc(a.name)}" tabindex="0" role="button"><span class="track-rank">${i + 1}</span>${artistAvatar(a.name, 'avatar--cover avatar--round')}
        <span class="track-text"><span class="track-name">${esc(a.name)}</span></span><span class="track-val">${mins(a.ms)}</span></li>`;
      el.innerHTML = `<div class="genres">${g.list.slice(0, listLimit('genres')).map((x, i) => `<details class="genre${i ? '' : ' is-top'}" data-genre="${esc(x.name)}"${open.has(x.name) ? ' open' : ''}><summary>
          <span class="genre__name">${esc(x.name)}</span><span class="genre__val"><b>${pct(x.share)}</b> ${mins(x.ms)}</span>
          <span class="genre__bar" aria-hidden="true"><i style="width:${Math.max(1, (x.share / max) * 100).toFixed(1)}%"></i></span></summary>
          <ol class="tracklist">${x.artists.slice(0, 5).map(artist).join('')}</ol></details>`).join('')}</div>${moreButtons('genres', g.list.length)}${coverage(g.known, 'Gatunek')}`;
    }

    // ─────────────────────────────────────────── DEKADY
    const decadesOf = memo((rows) => M.decades(rows, info()));
    let decadeRows = null, decade = null;
    function decades(slice) {
      if (slice) decadeRows = slice;
      const el = $('decades-body');
      if (!ready()) { el.innerHTML = WAIT; return; }
      const d = decadesOf(decadeRows);
      if (!d.list.length) { el.innerHTML = '<p class="no-data">Nie znamy lat wydania muzyki z tego okresu.</p>'; return; }
      const best = d.list.reduce((a, b) => (b.ms > a.ms ? b : a));
      const cur = d.list.find((x) => x.decade === decade && x.ms) || best;
      const label = (y) => (y >= 2000 ? String(y) : `’${String(y).slice(2)}`);
      const full = (y) => `lata ${y}–${y + 9}`;
      el.innerHTML = `<p class="habits-big">Połowa Twojej muzyki jest z <b>${d.median}</b> roku lub nowsza <small>najstarsza z ${d.oldest}</small></p>
        <div class="decades" role="group" aria-label="Dekada wydania">${d.list.map((x) => `<button type="button" data-decade="${x.decade}" class="${x === best ? 'is-peak ' : ''}${x === cur ? 'is-active' : ''}" aria-pressed="${x === cur}" aria-label="${full(x.decade)}: ${pct(x.share)}"${x.ms ? '' : ' disabled'}>
          <span class="decades__val">${x.ms ? pct(x.share) : ''}</span><span class="decades__bar"><i style="height:${x.ms ? Math.max(2, (x.share / best.share) * 100).toFixed(1) : 0}%"></i></span><span class="decades__label">${label(x.decade)}</span></button>`).join('')}</div>
        <h3 class="sub-title">Najwięcej z lat ${cur.decade}–${cur.decade + 9}</h3>
        <ol class="tracklist">${cur.albums.map((a, i) => `<li class="track-row" data-artist="${esc(a.artist)}" data-item="album" data-key="${encodeURIComponent(a.key)}" tabindex="0" role="button"><span class="track-rank">${i + 1}</span>${coverAvatar(a.name, a.artist, a.name, 'avatar--cover')}
          <span class="track-text"><span class="track-name">${esc(a.name)}</span><span class="track-sub">${esc(a.artist)} · ${a.year}</span></span><span class="track-val">${mins(a.ms)}</span></li>`).join('')}</ol>${coverage(d.known, 'Rok wydania')}`;
    }
    $('decades-body').addEventListener('click', (e) => {
      const b = e.target.closest('[data-decade]');
      if (b) { decade = Number(b.dataset.decade); decades(); }
    });

    // ─────────────────────────────────────────── SESJE
    const sessionsOf = memo((rows) => M.sessions(rows));
    let sessionRows = null;
    const span = (ms) => { const m = minutes(ms); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} godz.${m % 60 ? ` ${m % 60} min` : ''}`; };
    const hour = (t) => new Date(t).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
    function sessions(slice) {
      if (slice) sessionRows = slice;
      const el = $('sessions-body');
      const s = sessionsOf(sessionRows);
      if (!s.count) { el.innerHTML = '<p class="no-data">W tym okresie nie było dłuższego ciągu słuchania.</p>'; return; }
      const long = (x, i) => `<li class="track-row" data-artist="${esc(x.artist)}" tabindex="0" role="button"><span class="track-rank">${i + 1}</span>${artistAvatar(x.artist, 'avatar--cover avatar--round')}
        <span class="track-text"><span class="track-name">${fmtDate(x.from)}</span><span class="track-sub">${hour(x.from)}–${hour(x.to)} · ${esc(x.artist)}</span></span><span class="track-val">${span(x.ms)} <small>${nf.format(x.plays)} odtw.</small></span></li>`;
      const start = (x, i) => `<li class="track-row" data-artist="${esc(x.artist)}" data-item="track" data-key="${encodeURIComponent(x.key)}" tabindex="0" role="button"><span class="track-rank">${i + 1}</span>${coverAvatar(`${x.name} ${x.artist}`, x.artist, x.album, 'avatar--cover')}
        <span class="track-text"><span class="track-name">${esc(x.name)}</span><span class="track-sub">${esc(x.artist)}</span></span><span class="track-val">${nf.format(x.times)} razy</span></li>`;
      const col = (title, list, id, make, empty) => `<div><h3 class="sub-title">${title}</h3>${list.length ? `<ol class="tracklist">${list.slice(0, listLimit(id)).map(make).join('')}</ol>${moreButtons(id, list.length)}` : `<p class="no-data">${empty}</p>`}</div>`;
      el.innerHTML = `<dl class="stats stats--sessions">${stat('Najdłuższa', span(s.longest[0].ms), fmtDate(s.longest[0].from))}${stat('Zwykle', span(s.medianMs), 'na sesję')}${stat(plural(s.count, 'Sesja', 'Sesje', 'Sesji'), nf.format(s.count), 'w tym okresie')}</dl>
        <div class="duo">${col('Najdłuższe ciągi', s.longest, 'sesLong', long, '')}${col('Od czego zaczynasz', s.starts, 'sesStart', start, 'Żaden utwór nie otwierał sesji dwa razy.')}</div>`;
    }

    // ─────────────────────────────────────────── WSPÓLNE POLE ZE ZNAJOMYM
    function venn(mine, other, meName, frName) {
      const v = M.venn(mine, other);
      const spot = (name, x, y, size) => `<span class="venn__a" data-artist="${esc(name)}" tabindex="0" role="button" style="--x:${x}%;--y:${y}%;--s:${size}px">${artistAvatar(name, 'avatar--round')}<span>${esc(name)}</span></span>`;
      const put = (list, places) => list.map((a, i) => spot(a.name, ...places[i])).join('');
      return `<div class="venn" role="group" aria-label="Wykonawcy: ${esc(meName)}, wspólni, ${esc(frName)}">
        <svg viewBox="0 0 390 270" aria-hidden="true"><circle class="venn__l" cx="135" cy="135" r="133"/><circle class="venn__r" cx="255" cy="135" r="133"/><path class="venn__m" d="M195 16.3a133 133 0 0 1 0 237.4a133 133 0 0 1 0-237.4z"/></svg>
        <b class="venn__who venn__who--l">${esc(meName)}</b><b class="venn__who venn__who--r">${esc(frName)}</b>
        ${put(v.a, [[18.5, 40, 54], [21, 70, 40]])}<span class="venn__both">${put(v.both, [[50, 27, 48], [50, 53, 40], [50, 77, 32]])}</span>${put(v.b, [[81.5, 40, 54], [79, 70, 40]])}</div>`;
    }

    return { shelf, genres, decades, sessions, venn };
  }

  root.SpotiMusicUi = { create };
})(globalThis);
