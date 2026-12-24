const test = require('node:test');
const assert = require('node:assert');
const S = require('./search.js');

const row = (artist, track, album, n = 1) => Array.from({ length: n }, (_, i) => ({ t: i, artist, track, album, uri: '', ms: 60_000 }));
const index = S.buildIndex([...row('Mata', 'Schodki', '100 dni do matury', 2), ...row('Dawid Podsiadło', 'Matematyka', 'Małomiasteczkowy', 9), ...row('Automata', 'Żółć', '', 20), ...row("Guns N' Roses", "Don't Cry", 'Use', 1)]);
const names = (q, kind) => S.find(index, q)[kind].map((x) => x.name);

test('find: polskie znaki, interpunkcja i kolejność trafień', () => {
  assert.deepEqual(names('PODSIADLO', 'artist'), ['Dawid Podsiadło']);
  assert.deepEqual(names('zolc', 'track'), ['Żółć']);
  assert.deepEqual(names('dont cry', 'track'), ["Don't Cry"]);
  assert.deepEqual(names('mata', 'artist'), ['Mata', 'Automata']); // dokładna nazwa przed częściej słuchaną
});

test('find: utwór po nazwie razem z wykonawcą, album bez nazwy pominięty, puste zapytanie bez wyników', () => {
  assert.deepEqual(names('mata schodki', 'track'), ['Schodki']);
  assert.deepEqual(names('schodki', 'artist'), []);
  assert.deepEqual(names('automata', 'album'), []);
  assert.deepEqual(names('  ', 'track'), []);
  assert.equal(S.find(index, 'a', { limit: 1 }).track.length, 1);
});
