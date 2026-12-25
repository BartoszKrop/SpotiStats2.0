// Pilnuje porządku opisanego w CLAUDE.md, żeby mapa kodu się nie zestarzała. Uruchom: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = (f) => fs.readFileSync(`${__dirname}/${f}`, 'utf8');
const list = (dir) => fs.readdirSync(`${__dirname}/${dir}`).filter((f) => /\.(m?js|css)$/.test(f) && !/\.test\./.test(f) && f !== 'jszip.min.js');
const app = list('app').map((f) => `app/${f}`);

test('każdy plik z kodem jest w mapie w CLAUDE.md', () => {
  const map = read('CLAUDE.md');
  for (const f of [...list('.'), ...app, ...list('scripts').map((x) => `scripts/${x}`)]) assert.ok(map.includes(`\`${f}\``) || map.includes(`node ${f}`), `dopisz ${f} do mapy w CLAUDE.md`);
});

test('index.html ładuje całe app/: core.js pierwszy, start.js ostatni', () => {
  const used = [...read('index.html').matchAll(/src="\.\/(app\/[^"?]+)/g)].map((m) => m[1]);
  assert.deepEqual([...used].sort(), [...app].sort());
  assert.equal(used[0], 'app/core.js');
  assert.equal(used.at(-1), 'app/start.js');
});

test('jeden wspólny numer wersji skryptów i stylów', () => {
  const versions = new Set([...(read('index.html') + read('spotify.html')).matchAll(/\.(?:js|css)\?v=(\d+)/g)].map((m) => m[1]));
  assert.equal(versions.size, 1, [...versions].join(', '));
});

test('app/: nazwy na najwyższym poziomie się nie powtarzają', () => {
  const seen = new Map();
  for (const f of app) {
    for (const [, name] of read(f).matchAll(/^(?:async )?(?:function|const|let) (\w+)/gm)) {
      assert.ok(!seen.has(name), `${name}: ${seen.get(name)} i ${f}`);
      seen.set(name, f);
    }
  }
});

test('app/: pliki są na tyle małe, żeby czytać je w całości', () => {
  for (const f of app) assert.ok(read(f).split('\n').length <= 500, `${f} ma ponad 500 linii, podziel go`);
});
