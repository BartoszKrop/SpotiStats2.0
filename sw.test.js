const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');

const sw = fs.readFileSync(`${__dirname}/sw.js`, 'utf8');
const listed = [...sw.match(/const FILES = \[([\s\S]*?)\];/)[1].matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]);

test('wszystkie pliki z FILES istnieją', () => {
  for (const f of listed) if (f) assert.ok(fs.existsSync(`${__dirname}/${f}`), f);
});

test('to, czego używają strony, jest w pamięci offline', () => {
  for (const page of ['index.html', 'spotify.html']) {
    const html = fs.readFileSync(`${__dirname}/${page}`, 'utf8');
    for (const [, f] of html.matchAll(/(?:src|<link[^>]*href)="\.\/([^"?#]+)/g)) assert.ok(listed.includes(f), `${page}: ${f}`);
  }
});
