/*
 * SpotiStats — Jeden stos widoków na wierzchu (karty, okna, wyszukiwarka, podsumowanie) i przycisk „wstecz”.
 * Najważniejsze: navPush, navRemove, navBack, navCloseAll.
 */
'use strict';

// ─── STOS WIDOKÓW
// Każdy widok to { kind, key, scroll, close() }. Historia przeglądarki ma tyle wpisów, ile widoków na stosie;
// wyrównujemy je po chwili (navSync), więc „zamknij jedno i otwórz drugie” w tym samym kliknięciu nic nie psuje.
const navStack = [];
let navFlying = false; // czekamy na popstate po własnym history.go()
let navQueued = false;
const navDepth = () => (history.state && history.state.nav) || 0;
const navTop = () => navStack[navStack.length - 1] || null;
function navSync() {
  navQueued = false;
  if (navFlying) return;
  try {
    const have = navDepth();
    if (have < navStack.length) {
      for (let i = have; i < navStack.length; i++) history.pushState({ nav: i + 1, kind: navStack[i].kind, key: navStack[i].key || null, scroll: navStack[i].scroll || 0 }, '');
    } else if (have > navStack.length) {
      navFlying = true;
      history.go(navStack.length - have);
    }
  } catch { navFlying = false; /* bez historii zostają przyciski zamykania */ }
}
function navLater() {
  if (navQueued) return;
  navQueued = true;
  queueMicrotask(navSync);
}
function navPush(view) {
  navStack.push(view);
  navLater();
  return view;
}
/** Zdejmuje wskazany widok (z dowolnego miejsca stosu) i go zamyka. */
function navRemove(view) {
  const i = navStack.indexOf(view);
  if (i < 0) return;
  navStack.splice(i, 1);
  view.close();
  navLater();
}
const navBack = () => { if (navTop()) navRemove(navTop()); };
/** Przytrzymana strzałka i zmiana osoby: wszystko naraz. */
function navCloseAll() {
  while (navStack.length) navStack.pop().close();
  navLater();
}
window.addEventListener('popstate', () => {
  if (navFlying) { navFlying = false; navSync(); return; }
  const depth = navDepth();
  while (navStack.length > depth) navStack.pop().close();
  if (depth > navStack.length) navLater(); // „dalej” po zamknięciu: nie odtwarzamy, wracamy
});
