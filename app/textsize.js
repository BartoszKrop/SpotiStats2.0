/*
 * SpotiStats — „Wielkość tekstu”: cztery stopnie, mnożnik --ts dla pisma i zdjęć w wierszach.
 * Najważniejsze: applyTextSize.
 */
'use strict';

function applyTextSize() {
  const root = document.documentElement;
  root.style.setProperty('--ts', state.textSize);
  root.classList.toggle('big-text', Number(state.textSize) > 1.1);
  syncSeg('text-size', 'size', state.textSize);
}
function wireTextSize() {
  applyTextSize();
  document.getElementById('text-size').addEventListener('click', (e) => {
    const b = e.target.closest('[data-size]');
    if (!b) return;
    state.textSize = b.dataset.size;
    savePrefs();
    applyTextSize();
    markSaved(document.getElementById('text-saved'));
  });
}
