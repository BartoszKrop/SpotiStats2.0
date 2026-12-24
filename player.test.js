// Uruchom: node --test
const test = require('node:test');
const assert = require('node:assert/strict');

// player.js woła localStorage/sessionStorage/crypto/location tylko wewnątrz funkcji, więc same
// testy czystej logiki (PKCE, budowanie adresów, dzielenie na paczki) nie potrzebują DOM-u.
global.crypto = global.crypto || require('node:crypto').webcrypto;
const P = require('./player.js');

test('chunk: dzieli na paczki po N, ostatnia może być krótsza', () => {
  assert.deepEqual(P.chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(P.chunk([], 100), []);
  assert.deepEqual(P.chunk([1, 2], 100), [[1, 2]]);
});

test('redirectUri: adres strony bez parametrów ani kotwicy', () => {
  assert.equal(
    P.redirectUri({ origin: 'https://bartoszkrop.github.io', pathname: '/SpotiStats2.0/' }),
    'https://bartoszkrop.github.io/SpotiStats2.0/'
  );
});

test('authUrl: ma wszystkie wymagane parametry PKCE', () => {
  const url = new URL(P.authUrl({
    clientId: 'abc', redirectUri: 'https://x/y', codeChallenge: 'ch', state: 'st', scope: 'a b'
  }));
  assert.equal(url.origin + url.pathname, 'https://accounts.spotify.com/authorize');
  assert.equal(url.searchParams.get('client_id'), 'abc');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://x/y');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), 'ch');
  assert.equal(url.searchParams.get('state'), 'st');
  assert.equal(url.searchParams.get('scope'), 'a b');
});

test('randomVerifier: długość i same dozwolone znaki PKCE', () => {
  const v = P.randomVerifier(64);
  assert.equal(v.length, 64);
  assert.ok(/^[A-Za-z0-9\-._~]+$/.test(v));
  assert.notEqual(v, P.randomVerifier(64));
});

test('challengeFromVerifier: zgadza się ze znanym wektorem testowym z RFC 7636', async () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  assert.equal(await P.challengeFromVerifier(verifier), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('pendingReturn: tylko gdy jest kod/błąd w adresie i zapamiętany verifier tej karty', () => {
  const realSession = global.sessionStorage;
  const mem = new Map();
  global.sessionStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k)
  };
  try {
    assert.equal(P.pendingReturn('?code=abc'), null, 'brak verifiera = inny login (np. automat)');
    mem.set('ss_sp_verifier', 'v');
    assert.deepEqual(P.pendingReturn('?code=abc&state=s'), { code: 'abc', error: null, state: 's' });
    assert.equal(P.pendingReturn('?foo=bar'), null);
  } finally {
    global.sessionStorage = realSession;
  }
});

test('isConnected: patrzy na zapamiętany refresh_token', () => {
  const realLocal = global.localStorage;
  const mem = new Map();
  global.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k)
  };
  try {
    assert.equal(P.isConnected(), false);
    mem.set('ss_spotify_player', JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 1000 }));
    assert.equal(P.isConnected(), true);
    P.disconnect();
    assert.equal(P.isConnected(), false);
  } finally {
    global.localStorage = realLocal;
  }
});
