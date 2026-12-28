/*
 * SpotiStats — zdjęcia wykonawców i okładki pobierane w przeglądarce z publicznego API Deezera (bez klucza),
 * dla tych pozycji, których nie ma w danych z automatu (np. wykonawcy z eksportu wgranego tylko lokalnie).
 * Wyniki (także „brak zdjęcia”) są zapamiętywane w localStorage. Do Deezera trafiają tylko nazwy
 * wykonawców/albumów, nigdy odsłuchy ani godziny.
 */
(function (root) {
  'use strict';

  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  /** Deezer zwraca „pusty” obrazek, gdy nie ma zdjęcia (adres z podwójnym ukośnikiem) — traktujemy go jak brak. */
  const real = (url) => (url && !/\/(artist|cover)\/\/[^/]*$/.test(url) ? url : null);

  function pickArtist(list, name) {
    const n = norm(name);
    const hit = (list || []).find((a) => a && norm(a.name) === n);
    return hit ? real(hit.picture_big) || real(hit.picture_medium) : null;
  }
  const coverOf = (a) => (a ? real(a.cover_big) || real(a.cover_medium) : null);
  function pickAlbum(list, artist, album) {
    return coverOf(matchAlbum(list, artist, album));
  }

  /** Okładka po samym utworze: gdy eksport nie zna albumu albo Deezer nie ma go pod tą nazwą. */
  function pickTrack(list, artist, track) {
    const bare = (s) => norm(String(s || '').replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '')) || norm(s);
    return coverOf(((list || []).find((t) => t && norm(t.artist && t.artist.name) === norm(artist) && bare(t.title) === bare(track) && coverOf(t.album)) || {}).album);
  }
  /** Tytuł bez dopisków w nawiasach i po „ - ” („… - Remastered 2011”, „… (feat. X)”): z nimi Deezer nic nie znajduje. */
  const bareTitle = (s) => String(s || '').replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim() || String(s || '');
  /** Ten sam wykonawca, także gdy jedna strona podaje cały skład („A & B”), a druga tylko jedną osobę. */
  function sameArtist(a, b) {
    const x = ` ${norm(a)} `, y = ` ${norm(b)} `;
    return x.trim() !== '' && y.trim() !== '' && (x.includes(y) || y.includes(x));
  }
  /** Fragment na pewno tego utworu: najpierw pełny tytuł (wersja koncertowa, remiks), potem tytuł bez dopisków. */
  function matchPreview(list, track, artist) {
    const mine = (list || []).filter((t) => t && t.preview && sameArtist(t.artist && t.artist.name, artist));
    const bare = norm(bareTitle(track));
    const hit = mine.find((t) => norm(t.title) === norm(track)) || mine.find((t) => norm(bareTitle(t.title)) === bare);
    return hit ? hit.preview : null;
  }
  /** 30-sekundowy fragment (mp3) z Deezera. Dokładne dopasowanie tytuł+wykonawca, w ostateczności
   *  pierwszy wynik wyszukiwania (Deezer sortuje po trafności) — lepszy przybliżony fragment niż żaden. */
  function pickPreview(list, track, artist) {
    const ok = (list || []).filter((t) => t && t.preview);
    const hit = ok.find((t) => norm(t.title) === norm(track)) || ok[0];
    return matchPreview(ok, track, artist) || (hit && hit.preview) || null;
  }

  /** JSONP (Deezer nie wysyła nagłówków CORS, ale obsługuje wywołanie przez <script>). */
  function jsonp(url, timeoutMs = 7000) {
    return new Promise((resolve, reject) => {
      const cb = `__art${Math.random().toString(36).slice(2)}`;
      const s = document.createElement('script');
      const done = (v, err) => { clearTimeout(t); delete window[cb]; s.remove(); if (err) reject(err); else resolve(v); };
      const t = setTimeout(() => done(null, new Error('timeout')), timeoutMs);
      window[cb] = (d) => done(d);
      s.onerror = () => done(null, new Error('jsonp'));
      s.src = `${url}${url.includes('?') ? '&' : '?'}output=jsonp&callback=${cb}`;
      document.head.appendChild(s);
    });
  }

  function createLoader({ storage, fetchJson = jsonp, onChange = () => {}, now = Date.now, spacingMs = 130, parallel = 3, retryDays = 14 }) {
    // v2: starsze „nie ma obrazka” mogło być skutkiem limitu Deezera, więc z v1 bierzemy tylko znalezione.
    const KEY = 'ss_art_v2';
    let db = {};
    try {
      db = JSON.parse(storage.getItem(KEY) || 'null');
      if (!db) {
        db = Object.fromEntries(Object.entries(JSON.parse(storage.getItem('ss_art_v1') || '{}')).filter(([, e]) => e && e.u));
        if (storage.removeItem) storage.removeItem('ss_art_v1');
      }
    } catch { db = {}; }
    // Fragmenty spod „p:” szukane były z dopiskami w tytule, więc ich „brak” nic nie znaczy.
    for (const k of Object.keys(db)) if (k.startsWith('p:')) delete db[k];
    const queue = [];
    const waiting = new Map(); // klucz → czekający na wynik (findPreview)
    const queued = new Set();
    let running = 0, lastStart = 0, notifyTimer = null, idleResolvers = [], dirty = false;

    const aKey = (n) => `a:${norm(n)}`;
    const cKey = (ar, al) => `c:${norm(ar)}|${norm(al)}`;
    const known = (key) => db[key] && db[key].u;
    const pKey = (tr, ar) => `f:${norm(ar)}|${norm(tr)}`;
    /** Adresy fragmentów Deezera są podpisane i wygasają (hdnea=exp=…). Czas życia liczymy od pobrania,
     *  a przy źle ustawionym zegarze urządzenia przyjmujemy 10 minut. Minuta zapasu na odsłuch. */
    function expired({ u, t }) {
      const m = /[?&]hdnea=exp=(\d+)/.exec(u || '');
      if (!m) return false;
      const life = m[1] * 1000 - t;
      return now() - t > (life > 60_000 ? life - 60_000 : 600_000);
    }
    const fresh = (key) => db[key] && (db[key].u || now() - db[key].t < retryDays * 86_400_000);

    function save() { try { storage.setItem(KEY, JSON.stringify(db)); } catch { /* pełny magazyn — trudno */ } }
    function notify() {
      clearTimeout(notifyTimer);
      notifyTimer = setTimeout(() => { if (dirty) { dirty = false; save(); onChange(); } }, 600);
    }
    function checkIdle() { if (!running && !queue.length) { idleResolvers.forEach((r) => r()); idleResolvers = []; } }

    function pump() {
      while (running < parallel && queue.length) {
        const wait = lastStart + spacingMs - Date.now();
        if (wait > 0) { setTimeout(pump, wait); return; }
        lastStart = Date.now();
        const { key, url, pick, next } = queue.shift();
        running++;
        Promise.resolve().then(() => fetchJson(url))
          .then((d) => { if (!d || d.error) throw new Error('deezer'); return pick(d.data || []); }) // limit zapytań to nie „brak obrazka”
          .catch(() => undefined) // błąd sieci: nie zapamiętujemy, spróbujemy przy następnej wizycie
          .then((u) => {
            if (u === null && next) { // nic pod tym zapytaniem — od razu następne
              queue.unshift({ key, ...next });
              running--;
              pump();
              return;
            }
            if (u !== undefined) {
              db[key] = { u: u || null, t: now() };
              if (key.startsWith('f:')) save(); // fragmentu nie widać na stronie — bez przerysowania
              else { dirty = true; notify(); }
            }
            queued.delete(key);
            (waiting.get(key) || []).forEach((w) => (u === undefined ? w.reject(new Error('deezer')) : w.resolve(u || null)));
            waiting.delete(key);
            running--;
            pump();
            checkIdle();
          });
      }
      checkIdle();
    }
    function want(key, url, pick, next) {
      if (fresh(key) || queued.has(key)) return;
      queued.add(key);
      queue.push({ key, url, pick, next });
      pump();
    }
    function wantPreview(track, artist) {
      const plain = (s) => String(s).replace(/"/g, ' ').trim();
      const title = plain(bareTitle(track)), who = plain(artist);
      const url = (q) => `https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=10`;
      let rough = null; // przybliżony wynik pierwszego zapytania, gdy drugie nie da pewnego
      want(pKey(track, artist), url(`artist:"${who}" track:"${title}"`),
        (list) => { rough = pickPreview(list, track, artist); return matchPreview(list, track, artist); },
        { url: url(`${who} ${title}`), pick: (list) => matchPreview(list, track, artist) || rough });
    }

    return {
      /** Adres zdjęcia wykonawcy z pamięci (albo null); brakujące zleca do pobrania. */
      artist(name) {
        if (!name) return null;
        const key = aKey(name);
        if (known(key)) return db[key].u;
        want(key, `https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=5`, (list) => pickArtist(list, name));
        return null;
      },
      /** Adres okładki albumu z pamięci (albo null); brakujące zleca do pobrania. Bez albumu szuka po utworze. */
      cover(artist, album, track) {
        if (!artist || (!album && !track)) return null;
        if (album) {
          const key = cKey(artist, album);
          if (known(key)) return db[key].u;
          if (!fresh(key)) {
            want(key, `https://api.deezer.com/search/album?q=${encodeURIComponent(`artist:"${artist}" album:"${album}"`)}&limit=10`, (list) => pickAlbum(list, artist, album));
            return null;
          }
        }
        if (!track) return null;
        const key = `t:${norm(artist)}|${norm(track)}`;
        if (known(key)) return db[key].u;
        want(key, `https://api.deezer.com/search/track?q=${encodeURIComponent(`artist:"${artist}" track:"${track}"`)}&limit=10`, (list) => pickTrack(list, artist, track));
        return null;
      },
      /** Adres 30-sekundowego fragmentu (mp3) z pamięci (albo null); brakujący zleca do pobrania. */
      preview(track, artist) {
        if (!track || !artist) return null;
        const key = pKey(track, artist);
        if (known(key)) {
          if (!expired(db[key])) return db[key].u;
          delete db[key];
        }
        wantPreview(track, artist);
        return null;
      },
      /** To samo, ale z czekaniem i bez kolejki (ktoś właśnie dotknął przycisku). null = Deezer go nie ma, wyjątek = brak odpowiedzi. */
      findPreview(track, artist) {
        const url = this.preview(track, artist);
        const key = pKey(track, artist);
        if (url || !queued.has(key)) return Promise.resolve(url);
        const at = queue.findIndex((q) => q.key === key);
        if (at > 0) queue.unshift(queue.splice(at, 1)[0]);
        return new Promise((resolve, reject) => waiting.set(key, [...(waiting.get(key) || []), { resolve, reject }]));
      },
      /** Zapomina adres, który nie zagrał. */
      dropPreview(track, artist) { delete db[pKey(track, artist)]; },
      whenIdle() { return running || queue.length ? new Promise((r) => idleResolvers.push(r)) : Promise.resolve(); },
      flush() { clearTimeout(notifyTimer); if (dirty) { dirty = false; save(); onChange(); } }
    };
  }

  /**
   * Przewodni kolor obrazka (dane RGBA z canvas) jako tło pod biały tekst: { h, s, l } (0–360, 0–1, 0–1).
   * Wygrywa najmocniej obecny odcień; obrazek bez koloru daje szarość. Jasność jest przycięta tak,
   * żeby biały tekst miał kontrast co najmniej 6:1.
   */
  function dominantColor(data) {
    const bins = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    let n = 0, chroma = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const max = Math.max(r, g, b), c = max - Math.min(r, g, b);
      n++;
      chroma += c;
      if (c < 0.08) continue;
      const bin = bins[Math.floor(hueOf(r, g, b, max, c) / 15) % 24];
      bin.w += c; bin.r += r * c; bin.g += g * c; bin.b += b * c;
    }
    if (!n) return null;
    if (chroma / n < 0.04) return { h: 0, s: 0, l: 0.25 };
    // Sąsiednie odcienie liczą się razem, żeby kolor na granicy przedziałów nie przegrał z mniejszym.
    const near = (i) => [bins[(i + 23) % 24], bins[i], bins[(i + 1) % 24]];
    let best = 0, bestW = -1;
    bins.forEach((_, i) => { const w = near(i).reduce((a, x) => a + x.w, 0); if (w > bestW) { bestW = w; best = i; } });
    const sum = near(best).reduce((a, x) => ({ w: a.w + x.w, r: a.r + x.r, g: a.g + x.g, b: a.b + x.b }), { w: 0, r: 0, g: 0, b: 0 });
    const r = sum.r / sum.w, g = sum.g / sum.w, b = sum.b / sum.w;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), c = max - min, l0 = (max + min) / 2;
    const h = Math.round(hueOf(r, g, b, max, c));
    const s = Math.min(0.65, c / (1 - Math.abs(2 * l0 - 1)));
    let l = Math.min(0.42, Math.max(0.24, l0));
    while (l > 0.12 && 1.05 / (luminance(h, s, l) + 0.05) < 6) l -= 0.01;
    return { h, s: Math.round(s * 100) / 100, l: Math.round(l * 100) / 100 };
  }
  function hueOf(r, g, b, max, c) {
    if (!c) return 0;
    const h = max === r ? ((g - b) / c + 6) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
    return h * 60;
  }
  function luminance(h, s, l) {
    const a = s * Math.min(l, 1 - l);
    const ch = (k0) => {
      const k = (k0 + h / 30) % 12;
      const v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(0) + 0.7152 * ch(8) + 0.0722 * ch(4);
  }

  /** Kolor obrazka spod adresu; null, gdy serwer nie pozwala odczytać pikseli (CORS) albo nie ma sieci. */
  function imageColor(url) {
    return new Promise((resolve) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.referrerPolicy = 'no-referrer';
      im.onerror = () => resolve(null);
      im.onload = () => {
        try {
          const cv = document.createElement('canvas');
          cv.width = cv.height = 32;
          const ctx = cv.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(im, 0, 0, 32, 32);
          resolve(dominantColor(ctx.getImageData(0, 0, 32, 32).data));
        } catch { resolve(null); }
      };
      im.src = url;
    });
  }

  /** Najlepiej pasujący album z wyszukiwarki: ten sam wykonawca i tytuł (dopisek typu „Deluxe” może się różnić). */
  function matchAlbum(list, artist, album) {
    const bare = (s) => norm(String(s || '').replace(/\s*[([].*?[)\]]/g, '')) || norm(s);
    const mine = (list || []).filter((a) => a && norm(a.artist && a.artist.name) === norm(artist));
    return mine.find((a) => norm(a.title) === norm(album)) || mine.find((a) => bare(a.title) === bare(album)) || null;
  }

  /**
   * Pełna lista tytułów albumu z Deezera; null, gdy go tam nie ma. Wynik zostaje na urządzeniu (też „brak”).
   * Błąd sieci albo limit zapytań rzuca wyjątek i nie jest zapamiętywany.
   */
  function createTracklists({ storage, fetchJson = jsonp, now = Date.now, retryDays = 30 }) {
    const KEY = 'ss_albumy_v1';
    let db = {};
    try { db = JSON.parse(storage.getItem(KEY) || '{}') || {}; } catch { db = {}; }
    const get = async (url) => {
      const d = await fetchJson(url);
      if (!d || d.error || !Array.isArray(d.data)) throw new Error('deezer');
      return d.data;
    };
    return async (artist, album) => {
      const key = `${norm(artist)}|${norm(album)}`;
      const old = db[key];
      if (old && (old.l || now() - old.t < retryDays * 86_400_000)) return old.l;
      const hit = matchAlbum(await get(`https://api.deezer.com/search/album?q=${encodeURIComponent(`artist:"${artist}" album:"${album}"`)}&limit=10`), artist, album);
      const list = hit ? (await get(`https://api.deezer.com/album/${encodeURIComponent(hit.id)}/tracks?limit=100`)).map((t) => t && t.title).filter(Boolean) : null;
      db[key] = { l: list && list.length ? list : null, t: now() };
      try { storage.setItem(KEY, JSON.stringify(db)); } catch { /* pełny magazyn — trudno */ }
      return db[key].l;
    };
  }

  const API = { matchAlbum, createTracklists, norm, pickArtist, pickAlbum, pickTrack, pickPreview, matchPreview, jsonp, createLoader, dominantColor, imageColor };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.SpotiArt = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
