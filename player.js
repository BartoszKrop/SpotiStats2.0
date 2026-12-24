/*
 * SpotiStats — odtwarzanie na Spotify: logowanie (Authorization Code + PKCE, bez sekretu,
 * całość w przeglądarce), playlista z topki i przełączanie na urządzenie (Spotify Connect).
 *
 * To osobne logowanie od automatu z live.js/spotify.html: tamto ma tylko odczyt historii
 * (user-read-recently-played) i idzie przez GitHub Actions z sekretem aplikacji. To tutaj
 * prosi o dodatkowe uprawnienia (playlisty, sterowanie odtwarzaczem) i działa wyłącznie
 * w tej przeglądarce — token nigdzie nie wysyłamy.
 */
(function (root) {
  'use strict';

  /** Ten sam publiczny Client ID co w live.js (widać go w każdym linku logowania, to nie sekret). */
  const CLIENT_ID = '07ef9b62455442ad8f53cb2b1b348b60';
  const SCOPES = 'playlist-modify-private user-read-playback-state user-modify-playback-state user-read-currently-playing';
  const TOKEN_KEY = 'ss_spotify_player';
  const VERIFIER_KEY = 'ss_sp_verifier';
  const STATE_KEY = 'ss_sp_state';
  const API = 'https://api.spotify.com/v1';

  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignoruj */ } },
    del: (k) => { try { localStorage.removeItem(k); } catch { /* ignoruj */ } }
  };
  const session = {
    get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* ignoruj */ } },
    del: (k) => { try { sessionStorage.removeItem(k); } catch { /* ignoruj */ } }
  };

  function b64url(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return root.btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /** Losowy ciąg ze znaków dozwolonych w PKCE code_verifier (unreserved, RFC 7636 §4.1). */
  function randomVerifier(len = 64) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const bytes = root.crypto.getRandomValues(new Uint8Array(len));
    let s = '';
    for (const b of bytes) s += chars[b % chars.length];
    return s;
  }

  async function challengeFromVerifier(verifier) {
    const digest = await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return b64url(new Uint8Array(digest));
  }

  /** Strona wraca tu po zalogowaniu — zawsze bieżący adres bez parametrów. Musi być w Redirect URIs aplikacji. */
  function redirectUri(loc = root.location) {
    return loc.origin + loc.pathname;
  }

  function authUrl({ clientId, redirectUri: ru, codeChallenge, state, scope }) {
    const params = new URLSearchParams({
      client_id: clientId, response_type: 'code', redirect_uri: ru,
      code_challenge_method: 'S256', code_challenge: codeChallenge, scope, state
    });
    return `https://accounts.spotify.com/authorize?${params}`;
  }

  /** Dzieli tablicę na kawałki po `size` — API Spotify przyjmuje najwyżej 100 utworów naraz. */
  function chunk(arr, size) {
    const out = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  }

  function readTokens() {
    try { return JSON.parse(store.get(TOKEN_KEY) || 'null'); } catch { return null; }
  }
  function writeTokens(t) { store.set(TOKEN_KEY, JSON.stringify(t)); }
  const isConnected = () => !!(readTokens() && readTokens().refresh_token);
  function disconnect() { store.del(TOKEN_KEY); }

  /** Rozpoczyna logowanie: zapamiętuje PKCE verifier + state na tę kartę i przekierowuje do Spotify. */
  async function login() {
    const verifier = randomVerifier();
    const state = randomVerifier(16);
    session.set(VERIFIER_KEY, verifier);
    session.set(STATE_KEY, state);
    const codeChallenge = await challengeFromVerifier(verifier);
    root.location.href = authUrl({ clientId: CLIENT_ID, redirectUri: redirectUri(), codeChallenge, state, scope: SCOPES });
  }

  /** Czy właśnie wróciliśmy z logowania (jest kod/błąd w adresie i mamy zapamiętany verifier). */
  function pendingReturn(search = root.location.search) {
    const q = new URLSearchParams(search);
    if (!q.has('code') && !q.has('error')) return null;
    if (!session.get(VERIFIER_KEY)) return null; // kod od innego logowania (np. automatu w spotify.html)
    return { code: q.get('code'), error: q.get('error'), state: q.get('state') };
  }

  async function tokenRequest(body) {
    const res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body)
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error_description || json.error || `HTTP ${res.status}`);
    return json;
  }

  /** Wołane raz przy starcie strony: jeśli to powrót z logowania, dokańcza je i sprząta adres. */
  async function completeLogin() {
    const ret = pendingReturn();
    if (!ret) return null;
    const verifier = session.get(VERIFIER_KEY);
    const expected = session.get(STATE_KEY);
    session.del(VERIFIER_KEY);
    session.del(STATE_KEY);
    history.replaceState(null, '', root.location.pathname + root.location.hash);
    if (ret.error) throw new Error(ret.error === 'access_denied' ? 'Logowanie anulowane.' : `Spotify zwrócił błąd: ${ret.error}`);
    if (expected && ret.state !== expected) throw new Error('Logowanie nie zgadza się z tą kartą — spróbuj jeszcze raz.');
    const json = await tokenRequest({
      grant_type: 'authorization_code', code: ret.code, redirect_uri: redirectUri(), client_id: CLIENT_ID, code_verifier: verifier
    });
    writeTokens({ access_token: json.access_token, refresh_token: json.refresh_token, expires_at: Date.now() + json.expires_in * 1000 });
    return true;
  }

  /** Ważny access_token — odświeża go, jeśli trzeba. null = nie zalogowano. */
  async function ensureToken() {
    const t = readTokens();
    if (!t) return null;
    if (t.expires_at - 30_000 > Date.now()) return t.access_token;
    const json = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: CLIENT_ID });
    const next = { access_token: json.access_token, refresh_token: json.refresh_token || t.refresh_token, expires_at: Date.now() + json.expires_in * 1000 };
    writeTokens(next);
    return next.access_token;
  }

  async function apiFetch(path, opts = {}) {
    const token = await ensureToken();
    if (!token) throw new Error('Nie połączono ze Spotify.');
    const res = await fetch(`${API}${path}`, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` } });
    if (res.status === 204) return null;
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) throw new Error((json && json.error && json.error.message) || `HTTP ${res.status}`);
    return json;
  }

  const me = () => apiFetch('/me');

  async function createPlaylist(name, description) {
    const user = await me();
    return apiFetch(`/users/${encodeURIComponent(user.id)}/playlists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description, public: false })
    });
  }

  async function addTracks(playlistId, uris) {
    for (const part of chunk(uris, 100)) {
      await apiFetch(`/playlists/${encodeURIComponent(playlistId)}/tracks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uris: part })
      });
    }
  }

  /** Brak URI z eksportu (stare dane / dociągnięte automatem) — szukamy po nazwie i wykonawcy. */
  async function searchTrackUri(name, artist) {
    const q = new URLSearchParams({ q: `track:${name} artist:${artist}`, type: 'track', limit: '1' });
    const json = await apiFetch(`/search?${q}`);
    const hit = json && json.tracks && json.tracks.items && json.tracks.items[0];
    return hit ? hit.uri : null;
  }

  const getDevices = () => apiFetch('/me/player/devices').then((j) => (j && j.devices) || []);

  /** Przełącza aktywne odtwarzanie na to urządzenie (apka Spotify na telefonie musi być choć raz otwarta ostatnio). */
  const transferPlayback = (deviceId, play = true) => apiFetch('/me/player', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device_ids: [deviceId], play })
  });

  /** Odtwarza od razu (np. z przycisku „Posłuchaj”). Bez deviceId gra na aktualnie aktywnym urządzeniu —
   *  a gdy żadne nie jest aktywne, Spotify odpowiada błędem (NO_ACTIVE_DEVICE), który woła strona. */
  const playUris = (uris, deviceId) => apiFetch(`/me/player/play${deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ''}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uris })
  });

  const SpotiPlayer = {
    CLIENT_ID, SCOPES, chunk, redirectUri, authUrl, challengeFromVerifier, randomVerifier, pendingReturn,
    login, completeLogin, isConnected, disconnect, ensureToken, apiFetch, me, createPlaylist, addTracks,
    searchTrackUri, getDevices, transferPlayback, playUris
  };
  if (typeof module === 'object' && module.exports) module.exports = SpotiPlayer;
  else root.SpotiPlayer = SpotiPlayer;
})(typeof globalThis !== 'undefined' ? globalThis : this);
