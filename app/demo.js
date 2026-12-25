/*
 * SpotiStats — Dane przykładowe („Pokaż na danych przykładowych”).
 * Najważniejsze: demoRows, DEMO_MUSIC.
 */
'use strict';

// ─── DEMO
/** Lata i gatunki do danych przykładowych (prawdziwe zbiera automat: scripts/muzyka.mjs). */
const DEMO_MUSIC = {
  wykonawcy: {},
  albumy: Object.fromEntries([
    ['Taco Hemingway', 2018, 'Rap/Hip Hop'], ['Daft Punk', 2001, 'Electro'], ['Dawid Podsiadło', 2018, 'Pop'], ['Tame Impala', 2015, 'Alternative'], ['Dua Lipa', 2020, 'Pop'], ['Arctic Monkeys', 2013, 'Rock'],
    ['sanah', 2020, 'Pop'], ['The Weeknd', 2020, 'R&B'], ['Kendrick Lamar', 2017, 'Rap/Hip Hop'], ['Mata', 2020, 'Rap/Hip Hop'], ['Billie Eilish', 2019, 'Alternative'], ['Fred again..', 2022, 'Electro'], ['Moderat', 2013, 'Electro'],
    ['Bonobo', 1999, 'Electro'], ['Quebonafide', 2018, 'Rap/Hip Hop'], ['Charli xcx', 2024, 'Pop'], ['Laufey', 1985, 'Jazz'], ['Chappell Roan', 2023, 'Pop'],
    ['Dawid Podsiadło', 2022, 'Pop', 'Lata dwudzieste'], ['Kendrick Lamar', 2024, 'Rap/Hip Hop', 'GNX']
  ].map(([a, y, g, album]) => [`${a}|${album || `${a} — album`}`.toLowerCase(), { y, g: [g] }]))
};
function demoRows(seed = 7, friend = false) {
  const artists = [
    ['Taco Hemingway', ['Następna stacja', 'Polskie tango', 'Deszcz na betonie']],
    ['Daft Punk', ['Get Lucky', 'One More Time', 'Instant Crush']],
    ['Dawid Podsiadło', ['Małomiasteczkowy', 'Nie ma fal', 'Post']],
    ['Tame Impala', ['The Less I Know The Better', 'Borderline']],
    ['Dua Lipa', ['Levitating', 'Houdini']],
    ['Arctic Monkeys', ['Do I Wanna Know?', '505']],
    ['sanah', ['Szampan', 'Ten Stan']],
    ['The Weeknd', ['Blinding Lights', 'Save Your Tears']],
    ['Kendrick Lamar', ['HUMBLE.', 'Not Like Us']],
    ['Mata', ['Patointeligencja', 'Kiss cam']],
    ['Billie Eilish', ['BIRDS OF A FEATHER', 'bad guy']],
    ['Fred again..', ['Delilah', 'Marea']],
    // Odkrycia w czasie: te osoby pojawiają się dopiero „n dni temu”.
    ['Moderat', ['A New Error', 'Bad Kingdom'], null, 400], // zapomniani: przestali lecieć 400 dni temu
    ['Bonobo', ['Kerala', 'Cirrus'], 420],
    ['Quebonafide', ['Candy', 'Bubbletea'], 300],
    ['Charli xcx', ['360', 'Von dutch'], 190],
    ['Laufey', ['From The Start', 'Valentine'], 90],
    ['Chappell Roan', ['Pink Pony Club', 'Good Luck, Babe!'], 30]
  ];
  if (friend) {
    artists.reverse();
    for (const [name, extra] of [['Mata', ['Schodki']], ['Daft Punk', ['Around the World', 'Digital Love']], ['Laufey', ['Bewitched']]]) artists.find((x) => x[0] === name)[1].push(...extra);
  }
  const now = Date.now();
  const rows = [];
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let day = 730; day >= 0; day--) {
    const phase = day / 730;
    const n = 3 + Math.floor(rnd() * 14);
    for (let k = 0; k < n; k++) {
      // Gusta zmieniają się w czasie — żeby wykresy miały co pokazać.
      const weights = artists.map((a, i) => ((a[2] && day > a[2]) || (a[3] && day < a[3]) ? 0 : Math.max(0.05, 1 / (i + 1) + (i % 3 === 0 ? (1 - phase) * 0.6 : i % 3 === 1 ? phase * 0.5 : Math.sin(phase * 9 + i) * 0.2))));
      let pick = rnd() * weights.reduce((a, b) => a + b, 0), i = 0;
      while ((pick -= weights[i]) > 0) i++;
      const [artist, tracks] = artists[i];
      const track = tracks[Math.floor(rnd() * tracks.length)];
      const ms = rnd() < 0.15 ? 3000 + Math.floor(rnd() * 20000) : 140000 + Math.floor(rnd() * 100000);
      rows.push({ t: now - day * 86_400_000 - Math.floor(rnd() * 86_400_000), artist, track, album: `${artist} — album`, uri: `demo:${artist}:${track}`, ms, skip: rnd() < 0.12 ? 1 : 0, plat: rnd() < 0.7 ? 'phone' : 'pc', cc: day > 200 && day < 214 ? 'IT' : day > 500 && day < 506 ? 'DE' : 'PL' });
    }
  }
  // Album słuchany ciągiem co kilkanaście dni i drugi, z którego leci głównie jeden hit.
  const album = (day, artist, name, tracks) => tracks.forEach((track, k) => rows.push({ t: now - day * 86_400_000 - (tracks.length - k) * 210_000, artist, track, album: name, uri: `demo:${artist}:${track}`, ms: 200_000, skip: 0, plat: 'phone', cc: day > 200 && day < 214 ? 'IT' : 'PL' }));
  if (!friend) {
    for (let day = 5; day < 700; day += 11) album(day, 'Dawid Podsiadło', 'Lata dwudzieste', ['D I A B E Ł', 'Post', 'mori', 'Halo', 'To co masz Ty!', 'Tazosy']);
    for (let day = 3; day < 120; day += 3) album(day, 'Kendrick Lamar', 'GNX', [day % 2 ? 'luther' : 'tv off']);
    for (const [d, t] of [[9, 'squabble up'], [40, 'wacced out murals'], [80, 'gloria']]) album(d, 'Kendrick Lamar', 'GNX', [t]);
  }
  rows.sort((a, b) => a.t - b.t);
  return rows;
}
