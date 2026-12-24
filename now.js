/*
 * SpotiStats — „Teraz gra”: pasek na Przeglądzie z utworem, który właśnie leci na Spotify, i Twoją historią z nim.
 * Działa tylko po połączeniu konta w „Odtwarzanie Spotify” (player.js). Pyta wyłącznie wtedy, gdy strona jest na ekranie.
 */
(function (root) {
  'use strict';

  const A = root.SpotiAnalytics || (typeof require === 'function' ? require('./analytics.js') : null);

  /** Odpowiedź /me/player/currently-playing → utwór albo null (pauza, reklama, podcast, nic). */
  function parse(json) {
    const it = json && json.is_playing && json.item;
    if (!it || it.type !== 'track' || !it.name) return null;
    const names = [...((it.album && it.album.artists) || []), ...(it.artists || [])].map((a) => a.name).filter(Boolean);
    if (!names.length) return null;
    const pics = ((it.album && it.album.images) || []).slice().sort((a, b) => (a.width || 0) - (b.width || 0));
    const pic = pics.find((p) => (p.width || 0) >= 88) || pics[pics.length - 1];
    return {
      name: it.name, artists: [...new Set(names)], by: (it.artists || []).map((a) => a.name).join(', ') || names[0], album: (it.album && it.album.name) || '',
      cover: pic ? pic.url : '', left: Math.max(0, (it.duration_ms || 0) - (json.progress_ms || 0))
    };
  }

  /**
   * Który to raz i od kiedy. Eksport zna wykonawcę albumu, Spotify podaje też gości, więc bierzemy tego, z którym utwór
   * był słuchany najczęściej. Trwającego odsłuchu nie ma jeszcze w historii, stąd +1.
   */
  function history(rows, item) {
    const keys = new Map(item.artists.map((artist) => [A.keyOf('track', { track: item.name, artist }), { artist, plays: 0, first: null }]));
    const known = new Set();
    for (const r of rows) {
      if (item.artists.includes(r.artist)) known.add(r.artist);
      const k = keys.get(A.trackKey(r));
      if (!k || r.ms < A.MIN_STREAM_MS) continue;
      if (k.first === null) k.first = r.t;
      k.plays++;
    }
    let best = null, key = null;
    for (const [k, v] of keys) if (!best || v.plays > best.plays) { best = v; key = k; }
    return { key: best.plays ? key : null, plays: best.plays, nth: best.plays + 1, first: best.first, artist: item.artists.find((a) => known.has(a)) || null };
  }

  /** Za ile zapytać znowu (ms): tuż po końcu utworu, ale co najmniej raz na 45 s, bo utwór można przełączyć. */
  const nextIn = (item) => (item ? Math.min(45_000, Math.max(5_000, item.left + 2_000)) : 60_000);

  function create({ rows, nf, esc, player, active, openTrack, openArtist }) {
    const el = document.getElementById('now-strip');
    let item = null, timer = null, busy = false, asked = 0, wait = 0, memo = { rows: null, item: null, h: null };

    function draw() {
      const on = Boolean(item && rows().length && active());
      el.classList.toggle('hidden', !on);
      if (!on) return;
      if (memo.rows !== rows() || memo.item !== item) memo = { rows: rows(), item, h: history(rows(), item) };
      const h = memo.h;
      const html = `${item.cover ? `<img src="${esc(item.cover)}" alt="" width="48" height="48" referrerpolicy="no-referrer">` : ''}
        <span class="now__text"><span class="now__kick"><i class="now__eq" aria-hidden="true"><b></b><b></b><b></b></i>Teraz gra</span><span class="track-name">${esc(item.name)}</span><span class="track-sub">${esc(item.by)}</span></span>
        <span class="now__hist">${h.plays ? `<b>${nf.format(h.nth)}. odsłuch</b><small>pierwszy raz w ${new Date(h.first).getFullYear()}</small>` : `<b>Pierwszy raz</b><small>${h.artist ? 'nowy utwór' : 'nowy wykonawca'}</small>`}</span>`;
      if (el._html !== html) { el._html = html; el.innerHTML = html; }
      el.disabled = !h.key && !h.artist;
    }
    async function ask() {
      clearTimeout(timer);
      if (busy) return;
      if (!player.isConnected()) item = null;
      draw();
      if (!active() || !player.isConnected() || document.visibilityState !== 'visible') return; // wznowi sync()
      busy = true;
      asked = Date.now();
      try {
        const next = parse(await player.apiFetch('/me/player/currently-playing'));
        if (!next || !item || next.name !== item.name || next.by !== item.by) item = next; else item.left = next.left;
        wait = nextIn(item);
      } catch { item = null; wait = 300_000; /* brak sieci, limit albo cofnięta zgoda: odpuszczamy na 5 minut */ }
      busy = false;
      draw();
      timer = setTimeout(ask, wait);
    }
    /** Po przerysowaniu strony (nowe dane, inne konto) i po powrocie do aplikacji. */
    function sync() {
      draw();
      clearTimeout(timer);
      timer = setTimeout(ask, Math.max(0, asked + wait - Date.now()));
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') { clearTimeout(timer); return; }
      if (wait < 300_000) wait = 3_000; // po powrocie z aplikacji Spotify pytamy od razu
      sync();
    });
    el.addEventListener('click', () => {
      const h = memo.h;
      if (h && h.key) openTrack(h.key); else if (h && h.artist) openArtist(h.artist);
    });
    return { sync, ask };
  }

  const API = { parse, history, nextIn, create };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.SpotiNow = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
