/*
 * SpotiStats — „Podsumowanie roku”: karta na Przeglądzie, ekrany jak w relacjach i obrazek 9:16 do wysłania.
 * Liczby przygotowuje days.js (yearRecap); tu jest tylko rysowanie.
 */
(function (root) {
  'use strict';

  const D = root.SpotiDays;
  const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
  const MONTHS_OF = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
  const dayName = (ms) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS_OF[d.getMonth()]}`; };
  const minutes = (ms) => Math.round(ms / 60_000);
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  /** Odmiana przez liczby: plural(3, 'dzień', 'dni', 'dni'). */
  const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

  /** Ten sam obrazek w większym rozmiarze (Deezer i Spotify mają kilka wersji pod przewidywalnym adresem). */
  const bigUrl = (url) => String(url)
    .replace(/(dzcdn\.net\/.*\/)\d+x\d+(-)/, '$11000x1000$2')
    .replace(/ab6761610000(?:f178|5174)/, 'ab6761610000e5eb')
    .replace(/ab67616d0000(?:1e02|4851)/, 'ab67616d0000b273');

  function loadImage(url) {
    return new Promise((resolve) => {
      if (!url) { resolve(null); return; }
      const im = new Image();
      im.crossOrigin = 'anonymous'; // bez tego nie dałoby się zapisać obrazka
      im.referrerPolicy = 'no-referrer';
      const timer = setTimeout(() => resolve(null), 8000);
      im.onload = () => { clearTimeout(timer); resolve(im); };
      im.onerror = () => { clearTimeout(timer); resolve(null); };
      im.src = url;
    });
  }

  /**
   * Obrazek 1080×1920 do relacji. Ważne rzeczy są z dala od góry i dołu, które zasłaniają przyciski Instagrama.
   * photo: Image albo null (wtedy zielone tło).
   */
  function drawPoster(r, photo, { nf }) {
    const W = 1080, H = 1920, L = 84;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const font = (size, weight = 800) => { c.font = `${weight} ${size}px -apple-system, 'Helvetica Neue', 'Segoe UI', Roboto, Arial, sans-serif`; };
    const text = (t, x, y, size, color = '#fff', weight = 800) => { font(size, weight); c.fillStyle = color; c.fillText(t, x, y); };
    const fit = (t, width) => {
      if (c.measureText(t).width <= width) return t;
      const chars = [...t];
      while (chars.length > 1 && c.measureText(`${chars.join('').trimEnd()}…`).width > width) chars.pop();
      return `${chars.join('').trimEnd()}…`;
    };
    /** Zmniejsza krój, aż napis zmieści się na szerokość. */
    const shrink = (t, width, size, min) => { for (font(size); size > min && c.measureText(t).width > width; size -= 4) font(size - 4); return size; };

    c.fillStyle = '#121212';
    c.fillRect(0, 0, W, H);
    const top = 960;
    if (photo) {
      const k = Math.max(W / photo.naturalWidth, top / photo.naturalHeight);
      const w = photo.naturalWidth * k, h = photo.naturalHeight * k;
      c.save(); c.beginPath(); c.rect(0, 0, W, top); c.clip();
      c.drawImage(photo, (W - w) / 2, (top - h) * 0.3, w, h);
      c.restore();
      const g = c.createLinearGradient(0, 0, 0, top);
      g.addColorStop(0, 'rgba(18,18,18,0.3)'); g.addColorStop(0.4, 'rgba(18,18,18,0.1)'); g.addColorStop(1, '#121212');
      c.fillStyle = g;
      c.fillRect(0, 0, W, top + 1);
    } else {
      c.fillStyle = '#1ed760';
      c.fillRect(0, 0, W, 860);
    }
    const ink = photo ? '#fff' : '#000';
    text('Mój rok', L, photo ? 615 : 520, 84, ink);
    text(String(r.year), L - 8, photo ? 850 : 760, 250, ink, 900);

    const mins = `${r.est ? '≈ ' : ''}${nf.format(minutes(r.ms))}`;
    text(mins, L, 1010, 108, '#1ed760', 900);
    const mw = c.measureText(mins).width;
    text('minut muzyki', L + mw + 26, 1010, 44, '#fff', 700);

    const col = (title, list, x, y) => {
      text(title, x, y, 34, '#b3b3b3', 700);
      list.forEach((it, i) => {
        const yy = y + 72 + i * 70;
        text(String(i + 1), x, yy, 44, i ? '#8a8a8a' : '#1ed760');
        font(44, i ? 700 : 800);
        c.fillStyle = '#fff';
        c.fillText(fit(it.name, 384), x + 46, yy);
      });
    };
    col('Wykonawcy', r.topArtists, L, 1120);
    col('Utwory', r.topTracks, 572, 1120);

    const facts = [[nf.format(r.plays), plural(r.plays, 'odtworzenie', 'odtworzenia', 'odtworzeń')], [nf.format(r.artists), plural(r.artists, 'wykonawca', 'wykonawców', 'wykonawców')], [nf.format(r.streak.days), `${plural(r.streak.days, 'dzień', 'dni', 'dni')} z rzędu`]];
    facts.forEach(([v, l], i) => {
      const x = L + i * 310;
      const size = shrink(v, 280, 72, 40);
      text(v, x, 1640, size);
      text(l, x, 1684, 32, '#b3b3b3', 600);
    });
    text(`SpotiStats${r.partial ? ` · stan na ${dayName(r.to - 1)}` : ''}`, L, 1790, 32, '#8a8a8a', 600);
    return cv;
  }

  function create({ rows, sortBy, nf, esc, artistAvatar, coverAvatar, artistUrl, coverUrl, reduceMotion }) {
    const el = document.getElementById('recap');
    const slideEl = el.querySelector('.recap__slide'), barsEl = el.querySelector('.recap__bars');
    const nav = { prev: el.querySelector('.recap__nav--prev'), next: el.querySelector('.recap__nav--next') };
    let recap = null, slides = [], at = 0, returnFocus = null;
    let poster = null; // { file, url } — gotowy, zanim ktoś stuknie „Wyślij” (iPhone wymaga tego od razu po stuknięciu)
    let job = 0;

    const isOpen = () => !el.classList.contains('hidden');
    const num = (ms) => `${recap.est ? '≈ ' : ''}${nf.format(minutes(ms))}`;
    const val = (it) => (sortBy() === 'plays' ? `${nf.format(it.plays)} odtw.` : `${nf.format(minutes(it.ms))} min`);
    const cssUrl = (url) => `url('${esc(url.replace(/'/g, '%27'))}')`;
    // Większe zdjęcie na wierzchu, a zwykłe pod spodem, gdyby większego nie było.
    const photoOf = (url) => (url ? `<div class="recap-photo" style="background-image:${cssUrl(bigUrl(url))},${cssUrl(url)}"></div>` : '');

    // ─────────────────────────────────────────── KARTA NA PRZEGLĄDZIE
    let yearsFor = null, years = [];
    function renderCard(box) {
      if (yearsFor !== rows()) { yearsFor = rows(); years = D.recapYears(yearsFor); }
      const year = D.featuredYear(years, Date.now());
      if (!year) { box.classList.add('hidden'); return; }
      const r = recapOf(year);
      const rest = years.filter((y) => y !== year);
      box.innerHTML = `<button type="button" class="recap-open" data-recap="${year}">
          <span class="recap-open__pics" aria-hidden="true">${r.topArtists.slice(0, 3).map((a) => artistAvatar(a.name, 'avatar--lg')).join('')}</span>
          <span class="recap-open__text"><b>Twój rok ${year}</b><small>Podsumowanie z obrazkiem do wysłania</small></span>
          <span class="recap-open__go" aria-hidden="true"><svg class="ico"><use href="#i-play"/></svg></span>
        </button>
        ${rest.length ? `<div class="recap-years"><span>Inne lata</span>${rest.map((y) => `<button type="button" class="chip" data-recap="${y}" aria-label="Podsumowanie roku ${y}">${y}</button>`).join('')}</div>` : ''}`;
    }
    let memo = { rows: null, by: null, map: new Map() };
    function recapOf(year) {
      if (memo.rows !== rows() || memo.by !== sortBy()) memo = { rows: rows(), by: sortBy(), map: new Map() };
      if (!memo.map.has(year)) memo.map.set(year, D.yearRecap(rows(), year, { sortBy: sortBy() }));
      return memo.map.get(year);
    }

    // ─────────────────────────────────────────── EKRANY
    function list(items, pic, sub) {
      return `<ol class="recap-list">${items.map((it, i) => `<li style="--i:${i}"><span class="recap-list__n">${i + 1}</span>${pic(it)}<span class="recap-list__t"><b>${esc(it.name)}</b><small>${sub(it)}</small></span></li>`).join('')}</ol>`;
    }
    function buildSlides(r) {
      const a = r.topArtists[0], t = r.topTracks[0];
      const days = r.ms / 86_400_000;
      const span = days >= 2 ? `${nf.format(Math.round(days))} ${plural(Math.round(days), 'doba', 'doby', 'dób')} bez przerwy` : `${nf.format(Math.round(days * 24))} godz. bez przerwy`;
      const pct = r.prev ? Math.round(r.prev.change * 100) : 0;
      const out = [];
      out.push({ cls: 'is-green', html: () => `<div class="recap-mid"><p class="recap-lead">Twój rok w muzyce</p><p class="recap-year">${r.year}</p>${r.partial ? `<p class="recap-note">Stan na ${dayName(r.to - 1)}</p>` : ''}</div>` });
      out.push({ html: () => `<div class="recap-mid"><p class="recap-lead">Muzyka grała przez</p><p class="recap-big">${num(r.ms)}</p><p class="recap-lead">minut</p>
        <p class="recap-text">To ${span}.${r.prev ? ` ${pct === 0 ? `Prawie tyle samo co w ${r.prev.year}` : `O <b>${nf.format(Math.abs(pct))}% ${pct > 0 ? 'więcej' : 'mniej'}</b> niż w ${r.prev.year}`}${r.partial ? ' o tej porze' : ''}.` : ''}</p></div>` });
      out.push({ html: () => `${photoOf(artistUrl(a.name))}<div class="recap-low">${artistUrl(a.name) ? '' : artistAvatar(a.name, 'recap-face')}<p class="recap-lead">Wykonawca roku</p><p class="recap-name">${esc(a.name)}</p>
        <p class="recap-text"><b>${num(a.ms)} min</b> i ${nf.format(a.plays)} odtw., czyli ${Math.max(1, Math.round(r.artistShare * 100))}% całego Twojego słuchania.</p></div>` });
      if (r.topArtists.length >= 3) out.push({ html: () => `<div class="recap-mid"><p class="recap-h">Najczęściej w głośnikach</p>${list(r.topArtists, (x) => artistAvatar(x.name, ''), val)}</div>` });
      out.push({ html: () => `<div class="recap-mid"><p class="recap-lead">Utwór roku</p><div class="recap-track">${coverAvatar(`${t.name} ${t.artist}`, t.artist, t.album, 'recap-cover')}<p class="recap-name recap-name--sm">${esc(t.name)}</p><p class="recap-text">${esc(t.artist)} · <b>${nf.format(t.plays)} odtw.</b></p></div></div>` });
      if (r.topTracks.length >= 3) out.push({ html: () => `<div class="recap-mid"><p class="recap-h">Te utwory nie schodziły z odtwarzacza</p>${list(r.topTracks, (x) => coverAvatar(`${x.name} ${x.artist}`, x.artist, x.album, 'avatar--cover'), (x) => `${esc(x.artist)} · ${val(x)}`)}</div>` });
      const max = Math.max(...r.months);
      out.push({ html: () => `<div class="recap-mid"><p class="recap-lead">Najgłośniejszy miesiąc</p><p class="recap-name">${cap(MONTHS[r.peakMonth])}</p>
        <div class="recap-months" role="img" aria-label="${r.months.map((m, i) => `${MONTHS[i]}: ${nf.format(minutes(m))} min`).join(', ')}">${r.months.map((m, i) => `<span class="${i === r.peakMonth ? 'is-peak' : ''}" style="--i:${i}"><i style="height:${max ? ((m / max) * 100).toFixed(1) : 0}%"></i><em>${MONTHS[i][0].toUpperCase()}</em></span>`).join('')}</div>
        <p class="recap-text">Rekordowy dzień to <b>${dayName(r.bestDay.t)}</b>: ${num(r.bestDay.ms)} min, najwięcej ${esc(r.bestDay.artist)}.</p></div>` });
      if (r.fresh) out.push({ html: () => `<div class="recap-mid"><p class="recap-lead">Nowe w ${r.year}</p><p class="recap-big">${nf.format(r.fresh.count)}</p><p class="recap-lead">${plural(r.fresh.count, 'wykonawca', 'wykonawców', 'wykonawców')} po raz pierwszy</p>
        <div class="recap-find">${artistAvatar(r.fresh.best.name, 'avatar--lg')}<p class="recap-text">Najlepsze odkrycie: <b>${esc(r.fresh.best.name)}</b><br>od ${dayName(r.fresh.best.first)}, już ${nf.format(r.fresh.best.plays)} odtw.</p></div></div>` });
      out.push({ html: () => `<div class="recap-mid">${r.type ? `<p class="recap-lead">Twój typ</p><p class="recap-name">${r.type.label}</p><p class="recap-text">${Math.round(r.type.share * 100)}% słuchania przypada na ${r.type.range}.</p>` : ''}
        <p class="recap-lead recap-gap">Najdłuższa seria</p><p class="recap-big">${nf.format(r.streak.days)}</p><p class="recap-text">${plural(r.streak.days, 'dzień', 'dni', 'dni')} z rzędu z muzyką, od ${dayName(D.dayStart(r.streak.from))}. W całym roku: ${nf.format(r.activeDays)} ${plural(r.activeDays, 'dzień', 'dni', 'dni')} ze słuchaniem.</p></div>` });
      out.push({ last: true, html: () => `<div class="recap-share"><div class="recap-poster">${poster ? `<img src="${poster.url}" alt="Obrazek z podsumowaniem roku ${r.year}">` : '<span class="spinner" aria-hidden="true"></span>'}</div>
        <div class="recap-actions"><button type="button" class="btn btn--primary" data-recap-share${poster ? '' : ' disabled'}>${canShare() ? 'Wyślij obrazek' : 'Pobierz obrazek'}</button><button type="button" class="btn btn--ghost" data-recap-again>Od początku</button></div><p class="recap-status" role="status"></p></div>` });
      return out;
    }

    // ─────────────────────────────────────────── OBRAZEK
    const canShare = () => {
      try { return Boolean(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.png', { type: 'image/png' })] })); } catch { return false; }
    };
    async function makePoster(r) {
      const mine = ++job;
      if (poster) URL.revokeObjectURL(poster.url);
      poster = null;
      const url = artistUrl(r.topArtists[0].name);
      const photo = url ? (await loadImage(bigUrl(url))) || (await loadImage(url)) : null;
      const blob = await new Promise((resolve) => drawPoster(r, photo, { nf }).toBlob(resolve, 'image/png'));
      if (mine !== job || !blob) return;
      poster = { file: new File([blob], `moj-rok-${r.year}.png`, { type: 'image/png' }), url: URL.createObjectURL(blob) };
      if (isOpen() && slides[at].last) show(at);
    }
    async function share() {
      if (!poster) return;
      const status = slideEl.querySelector('.recap-status');
      if (canShare()) {
        try { await navigator.share({ files: [poster.file] }); return; } catch (err) { if (err && err.name === 'AbortError') return; }
      }
      const a = document.createElement('a');
      a.href = poster.url;
      a.download = poster.file.name;
      a.click();
      if (status) status.textContent = 'Obrazek zapisany w pobranych.';
    }

    // ─────────────────────────────────────────── NAWIGACJA
    function show(i) {
      const same = i === at && slideEl.childElementCount;
      at = Math.max(0, Math.min(slides.length - 1, i));
      const s = slides[at];
      el.classList.toggle('is-green', s.cls === 'is-green');
      el.classList.toggle('is-last', Boolean(s.last));
      slideEl.innerHTML = s.html();
      slideEl.classList.remove('is-in');
      if (!same) { void slideEl.offsetWidth; slideEl.classList.add('is-in'); }
      // Pasek postępu sam jest zegarem: koniec jego animacji przełącza ekran. Bez animacji przełącza się tylko stuknięciem.
      barsEl.innerHTML = slides.map((x, k) => `<span class="${k < at || (k === at && (x.last || reduceMotion())) ? 'is-done' : k === at ? 'is-now' : ''}"><i></i></span>`).join('');
      nav.prev.disabled = at === 0;
    }
    function open(year) {
      const r = recapOf(year);
      if (!r) return;
      recap = r;
      slides = buildSlides(r);
      // Zdjęcia zamawiamy od razu, żeby były gotowe na swoich ekranach.
      r.topArtists.forEach((a) => artistUrl(a.name));
      r.topTracks.forEach((t) => coverUrl(t.artist, t.album));
      if (r.fresh) artistUrl(r.fresh.best.name);
      loadImage(bigUrl(artistUrl(r.topArtists[0].name) || ''));
      returnFocus = document.activeElement;
      el.classList.remove('hidden', 'is-paused');
      document.body.classList.add('recap-on');
      slideEl.textContent = '';
      show(0);
      makePoster(r);
      try { history.pushState({ recap: true }, ''); } catch { /* bez cofania gestem */ }
      nav.next.focus({ preventScroll: true });
    }
    function close(fromHistory) {
      if (!isOpen()) return;
      if (!fromHistory && history.state && history.state.recap) { history.back(); return; } // popstate zamknie
      job++;
      el.classList.add('hidden');
      document.body.classList.remove('recap-on');
      slideEl.textContent = barsEl.textContent = '';
      if (returnFocus && document.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
    }

    document.addEventListener('click', (e) => { const b = e.target.closest('[data-recap]'); if (b) open(Number(b.dataset.recap)); });
    barsEl.addEventListener('animationend', () => show(at + 1));
    // Przytrzymanie zatrzymuje, krótkie stuknięcie przełącza (jak w relacjach).
    let pressed = 0;
    const press = () => { pressed = performance.now(); el.classList.add('is-paused'); };
    const release = () => el.classList.remove('is-paused');
    for (const [dir, b] of [[-1, nav.prev], [1, nav.next]]) {
      b.addEventListener('pointerdown', press);
      b.addEventListener('pointerup', release);
      b.addEventListener('pointercancel', release);
      b.addEventListener('pointerleave', release);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      b.addEventListener('click', (e) => { if (e.detail && performance.now() - pressed > 350) return; show(at + dir); });
    }
    slideEl.addEventListener('click', (e) => {
      if (e.target.closest('[data-recap-share]')) share();
      if (e.target.closest('[data-recap-again]')) show(0);
    });
    el.querySelector('.recap__close').addEventListener('click', () => close());
    document.addEventListener('keydown', (e) => {
      if (!isOpen()) return;
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') show(at + 1);
      else if (e.key === 'ArrowLeft') show(at - 1);
    });
    window.addEventListener('popstate', () => close(true));

    return { renderCard, open };
  }

  root.SpotiRecap = { create, bigUrl };
})(typeof globalThis !== 'undefined' ? globalThis : this);
