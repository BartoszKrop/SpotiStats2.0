/*
 * SpotiStats — Ruch: wiersze zamieniają się miejscami (FLIP) i zdjęcie rośnie przy otwieraniu karty.
 * Tylko transform i opacity; przy prefers-reduced-motion nic się nie rusza.
 */
'use strict';

// ─── WIERSZE ZAMIENIAJĄ SIĘ MIEJSCAMI
const FLIP_MS = 550;
const FLIP_MAX = 12;
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
let flipping = false; // wtedy enter() nie animuje wejścia list
const FLIP_ROWS = '.section:not(.hidden) li[data-artist], .section:not(.hidden) li[data-key], .section:not(.hidden) .star, .section:not(.hidden) .artist-card';
/** Wiersz -> miejsce na ekranie. Klucz: sekcja i lista, bo ten sam utwór bywa w kilku naraz. */
function rowPositions() {
  const out = new Map();
  for (const el of document.querySelectorAll(FLIP_ROWS)) {
    const list = el.closest('.section > div') || el.parentElement;
    const id = `${el.closest('.section').id}|${list.id || list.className}|${el.dataset.key || el.dataset.artist}`;
    if (!out.has(id)) out.set(id, { el, rect: el.getBoundingClientRect() });
  }
  return out;
}
const onScreen = (r) => r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
function flipRender(draw) {
  if (reduceMotion() || !document.body.animate) { draw(); return; }
  const before = rowPositions();
  flipping = true;
  try { draw(); } finally { flipping = false; }
  const after = rowPositions();
  let left = FLIP_MAX;
  for (const [id, now] of after) {
    const old = before.get(id);
    if (!left || (!onScreen(now.rect) && !(old && onScreen(old.rect)))) continue;
    const dx = old ? old.rect.left - now.rect.left : 0, dy = old ? old.rect.top - now.rect.top : 28;
    if (old && !dx && !dy) continue;
    left--;
    now.el.animate([{ transform: `translate(${dx}px, ${dy}px)`, opacity: old ? 1 : 0 }, { transform: 'none', opacity: 1 }], { duration: FLIP_MS, easing: EASE });
  }
  // Znikające gasną w swoim dawnym miejscu.
  for (const [id, old] of before) {
    if (after.has(id) || !left || !onScreen(old.rect)) continue;
    left--;
    const ghost = document.createElement('ol');
    ghost.className = 'flip-ghost tracklist';
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.cssText = `left:${old.rect.left}px;top:${old.rect.top}px;width:${old.rect.width}px;height:${old.rect.height}px`;
    ghost.appendChild(old.el.cloneNode(true));
    document.body.appendChild(ghost);
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, easing: 'ease-out' }).onfinish = () => ghost.remove();
  }
}

// ─── ZDJĘCIE ROŚNIE
const ZOOM_MS = 420;
let lastTap = null; // wiersz, z którego otwarto kartę
document.addEventListener('click', (e) => {
  const row = e.target.closest('[data-artist], [data-key]');
  if (row && !row.closest('#artist-sheet')) lastTap = row;
}, true);
/** Przekształcenie, które nakłada element `el` na prostokąt `r`. */
function overlay(el, r) {
  const now = el.getBoundingClientRect();
  return `translate(${r.left - now.left}px, ${r.top - now.top}px) scale(${r.width / now.width}, ${r.height / now.height})`;
}
const rowPicture = (row) => row && row.isConnected && row.querySelector('.avatar');
/** Wołane tuż po otwarciu okna; zwraca wiersz źródłowy, jeśli zdjęcie ma z niego wyrosnąć. */
function zoomIn(sheet) {
  const pic = rowPicture(lastTap);
  const from = pic && pic.getBoundingClientRect();
  if (reduceMotion() || !from || !onScreen(from) || !sheet.animate) { sheet.classList.remove('sheet--zoom'); return null; }
  sheet.classList.add('sheet--zoom');
  const origin = lastTap;
  // Karta rysuje się zaraz po openSheet, więc zdjęcie w niej mierzymy klatkę później.
  requestAnimationFrame(() => {
    const big = sheet.querySelector('.sheet__body > :not(.hidden) .avatar--item');
    if (!big) return;
    big.style.transformOrigin = '0 0';
    big.animate([{ transform: overlay(big, from) }, { transform: 'none' }], { duration: ZOOM_MS, easing: EASE });
  });
  return origin;
}
/** Z powrotem do wiersza, o ile nadal go widać; inaczej zwykłe wygaszenie. Zwraca czas trwania. */
function zoomOut(sheet, origin) {
  const pic = rowPicture(origin), big = sheet.querySelector('.sheet__body > :not(.hidden) .avatar--item');
  const to = pic && pic.getBoundingClientRect();
  if (!big || !to || !onScreen(to) || sheet.querySelector('.sheet__body').scrollTop > 120) { sheet.classList.remove('sheet--zoom'); return 220; }
  sheet.classList.add('sheet--zoom');
  big.style.transformOrigin = '0 0';
  big.animate([{ transform: 'none' }, { transform: overlay(big, to) }], { duration: ZOOM_MS, easing: EASE, fill: 'forwards' });
  setTimeout(() => big.getAnimations().forEach((a) => a.cancel()), ZOOM_MS + 30);
  return ZOOM_MS;
}
