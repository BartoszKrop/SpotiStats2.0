/*
 * SpotiStats — wspólne rzeczy do obrazków 1080×1920 (podsumowanie roku, karta wykonawcy): wczytanie zdjęcia,
 * pędzel z dopasowaniem napisów, wysyłanie albo pobranie. Do tego sam obrazek wykonawcy.
 */
(function (root) {
  'use strict';

  const W = 1080, H = 1920, L = 84;
  const GREEN = '#1ed760', GREY = '#b3b3b3', DIM = '#8a8a8a';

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
  /** Zdjęcie w większym rozmiarze, a gdy go nie ma, to zwykłe. */
  const loadPhoto = async (url) => (url ? (await loadImage(bigUrl(url))) || loadImage(url) : null);

  /** Puste płótno i pomocnicy do napisów. */
  function brush() {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const c = canvas.getContext('2d');
    c.fillStyle = '#121212';
    c.fillRect(0, 0, W, H);
    const font = (size, weight = 800) => { c.font = `${weight} ${size}px -apple-system, 'Helvetica Neue', 'Segoe UI', Roboto, Arial, sans-serif`; };
    return {
      canvas, c, font,
      text(t, x, y, size, color = '#fff', weight = 800) { font(size, weight); c.fillStyle = color; c.fillText(t, x, y); },
      /** Ucina napis z wielokropkiem (krój ustawiony wcześniej). */
      fit(t, width) {
        if (c.measureText(t).width <= width) return t;
        const chars = [...t];
        while (chars.length > 1 && c.measureText(`${chars.join('').trimEnd()}…`).width > width) chars.pop();
        return `${chars.join('').trimEnd()}…`;
      },
      /** Zmniejsza krój, aż napis zmieści się na szerokość. */
      shrink(t, width, size, min, weight = 800) { for (font(size, weight); size > min && c.measureText(t).width > width; size -= 4) font(size - 4, weight); return size; },
      /** Zdjęcie na całą szerokość do wysokości top, u dołu wtopione w tło. */
      photo(img, top) {
        const k = Math.max(W / img.naturalWidth, top / img.naturalHeight);
        const w = img.naturalWidth * k, h = img.naturalHeight * k;
        c.save(); c.beginPath(); c.rect(0, 0, W, top); c.clip();
        c.drawImage(img, (W - w) / 2, (top - h) * 0.3, w, h);
        c.restore();
        const g = c.createLinearGradient(0, 0, 0, top);
        g.addColorStop(0, 'rgba(18,18,18,0.3)'); g.addColorStop(0.4, 'rgba(18,18,18,0.1)'); g.addColorStop(1, '#121212');
        c.fillStyle = g;
        c.fillRect(0, 0, W, top + 1);
      },
      block(color, top) { c.fillStyle = color; c.fillRect(0, 0, W, top); }
    };
  }

  /** Najlepsze miejsce w rocznej topce: { rank, year } (przy remisie najnowszy rok) albo null. */
  const bestRank = (years) => years.filter((y) => y.rank).sort((a, b) => a.rank - b.rank || b.year - a.year).map(({ rank, year }) => ({ rank, year }))[0] || null;

  /** d: { name, est, minutes, plays, playsLabel, since, best: bestRank(), tracks: [{ name, plays }] } */
  function drawArtist(d, img, { nf }) {
    const b = brush();
    const top = 1040;
    if (img) b.photo(img, top); else b.block(GREEN, 860);
    const size = b.shrink(d.name, W - 2 * L, 150, 56, 900);
    b.font(size, 900);
    const name = b.fit(d.name, W - 2 * L);
    b.text('Mój wykonawca', L, (img ? 940 : 770) - size - 18, 44, img ? '#fff' : '#000', 700);
    b.text(name, L - 4, img ? 940 : 770, size, img ? '#fff' : '#000', 900);

    const mins = `${d.est ? '≈ ' : ''}${nf.format(d.minutes)}`;
    const ms = b.shrink(mins, 620, 132, 80, 900);
    b.text(mins, L, 1120, ms, GREEN, 900);
    const mw = b.c.measureText(mins).width;
    b.text('minut razem', L + mw + 26, 1120, 44, '#fff', 700);

    const facts = [[nf.format(d.plays), d.playsLabel], ...(d.best ? [[`#${nf.format(d.best.rank)}`, `w topce ${d.best.year}`]] : []), [String(d.since), 'słucham od']];
    facts.forEach(([v, l], i) => {
      const x = L + i * 310;
      b.text(v, x, 1270, b.shrink(v, 280, 76, 40));
      b.text(l, x, 1316, 32, GREY, 600);
    });

    d.tracks.forEach((t, i) => {
      const y = i ? 1546 + i * 72 : 1500;
      if (!i) b.text('Ulubiony utwór', L, 1420, 34, GREY, 700);
      const count = `${nf.format(t.plays)} odtw.`;
      b.font(i ? 32 : 40, 700);
      const cw = b.c.measureText(count).width;
      b.text(count, W - L - cw, y, i ? 32 : 40, i ? GREY : GREEN, 700);
      b.font(i ? 38 : 60, i ? 700 : 800);
      b.text(b.fit(t.name, W - 2 * L - cw - 40), L, y, i ? 38 : 60, i ? '#d0d0d0' : '#fff', i ? 700 : 800);
    });
    b.text('SpotiStats', L, 1790, 32, DIM, 600);
    return b.canvas;
  }

  const toFile = (canvas, name) => new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ? { file: new File([blob], name, { type: 'image/png' }), url: URL.createObjectURL(blob) } : null), 'image/png'));
  const canShare = () => {
    try { return Boolean(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.png', { type: 'image/png' })] })); } catch { return false; }
  };
  /** Wysyła gotowy plik (iPhone wymaga tego od razu po stuknięciu) albo go pobiera. Zwraca true, gdy pobrano. */
  async function send({ file, url }) {
    if (canShare()) {
      try { await navigator.share({ files: [file] }); return false; } catch (err) { if (err && err.name === 'AbortError') return false; }
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    return true;
  }

  const API = { W, H, L, GREEN, bigUrl, loadImage, loadPhoto, brush, bestRank, drawArtist, toFile, canShare, send };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.SpotiPoster = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
