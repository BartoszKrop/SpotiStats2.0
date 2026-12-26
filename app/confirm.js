/*
 * SpotiStats — Potwierdzenie usunięcia: co zostaje, co przepadnie. Zamiast okienka przeglądarki.
 * Najważniejsze: askRemove.
 */
'use strict';

let confirmDone = null;
/** Zwraca Promise<boolean>. Głównym przyciskiem jest „Zostaw”. */
function askRemove({ title, plays, keeps, loses, remove }) {
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-body').innerHTML = `<p class="panel-text"><b>${nf.format(plays)}</b> ${plural(plays, 'odsłuch', 'odsłuchy', 'odsłuchów')}</p>
    ${keeps.length ? `<h3 class="confirm-h">Co zostaje</h3><ul class="confirm-list">${keeps.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    <h3 class="confirm-h">Co przepadnie</h3><ul class="confirm-list">${loses.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  document.getElementById('confirm-remove').textContent = remove;
  openDialog('confirm-dialog');
  document.getElementById('confirm-keep').focus({ preventScroll: true });
  return new Promise((resolve) => {
    if (confirmDone) confirmDone(false);
    confirmDone = resolve;
  });
}
function answerConfirm(yes) {
  const done = confirmDone;
  confirmDone = null;
  if (done) done(yes);
}
/** Lista „co zostaje / co przepadnie” z tego, co wiadomo o koncie. */
function removalFacts(from) {
  const acc = accountOf(state.slot);
  const auto = Boolean(acc.connectedAt);
  if (from === 'phone') {
    return {
      keeps: [...(acc.export ? ['Kopia na GitHubie (wróci przy następnym otwarciu)'] : []), ...(auto ? ['Odsłuchy zebrane przez automat'] : []), 'Eksport na stronie Spotify możesz pobrać ponownie'],
      loses: [acc.export ? 'Zapis eksportu w tej przeglądarce' : 'Wgrany eksport — nie ma kopii na GitHubie']
    };
  }
  return {
    keeps: [...(hasExport() ? ['Eksport w tej przeglądarce'] : []), ...(auto ? ['Odsłuchy zebrane przez automat'] : [])],
    loses: ['Kopia eksportu na GitHubie', ...(hasExport() ? [] : ['Na tym urządzeniu nie ma drugiego egzemplarza'])]
  };
}
function wireConfirm() {
  document.getElementById('confirm-keep').addEventListener('click', () => closeDialog('confirm-dialog'));
  document.getElementById('confirm-remove').addEventListener('click', () => { answerConfirm(true); closeDialog('confirm-dialog'); });
}
