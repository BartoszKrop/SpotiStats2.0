/*
 * SpotiStats — „Wyścig”: animowane słupki topki na osi czasu.
 * Liczby przygotowuje analytics.js (raceFrames); tu jest tylko odtwarzanie i rysowanie.
 * W każdej klatce zmieniamy wyłącznie transform i opacity (oraz tekst kilka razy na sekundę),
 * dzięki czemu animacja jest płynna także na telefonie.
 */
(function (root) {
  'use strict';

  const DEPTH = 10;
  const SPEEDS = [1, 2, 0.5];
  const SECONDS_PER_YEAR = 6; // przy prędkości 1×
  const TEXT_EVERY_MS = 90;
  const SLOW_MS = 1500; // tyle trwa zwolnienie, gdy zmienia się lider
  const SLOW_RATE = 0.2;
  const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
  const monthLabel = (ms) => { const d = new Date(ms); return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };

  /**
   * el: sekcja, colors: paleta serii, avatar(pozycja) -> HTML, attrs(pozycja) -> atrybuty data-*, sub(pozycja) -> dopisek przy nazwie, format(wartość) -> tekst,
   * esc, reduceMotion(), onStop() — wywoływane, gdy odtwarzanie się zatrzyma.
   */
  function create({ el, colors, avatar, attrs, sub, format, esc, reduceMotion, onStop = () => {} }) {
    const $ = (sel) => el.querySelector(sel);
    const stage = $('.race-stage'), slider = $('.race-slider'), playBtn = $('.race-play');
    const dateEl = $('.race-date'), ticks = $('.race-ticks'), speedBtn = $('.race-speed'), empty = $('.race-empty'), body = $('.race-body');

    let data = null, colorOf = new Map(), lanes = [], pos = 0, scale = 0;
    let playing = false, resumeAfterDrag = false, speed = SPEEDS[0];
    let raf = 0, lastT = 0, lastText = 0;
    const leadEl = $('.race-lead'), turnsBox = $('.race-turns'), turnsList = $('.race-turns__list');
    let turns = [], slowUntil = 0, leadText = '';
    const last = () => data.times.length - 1;

    function setData(next, { keepPosition = false } = {}) {
      const share = data && keepPosition ? pos / Math.max(1, last()) : 1;
      pause();
      data = next;
      const ok = data.times.length > 1 && data.artists.length > 0;
      body.classList.toggle('hidden', !ok);
      empty.classList.toggle('hidden', ok);
      stage.textContent = '';
      turns = data.turns || [];
      slowUntil = 0;
      lanes = [];
      if (!ok) return;
      colorOf = pickColors(keepPosition ? colorOf : new Map());
      lanes = data.artists.map((a) => ({ it: a, values: a.values, color: colorOf.get(a.key) || '', value: 0, y: DEPTH, shown: false, node: null }));
      pos = share * last();
      slider.max = String(last());
      drawTicks();
      drawTurns();
      settle();
      refreshImages();
    }

    /** Kolor należy do wykonawcy (też po zmianie widoku): dostaje go obecna czołówka i ci, którzy najdłużej byli w topce. Reszta jest szara. */
    function pickColors(before) {
      const leaders = [...data.artists].sort((a, b) => b.values[last()] - a.values[last()]).slice(0, colors.length / 2);
      const longest = [...data.artists].sort((a, b) => b.framesInTop - a.framesInTop);
      const chosen = [...new Set([...leaders, ...longest])].slice(0, colors.length).map((a) => a.key);
      // Kto miał kolor w poprzednim widoku, ten go zachowuje; reszta bierze wolne.
      const kept = new Map(chosen.filter((k) => before.has(k)).map((k) => [k, before.get(k)]));
      const free = colors.filter((c) => ![...kept.values()].includes(c));
      return new Map(chosen.map((k) => [k, kept.get(k) || free.shift()]));
    }

    /** Lata pod suwakiem, w miejscu, w którym się zaczynają; na wąskim ekranie co drugie, gdy jest ciasno. */
    function drawTicks() {
      const t0 = data.times[0], t1 = data.times[last()];
      const years = [];
      for (let y = new Date(t0).getFullYear() + 1; new Date(y, 0, 1).getTime() < t1; y++) years.push(y);
      ticks.innerHTML = years.map((y, i) => {
        const at = data.times.findIndex((t) => t >= new Date(y, 0, 1).getTime()) / last();
        return `<span class="${years.length > 5 && i % 2 ? 'is-minor' : ''}" style="left:${(at * 100).toFixed(2)}%">${y}</span>`;
      }).join('');
    }

    /** Znaczniki zmian lidera na suwaku i lista pod wyścigiem; stuknięcie odtwarza ten moment. */
    function drawTurns() {
      ticks.innerHTML += turns.map((t) => `<i class="race-mark" style="left:${((t.i / last()) * 100).toFixed(2)}%"></i>`).join('');
      turnsBox.classList.toggle('hidden', !turns.length);
      turnsList.innerHTML = turns.map((t, k) => `<button type="button" class="race-turn" data-turn="${k}"><span>${esc(monthLabel(t.t))}</span><b>${esc(t.name)}</b><small>zamiast: ${esc(t.prev)}</small></button>`).join('');
    }
    /** Kto prowadzi i od kiedy; w chwili zmiany napis się rozświetla. */
    function drawLead(now) {
      let t = null;
      for (const x of turns) if (x.i <= pos) t = x;
      const html = t ? `<b>${esc(t.name)}</b> prowadzi od: ${esc(monthLabel(t.t))}` : turns.length ? `<b>${esc(turns[0].prev)}</b> prowadzi od startu` : '';
      if (html !== leadText) leadEl.innerHTML = leadText = html;
      leadEl.classList.toggle('is-hot', now < slowUntil);
    }

    function nodeOf(lane) {
      if (lane.node) return lane.node;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'race-row';
      Object.assign(b.dataset, attrs(lane.it));
      b.title = `Pokaż kartę: ${lane.it.name}`;
      b.innerHTML = `<span class="race-pic"></span><span class="race-name">${esc(lane.it.name)}${sub(lane.it) ? ` <small>${esc(sub(lane.it))}</small>` : ''}</span><span class="race-val"></span><span class="race-track"><span class="race-bar"${lane.color ? ` style="background:${lane.color}"` : ''}></span></span>`;
      lane.node = b;
      lane.pic = b.firstChild;
      lane.val = b.querySelector('.race-val');
      lane.bar = b.querySelector('.race-bar');
      lane.pic.innerHTML = lane.picHtml = avatar(lane.it);
      stage.appendChild(b);
      return b;
    }

    /** Zdjęcia doczytane w międzyczasie. Pyta o wszystkich uczestników, żeby były gotowe przed ich wejściem. */
    function refreshImages() {
      for (const l of lanes) {
        const html = avatar(l.it);
        if (l.node && html !== l.picHtml) l.pic.innerHTML = l.picHtml = html;
      }
    }

    /** Rysuje stan w chwili `pos`. ease = jaką część drogi do celu pokonać (1 = od razu). Zwraca, czy coś jeszcze jedzie. */
    function draw(ease, now) {
      const i = Math.min(last(), Math.floor(pos)), j = Math.min(last(), i + 1), f = pos - i;
      for (const l of lanes) l.value = l.values[i] + (l.values[j] - l.values[i]) * f;
      const order = lanes.filter((l) => l.value > 0).sort((a, b) => b.value - a.value);
      const max = order.length ? order[0].value : 0;
      scale = ease === 1 || !scale ? max : scale + (max - scale) * ease;
      const withText = ease === 1 || now - lastText >= TEXT_EVERY_MS;
      if (withText) lastText = now;
      const target = new Map(order.slice(0, DEPTH).map((l, r) => [l, r]));
      let moving = Math.abs(max - scale) > max * 0.001;
      for (const l of lanes) {
        const to = target.has(l) ? target.get(l) : DEPTH;
        if (!l.shown && to === DEPTH) continue;
        const n = nodeOf(l);
        l.y = ease === 1 ? to : l.y + (to - l.y) * ease;
        if (Math.abs(to - l.y) < 0.004) l.y = to; else moving = true;
        const shown = l.y < DEPTH;
        if (shown !== l.shown || !shown) { l.shown = shown; n.style.visibility = shown ? 'visible' : 'hidden'; }
        if (!shown) continue;
        n.style.transform = `translate3d(0,${(l.y * 100).toFixed(2)}%,0)`;
        n.style.opacity = String(Math.min(1, DEPTH - l.y).toFixed(3));
        l.bar.style.transform = `translate3d(${(Math.min(1, scale ? l.value / scale : 0) * 100 - 100).toFixed(3)}%,0,0)`;
        if (withText) { const t = format(l.value); if (t !== l.text) l.val.textContent = l.text = t; }
      }
      slider.value = String(pos);
      slider.style.setProperty('--p', `${(pos / last()) * 100}%`);
      const label = monthLabel(data.times[Math.min(last(), Math.round(pos))]);
      if (dateEl.textContent !== label) { dateEl.textContent = label; slider.setAttribute('aria-valuetext', label); }
      drawLead(now);
      return moving;
    }
    /** Od razu na miejscu, z aktualnymi liczbami. */
    function settle() { draw(1, performance.now()); }

    function tick(now) {
      raf = 0;
      const dt = Math.min(100, now - lastT) / 1000;
      lastT = now;
      if (playing) {
        const perSecond = last() / Math.max(12, ((data.times[last()] - data.times[0]) / 31_557_600_000) * SECONDS_PER_YEAR);
        const before = pos;
        // Zwrot akcji: na chwilę zwalniamy, żeby było widać wyprzedzanie.
        pos = Math.min(last(), pos + perSecond * speed * dt * (now < slowUntil ? SLOW_RATE : 1));
        const turn = reduceMotion() ? null : turns.find((t) => t.i > before && t.i <= pos);
        if (turn) { pos = turn.i; slowUntil = now + SLOW_MS / speed; }
      }
      const moving = draw(reduceMotion() ? 1 : 1 - Math.exp(-dt * 9 * Math.max(1, speed)), now);
      if (playing && pos >= last()) pause();
      if (playing || moving) wake(); else settle();
    }
    function wake() {
      if (raf) return;
      if (!playing) lastT = Math.max(lastT, performance.now() - 16);
      raf = requestAnimationFrame(tick);
    }

    function syncPlay() {
      playBtn.setAttribute('aria-label', playing ? 'Zatrzymaj' : 'Odtwórz');
      playBtn.title = playing ? 'Zatrzymaj' : 'Odtwórz';
      playBtn.querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play');
    }
    function play() {
      if (!data || !lanes.length || playing) return;
      if (pos >= last()) { pos = 0; settle(); }
      playing = true;
      lastT = performance.now();
      syncPlay();
      wake();
    }
    function pause() {
      if (!playing) return;
      playing = false;
      slowUntil = 0;
      syncPlay();
      onStop();
    }

    playBtn.addEventListener('click', () => (playing ? pause() : play()));
    turnsList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-turn]');
      if (!b) return;
      pause();
      pos = Math.max(0, turns[Number(b.dataset.turn)].i - last() * 0.02);
      settle();
      el.querySelector('.race-controls').scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
      play();
    });
    speedBtn.addEventListener('click', () => {
      speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
      speedBtn.textContent = `${String(speed).replace('.', ',')}×`;
    });
    slider.addEventListener('input', () => {
      if (playing) { resumeAfterDrag = true; pause(); }
      pos = Number(slider.value);
      wake();
    });
    slider.addEventListener('change', () => { if (resumeAfterDrag) { resumeAfterDrag = false; if (pos < last()) play(); } });
    // Poza ekranem nie ma po co animować.
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { if (!es[es.length - 1].isIntersecting) pause(); }).observe(el);

    return { setData, refreshImages, pause, isPlaying: () => playing };
  }

  root.SpotiRace = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
