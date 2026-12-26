/*
 * SpotiStats — Dwie wskazówki na podium przy pierwszym wejściu z danymi.
 * Najważniejsze: renderHints.
 */
'use strict';

const HINTS_KEY = 'ss_hints_seen';
function hintsSeen() { try { return Boolean(localStorage.getItem(HINTS_KEY)); } catch { return true; } }
function renderHints() {
  const show = !hintsSeen() && state.rows.length > 0;
  for (const el of document.querySelectorAll('.coach')) el.classList.toggle('hidden', !show);
}
function setHintsSeen(seen) {
  try { if (seen) localStorage.setItem(HINTS_KEY, '1'); else localStorage.removeItem(HINTS_KEY); } catch { /* ignoruj */ }
  renderHints();
}
function wireHints() {
  document.getElementById('coach-ok').addEventListener('click', () => setHintsSeen(true));
  document.getElementById('btn-hints').addEventListener('click', () => {
    closeMenu();
    setHintsSeen(false);
    goTab('home');
    document.getElementById('sec-top').scrollIntoView({ block: 'start', behavior: 'instant' });
  });
}
