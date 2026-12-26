/*
 * SpotiStats — „Podsumowanie roku”: ekrany jak w relacjach i obrazek 9:16 do wysłania.
 * Liczby przygotowuje days.js (yearRecap); tu jest tylko rysowanie.
 */
(function (root) {
  'use strict';

  const D = root.SpotiDays, P = root.SpotiPoster;
  const { bigUrl, loadImage, canShare } = P;
  const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
  const MONTHS_OF = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
  const dayName = (ms) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS_OF[d.getMonth()]}`; };
  const minutes = (ms) => Math.round(ms / 60_000);
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  /** Odmiana przez liczby: plural(3, 'dzień', 'dni', 'dni'). */
  const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

  /**
   * Obrazek 1080×1920 do relacji. Ważne rzeczy są z dala od góry i dołu, które zasłaniają przyciski Instagrama.
   * photo: Image albo null (wtedy zielone tło).
   */
  function drawPoster(r, photo, { nf }) {
    const { L } = P, { canvas, c, text, font, fit, shrink, ...b } = P.brush();
    if (photo) b.photo(photo, 960); else b.block(P.GREEN, 860);
    const ink = photo ? '#fff' : '#000';
    const monthly = r.month !== undefined;
    text(monthly ? 'Mój miesiąc' : 'Mój rok', L, photo ? 615 : 520, 84, ink);
    if (monthly) {
      text(cap(MONTHS[r.month]), L - 4, photo ? 790 : 700, shrink(cap(MONTHS[r.month]), 930, 190, 90), ink, 900);
      text(String(r.year), L, photo ? 880 : 790, 80, ink, 800);
    } else text(String(r.year), L - 8, photo ? 850 : 760, 250, ink, 900);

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
    return canvas;
  }

  function create({ rows, sortBy, nf, esc, artistAvatar, coverAvatar, artistUrl, coverUrl, reduceMotion, navPush, navRemove, onSeen }) {
    const el = document.getElementById('recap');
    const slideEl = el.querySelector('.recap__slide'), barsEl = el.querySelector('.recap__bars');
    const nav = { prev: el.querySelector('.recap__nav--prev'), next: el.querySelector('.recap__nav--next') };
    let recap = null, slides = [], at = 0, returnFocus = null, view = null;
    let poster = null; // { file, url } — gotowy, zanim ktoś stuknie „Wyślij” (iPhone wymaga tego od razu po stuknięciu)
    let job = 0;

    const isOpen = () => !el.classList.contains('hidden');
    const num = (ms) => `${recap.est ? '≈ ' : ''}${nf.format(minutes(ms))}`;
    const val = (it) => (sortBy() === 'plays' ? `${nf.format(it.plays)} odtw.` : `${nf.format(minutes(it.ms))} min`);
    const cssUrl = (url) => `url('${esc(url.replace(/'/g, '%27'))}')`;
    // Większe zdjęcie na wierzchu, a zwykłe pod spodem, gdyby większego nie było.
    const photoOf = (url) => (url ? `<div class="recap-photo" style="background-image:${cssUrl(bigUrl(url))},${cssUrl(url)}"></div>` : '');

    // ─── POZYCJA W MENU „⋯”
    let yearsFor = null, years = [];
    function yearsNow() {
      if (yearsFor !== rows()) { yearsFor = rows(); years = D.recapYears(yearsFor); }
      return years;
    }
    /** Pozycja w menu ma sens dopiero, gdy jest co podsumować. */
    const syncMenu = () => document.getElementById('btn-recap').classList.toggle('hidden', !yearsNow().length);
    let memo = { rows: null, by: null, map: new Map() };
    function recapOf(year) {
      if (memo.rows !== rows() || memo.by !== sortBy()) memo = { rows: rows(), by: sortBy(), map: new Map() };
      if (!memo.map.has(year)) memo.map.set(year, D.yearRecap(rows(), year, { sortBy: sortBy() }));
      return memo.map.get(year);
    }

    // ─── EKRANY
    function list(items, pic, sub) {
      return `<ol class="recap-list">${items.map((it, i) => `<li style="--i:${i}"><span class="recap-list__n">${i + 1}</span>${pic(it)}<span class="recap-list__t"><b>${esc(it.name)}</b><small>${sub(it)}</small></span></li>`).join('')}</ol>`;
    }
    /** Miesiąc: pięć ekranów — minuty, wykonawca, utwór, odkrycie, obrazek. */
    function monthSlides(r) {
      const a = r.topArtists[0], t = r.topTracks[0];
      const pct = r.prev ? Math.round(r.prev.change * 100) : 0;
      const name = `${cap(MONTHS[r.month])} ${r.year}`;
      return [
        { html: () => `<div class="recap-mid"><p class="recap-lead">${name}: muzyka grała przez</p><p class="recap-big">${num(r.ms)}</p><p class="recap-lead">minut</p>
          ${r.prev ? `<p class="recap-text">${pct === 0 ? 'Prawie tyle samo co miesiąc wcześniej' : `O <b>${nf.format(Math.abs(pct))}% ${pct > 0 ? 'więcej' : 'mniej'}</b> niż miesiąc wcześniej`}${r.partial ? ' o tej porze' : ''}.</p>` : ''}${r.partial ? `<p class="recap-note">Stan na ${dayName(r.to - 1)}</p>` : ''}</div>` },
        { html: () => `${photoOf(artistUrl(a.name))}<div class="recap-low">${artistUrl(a.name) ? '' : artistAvatar(a.name, 'recap-face')}<p class="recap-lead">Wykonawca miesiąca</p><p class="recap-name">${esc(a.name)}</p><p class="recap-text"><b>${num(a.ms)} min</b> i ${nf.format(a.plays)} odtw.</p></div>` },
        { html: () => `<div class="recap-mid"><p class="recap-lead">Utwór miesiąca</p><div class="recap-track">${coverAvatar(`${t.name} ${t.artist}`, t.artist, t.album, 'recap-cover')}<p class="recap-name recap-name--sm">${esc(t.name)}</p><p class="recap-text">${esc(t.artist)} · <b>${nf.format(t.plays)} odtw.</b></p></div></div>` },
        { html: () => (r.fresh ? `<div class="recap-mid"><p class="recap-lead">Odkrycie miesiąca</p><div class="recap-find">${artistAvatar(r.fresh.best.name, 'avatar--lg')}<p class="recap-text"><b>${esc(r.fresh.best.name)}</b><br>od ${dayName(r.fresh.best.first)}, już ${nf.format(r.fresh.best.plays)} odtw.</p></div><p class="recap-text">Nowi wykonawcy w tym miesiącu: ${nf.format(r.fresh.count)}.</p></div>`
          : '<div class="recap-mid"><p class="recap-lead">Odkrycia</p><p class="recap-name recap-name--sm">Sami starzy znajomi</p><p class="recap-text">W tym miesiącu nie było nikogo nowego.</p></div>') },
        shareSlide(`${name}`)
      ];
    }
    function shareSlide(what) {
      return { last: true, html: () => `<div class="recap-share"><div class="recap-poster">${poster ? `<img src="${poster.url}" alt="Obrazek z podsumowaniem: ${what}">` : '<span class="spinner" aria-hidden="true"></span>'}</div>
        <div class="recap-actions"><button type="button" class="btn btn--primary" data-recap-share${poster ? '' : ' disabled'}>${canShare() ? 'Wyślij obrazek' : 'Pobierz obrazek'}</button><button type="button" class="btn btn--ghost" data-recap-again>Od początku</button><button type="button" class="btn btn--ghost" data-open-recaps>Wszystkie podsumowania</button></div><p class="recap-status" role="status"></p></div>` };
    }
    function buildSlides(r) {
      if (r.month !== undefined) return monthSlides(r);
      const a = r.topArtists[0], t = r.topTracks[0];
      const days = r.ms / 86_400_000;
      const span = days >= 2 ? `${nf.format(Math.round(days))} ${plural(Math.round(days), 'doba', 'doby', 'dób')} bez przerwy` : `${nf.format(Math.round(days * 24))} godz. bez przerwy`;
      const pct = r.prev ? Math.round(r.prev.change * 100) : 0;
      const out = [];
      out.push({ cls: 'is-green', html: () => `<div class="recap-mid"><p class="recap-lead">Twój rok w muzyce</p><p class="recap-year">${r.year}</p>${r.partial ? `<p class="recap-note">Stan na ${dayName(r.to - 1)}</p>` : ''}</div>${yearsNow().length > 1 ? `<div class="recap-years" role="group" aria-label="Wybierz rok">${yearsNow().map((y) => `<button type="button" data-recap="${y}" aria-pressed="${y === r.year}">${y}</button>`).join('')}</div>` : ''}` });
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
      out.push(shareSlide(String(r.year)));
      return out;
    }

    // ─── OBRAZEK
    async function makePoster(r) {
      const mine = ++job;
      if (poster) URL.revokeObjectURL(poster.url);
      poster = null;
      const photo = await P.loadPhoto(artistUrl(r.topArtists[0].name));
      const made = await P.toFile(drawPoster(r, photo, { nf }), r.month === undefined ? `moj-rok-${r.year}.png` : `moj-miesiac-${r.year}-${r.month + 1}.png`);
      if (mine !== job || !made) return;
      poster = made;
      if (isOpen() && slides[at].last) show(at);
    }
    async function share() {
      if (!poster) return;
      const status = slideEl.querySelector('.recap-status');
      if (await P.send(poster) && status) status.textContent = 'Obrazek zapisany w pobranych.';
    }

    // ─── NAWIGACJA
    function show(i) {
      const same = i === at && slideEl.childElementCount;
      at = Math.max(0, Math.min(slides.length - 1, i));
      const s = slides[at];
      if (s.last && recap.month === undefined && onSeen) onSeen(recap.year);
      el.classList.toggle('is-green', s.cls === 'is-green');
      el.classList.toggle('is-last', Boolean(s.last));
      slideEl.innerHTML = s.html();
      slideEl.classList.remove('is-in');
      if (!same) { void slideEl.offsetWidth; slideEl.classList.add('is-in'); }
      // Pasek postępu sam jest zegarem: koniec jego animacji przełącza ekran. Bez animacji przełącza się tylko stuknięciem.
      barsEl.innerHTML = slides.map((x, k) => `<span class="${k < at || (k === at && (x.last || reduceMotion())) ? 'is-done' : k === at ? 'is-now' : ''}"><i></i></span>`).join('');
      nav.prev.disabled = at === 0;
    }
    /** Bez roku otwiera ten najbardziej na czasie; przy otwartym podsumowaniu tylko zmienia rok. */
    function open(year = D.featuredYear(yearsNow(), Date.now()), month = null) {
      const r = year && (month === null ? recapOf(year) : D.monthRecap(rows(), year, month, { sortBy: sortBy() }));
      if (!r) return;
      const already = isOpen();
      recap = r;
      slides = buildSlides(r);
      // Zdjęcia zamawiamy od razu, żeby były gotowe na swoich ekranach.
      r.topArtists.forEach((a) => artistUrl(a.name));
      r.topTracks.forEach((t) => coverUrl(t.artist, t.album));
      if (r.fresh) artistUrl(r.fresh.best.name);
      loadImage(bigUrl(artistUrl(r.topArtists[0].name) || ''));
      if (!already) returnFocus = document.getElementById('btn-menu');
      el.classList.remove('hidden', 'is-paused');
      document.body.classList.add('recap-on');
      slideEl.textContent = '';
      show(0);
      makePoster(r);
      if (!already) view = navPush({ kind: 'recap', close: hide });
      nav.next.focus({ preventScroll: true });
    }
    const close = () => { if (view) navRemove(view); };
    function hide() {
      view = null;
      job++;
      el.classList.add('hidden');
      document.body.classList.remove('recap-on');
      slideEl.textContent = barsEl.textContent = '';
      if (returnFocus && document.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
    }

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
      const y = e.target.closest('[data-recap]');
      if (y) { open(Number(y.dataset.recap)); return; }
      if (e.target.closest('[data-recap-share]')) share();
      if (e.target.closest('[data-recap-again]')) show(0);
    });
    el.querySelector('.recap__close').addEventListener('click', () => close());
    document.addEventListener('keydown', (e) => {
      if (!isOpen()) return;
      if (e.key === 'ArrowRight') show(at + 1);
      else if (e.key === 'ArrowLeft') show(at - 1);
    });
    return { syncMenu, open, close };
  }

  root.SpotiRecap = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
