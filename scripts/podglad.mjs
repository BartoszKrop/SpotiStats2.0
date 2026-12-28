/*
 * Sprawdzenie strony w prawdziwej przeglądarce na danych przykładowych (bez hasła i bez internetu).
 * Otwiera wszystkie zakładki, karty i okna, robi zrzuty i kończy się błędem, jeśli strona zgłosiła jakikolwiek błąd.
 *
 *   node scripts/podglad.mjs                       telefon, zrzuty w /tmp/podglad
 *   node scripts/podglad.mjs --komputer            szeroki ekran
 *   node scripts/podglad.mjs --tylko home,karta    wybrane widoki (nazwy: VIEWS poniżej)
 *   node scripts/podglad.mjs --do /tmp/przed       inny katalog
 *   node scripts/podglad.mjs --szer 360 --tekst 1.32   wąski telefon i duży tekst
 *
 * Obok każdego zrzutu zapisuje HTML widoku. Zegar jest stały, więc po porządkach w kodzie
 * `diff -r /tmp/przed /tmp/po --exclude='*.png'` pokazuje, czy coś się zmieniło.
 * Wymaga Playwrighta (w kontenerze Claude'a jest gotowy).
 */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const OUT = opt('--do') || '/tmp/podglad';
const ONLY = opt('--tylko') && opt('--tylko').split(',');
const DESKTOP = args.includes('--komputer');
const WIDTH = Number(opt('--szer')) || 390;
const SIZE = opt('--tekst'); // wielkość tekstu, np. 1.32
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const click = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
const tab = (id) => (page) => page.evaluate((t) => document.querySelector(`[data-go="${t}"]`).click(), id);
/** Nazwa widoku -> jak do niego dojść ze świeżo otwartej strony. */
const VIEWS = {
  pusty: null, // ekran pierwszego wejścia (bez danych przykładowych)
  usun: async (page) => { await page.evaluate(() => { state.exportRows = state.rows; document.getElementById('btn-clear-data').click(); }); },
  jak: async (page) => { await tab('habits')(page); await page.evaluate(() => drawUpTo('sec-trips')); await click(page, '[data-how=wyjazdy]'); },
  szacowane: async (page) => { await page.evaluate(() => { const n = state.rows.length; state.rows.slice(n - 120).forEach((r) => { r.est = 1; }); render(); }); },
  miejsca: async (page) => { await tab('time')(page); await click(page, '#time-view [data-view=places]'); },
  sesje: async (page) => { await page.evaluate(() => drawUpTo('sec-recent')); await click(page, '#recent-list summary'); await page.evaluate(() => document.getElementById('sec-recent').scrollIntoView()); },
  wyjazdy: async (page) => { await tab('habits')(page); await page.waitForTimeout(200); await page.evaluate(() => { drawUpTo('sec-trips'); document.getElementById('sec-trips').scrollIntoView(); }); },
  home: tab('home'),
  discover: tab('discover'),
  habits: tab('habits'),
  time: tab('time'),
  friends: tab('friends'),
  okresy: async (page) => { await tab('time')(page); await click(page, '#sec-time [data-view="compare"]'); },
  szukaj: (page) => click(page, '#btn-search'),
  karta: (page) => click(page, '#sec-top [data-artist]'),
  // „Posłuchaj” z podstawionym Deezerem: wynik po chwili gra na pasku, brak wyniku zostaje na pasku, nic nie otwiera Spotify.
  fragment: async (page) => {
    let found = true;
    await page.evaluate(() => { const t0 = Date.now(); Date.now = () => t0 + new Event('x').timeStamp; }); // stojący zegar wstrzymuje kolejkę zapytań
    await page.route('https://api.deezer.com/**', async (r) => {
      const q = new URL(r.request().url()).searchParams;
      await new Promise((ok) => setTimeout(ok, 500));
      const [, name, title] = /artist:"(.*)" track:"(.*)"/.exec(q.get('q')) || [];
      const data = found && title ? [{ title, artist: { name }, preview: await page.evaluate(() => SILENCE) }] : [];
      await r.fulfill({ contentType: 'text/javascript', body: `${q.get('callback')}(${JSON.stringify({ data })})` });
    });
    let opened = 0;
    page.context().on('page', () => { opened++; });
    await page.evaluate(() => { prefetchPreviews = () => {}; state.meta = { ...state.meta, demo: false }; });
    await click(page, '#ta-tabs [data-tab="tracks"]');
    const btn = page.locator('#sec-top a.listen-btn[data-kind="track"]:visible');
    const note = () => page.evaluate(() => [document.getElementById('mini-note').textContent, document.getElementById('mini-player').classList.contains('is-shown'), Boolean(previewPlayingKey)]);
    const expect = async (want, when) => { const got = JSON.stringify(await note()); if (got !== JSON.stringify(want)) throw new Error(`fragment, ${when}: ${got}`); };
    await btn.nth(0).click();
    await page.waitForTimeout(100);
    await expect(['Szukam fragmentu…', true, true], 'szukanie');
    await page.waitForFunction(() => /30 s/.test(document.getElementById('mini-note').textContent) && previewEl.currentTime > 0 && !previewEl.loop);
    found = false;
    const other = await btn.evaluateAll((all) => all.findIndex((b) => b.dataset.listenTrack !== all[0].dataset.listenTrack));
    await btn.nth(other).click();
    await page.waitForFunction(() => document.getElementById('mini-note').textContent === 'Brak fragmentu');
    await expect(['Brak fragmentu', true, false], 'brak');
    if (opened) throw new Error('fragment: otworzyło się nowe okno');
  },
  // Każde miejsce z „Posłuchaj” przy utworze: klik włącza pasek, pasek jest na wierzchu (także nad kartą i oknem) i da się nim zatrzymać.
  fragmenty: async (page) => {
    await page.evaluate(() => { const t0 = Date.now(); Date.now = () => t0 + new Event('x').timeStamp; });
    // Fragment z atrapy musi trwać: krótki kończy się sam i chowa pasek w trakcie sprawdzania.
    const wav = Buffer.alloc(44 + 8000 * 20, 128);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt32LE(0x10001, 20);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt32LE(0x80001, 32); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
    const clip = `data:audio/wav;base64,${wav.toString('base64')}`;
    await page.route('https://api.deezer.com/**', async (r) => {
      const u = new URL(r.request().url()), q = u.searchParams;
      const [, name, title] = /artist:"(.*)" track:"(.*)"/.exec(q.get('q')) || [];
      const [, who, album] = /artist:"(.*)" album:"(.*)"/.exec(q.get('q')) || [];
      let data = title ? [{ title, artist: { name }, preview: clip }] : [];
      if (u.pathname === '/search/album' && album) data = [{ id: 1, title: album, artist: { name: who } }];
      if (/^\/album\/\d+\/tracks$/.test(u.pathname)) data = [{ title: 'Utwór spoza historii' }];
      await r.fulfill({ contentType: 'text/javascript', body: `${q.get('callback')}(${JSON.stringify({ data })})` });
    });
    let opened = 0;
    page.context().on('page', () => { opened++; });
    const demo = (on) => page.evaluate((v) => { state.meta = { ...state.meta, demo: v }; }, on);
    await demo(false);
    const seen = new Set(), bad = [];
    /** Klika pierwszy widoczny przycisk w każdym pojemniku (najbliższy przodek z id). */
    const sweep = async (where) => {
      await page.waitForTimeout(500);
      await page.evaluate(() => document.querySelectorAll('.sheet.is-open details, #state-data details').forEach((d) => { d.open = true; }));
      /** Oznacza przycisk tuż przed kliknięciem: listy przerysowują się po pobraniu okładek. Zwraca listę miejsc. */
      const mark = (want) => page.evaluate((id) => {
        const top = [...document.querySelectorAll('.sheet.is-open')].pop() || document.getElementById('state-data');
        const out = new Set();
        document.querySelectorAll('[data-probe]').forEach((el) => delete el.dataset.probe);
        top.querySelectorAll('a.listen-btn[data-kind="track"]').forEach((el) => {
          const key = `${el.closest('[id]').id}:${(el.closest('li') || el.parentElement).className.split(' ').pop()}`;
          if (!el.getClientRects().length) return;
          if (key === id && !out.has(key)) el.dataset.probe = '';
          out.add(key);
        });
        return [...out];
      }, want);
      const boxes = await mark(null);
      for (const id of boxes) {
        seen.add(`${where}/${id}`);
        await mark(id);
        const btn = page.locator('a[data-probe]').first();
        try {
          await btn.click({ timeout: 3000 });
          await page.waitForFunction(() => /30 s/.test(document.getElementById('mini-note').textContent) && previewPlayingKey, null, { timeout: 5000 });
          await page.waitForTimeout(350);
          const covered = await page.evaluate(() => { const b = document.getElementById('mini-stop'), r = b.getBoundingClientRect(); return !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
          if (covered) throw new Error('pasek zasłonięty');
          await page.locator('#mini-stop').click({ timeout: 3000 });
        } catch (e) {
          bad.push(`${where}/${id}: ${e.message.split('\n').slice(0, 30)}`); await page.evaluate(() => stopPreview()); }
      }
    };
    const all = () => page.evaluate(() => document.querySelectorAll('#state-data section').forEach((x) => drawUpTo(x.id)));
    const close = async () => { while (await page.evaluate(() => navStack.length)) { await page.goBack(); await page.waitForTimeout(400); } };
    for (const t of ['home', 'discover', 'habits', 'time']) {
      await tab(t)(page); await page.waitForTimeout(300); await all(); await sweep(t);
    }
    // Znajomy jest tylko w danych przykładowych: rysujemy z nim, a klikamy już jak na prawdziwych.
    await demo(true); await tab('friends')(page); await page.waitForSelector('#friend-body [data-shared]', { state: 'attached' });
    await demo(false); await sweep('znajomi');
    await tab('home')(page);
    for (const t of ['tracks', 'albums']) { await click(page, `#ta-tabs [data-tab="${t}"]`); await sweep(t); }
    await click(page, '#ta-tabs [data-tab="artists"]');
    await click(page, '#sec-top [data-artist]'); await sweep('karta wykonawcy');
    await click(page, '#artist-tracks [data-item="track"]'); await sweep('karta utworu'); await close();
    await click(page, '#ta-tabs [data-tab="albums"]'); await click(page, '#sec-top [data-item="album"]'); await sweep('karta albumu'); await close();
    await VIEWS.kapsula(page); await sweep('kapsuła');
    await click(page, '#capsule-body [data-month]'); await sweep('miesiąc z kapsuły'); await close();
    await demo(true); await tab('friends')(page); await page.waitForSelector('#friend-body [data-shared]', { state: 'attached' });
    await click(page, '#friend-body [data-shared]'); await demo(false);
    await sweep('wspólna playlista'); await close();
    console.log(`fragmenty, sprawdzone: ${[...seen].join(', ')}`);
    if (opened) bad.push('otworzyło się nowe okno');
    if (bad.length) throw new Error(`fragmenty: ${bad.join('; ')}`);
  },
  utwor: async (page) => { await click(page, '#ta-tabs [data-tab="tracks"]'); await click(page, '#sec-top [data-item="track"]'); },
  albumy: (page) => click(page, '#ta-tabs [data-tab="albums"]'),
  zakres: async (page) => {
    await click(page, '[data-range="custom"]');
    await page.waitForTimeout(400);
    const days = page.locator('#rd-cal .cal-month:last-child .day:not(:disabled)');
    await days.nth(9).click(); await days.nth(2).click();
    const text = await page.locator('#rd-apply').textContent();
    if (text !== 'Pokaż 8 dni') throw new Error(`zaznaczenie w kalendarzu: ${text}`);
  },
  menu: (page) => click(page, '#btn-menu'),
  dane: async (page) => { await click(page, '#btn-menu'); await click(page, '#btn-data'); },
  odtwarzanie: (page) => click(page, '#btn-player'),
  profil: async (page) => { await page.evaluate(() => { state.meta = { ...state.meta, demo: false }; }); await click(page, '[data-edit-profile]'); },
  uklad: async (page) => {
    await click(page, '[data-edit-order]');
    await page.waitForTimeout(400);
    const order = () => page.evaluate(() => [...document.querySelectorAll('#od-list .od-item')].map((li) => li.dataset.id).join());
    const before = await order();
    const box = await page.locator('#od-list .od-grip').first().boundingBox();
    await page.mouse.move(box.x + 26, box.y + 26); await page.mouse.down();
    await page.mouse.move(box.x + 26, box.y + 90, { steps: 8 }); await page.mouse.up();
    if (before === await order()) throw new Error('przeciąganie nie zmieniło kolejności');
  },
  rok: (page) => click(page, '#btn-recap'),
  kapsula: async (page) => { await tab('discover')(page); await click(page, '[data-open-capsule]'); },
  miesiac: async (page) => { await tab('discover')(page); await click(page, '[data-open-capsule]'); await click(page, '#capsule-body [data-month]'); },
  wspolna: async (page) => { await tab('friends')(page); await click(page, '#friend-body [data-shared]'); },
  podsumowania: async (page) => { await click(page, '#btn-recap'); await page.evaluate(() => openRecaps()); },
  podsumowanieMiesiaca: async (page) => { await page.evaluate(() => recap.open(2026, 10)); },
  // Stos widoków: karta → karta → okno, a potem trzy razy „wstecz”. Ma zostać sam Przegląd w tej samej apce.
  cofanie: async (page) => {
    const state = () => page.evaluate(() => [navStack.map((v) => v.kind).join(','), document.getElementById('artist-sheet').classList.contains('is-open'), state.sheetMode]);
    const expect = async (want, when) => { await page.waitForTimeout(450); const got = JSON.stringify(await state()); if (got !== JSON.stringify(want)) throw new Error(`cofanie, ${when}: ${got}`); };
    await click(page, '#sec-top [data-artist]');
    await click(page, '#artist-tracks [data-item="track"]');
    await click(page, '#item-card [data-goto-artist]');
    await expect(['card,card,card', true, 'artist'], 'trzy karty');
    await page.goBack(); await expect(['card,card', true, 'item'], 'wstecz 1');
    await page.goBack(); await expect(['card', true, 'artist'], 'wstecz 2');
    // zamknij i od razu otwórz następną (dawniej nowa karta znikała po 220 ms)
    await page.evaluate(() => { document.querySelector('#artist-sheet .sheet__bar .icon-btn').click(); document.querySelectorAll('#sec-top [data-artist]')[1].click(); });
    await expect(['card', true, 'artist'], 'ponowne otwarcie');
    await page.goBack(); await expect(['', false, null], 'zamknięte');
    await click(page, '#btn-data'); await expect(['dialog', false, null], 'okno');
    await page.goBack(); await expect(['', false, null], 'okno zamknięte');
  }
};

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  try {
    const body = await readFile(join(ROOT, path === '/' ? 'index.html' : path));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'text/html' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
const problems = [];
async function shoot([name, go]) {
  const context = await browser.newContext({
    viewport: DESKTOP ? { width: 1280, height: 900 } : { width: WIDTH, height: 844 }, isMobile: !DESKTOP, hasTouch: !DESKTOP,
    serviceWorkers: 'block', reducedMotion: 'reduce', locale: 'pl-PL', timezoneId: 'Europe/Warsaw'
  });
  await context.route('**/*', (r) => {
    const url = r.request().url();
    if (url.includes('szyfr.json')) return r.fulfill({ body: 'null', contentType: 'application/json' }); // bez ekranu hasła
    return url.startsWith(base) ? r.continue() : r.abort();
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2026-12-15T18:00:00Z'));
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('response', (r) => { if (r.url().startsWith(base) && r.status() >= 400) problems.push(`${name}: ${r.status()} ${r.url()}`); });
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`${name}: ${m.text()}`); });
  try {
    await page.addInitScript(() => {
      localStorage.setItem('ss_profile', '1');
      let seed = 1;
      Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); // te same id wykresów za każdym razem
    });
    await page.goto(base);
    if (SIZE) await page.evaluate((v) => { state.textSize = v; applyTextSize(); }, SIZE);
    await page.waitForTimeout(400);
    if (go) {
      await click(page, '#btn-load-demo');
      await page.waitForTimeout(300);
      await go(page);
    }
    await page.waitForTimeout(700);
    // Sekcje rysują się, gdy zbliżają się do ekranu — przed zrzutem przewijamy całą stronę.
    for (let y = 0; y < await page.evaluate(() => document.body.scrollHeight); y += 600) { await page.evaluate((v) => window.scrollTo(0, v), y); await page.waitForTimeout(40); }
    await page.evaluate(() => window.scrollTo(0, 0));
    // Nic nie może wystawać poza ekran w poziomie (poza własnymi przewijanymi paskami).
    const wide = await page.evaluate(() => [...document.querySelectorAll('#state-data *, .sheet.is-open *')].filter((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || r.right <= innerWidth + 1) return false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) return false;
      return true;
    }).slice(0, 3).map((el) => `${el.tagName}.${el.className}`));
    if (wide.length && !DESKTOP) problems.push(`${name}: wystaje poza ekran: ${wide.join(' | ')}`);
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
    await writeFile(join(OUT, `${name}.html`), (await page.evaluate(() => { document.querySelectorAll('script').forEach((x) => x.remove()); return document.body.outerHTML; })).replace(/></g, '>\n<').replaceAll(base, '/'));
  } catch (e) { problems.push(`${name}: ${e.message.split('\n').slice(0, 30)}`); }
  await context.close();
}
const queue = Object.entries(VIEWS).filter(([name]) => !ONLY || ONLY.includes(name));
await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length) await shoot(queue.shift()); })); // cztery naraz
await browser.close();
server.close();
console.log(problems.length ? `BŁĘDY:\n${problems.join('\n')}` : `OK, zrzuty w ${OUT}`);
process.exitCode = problems.length ? 1 : 0;
