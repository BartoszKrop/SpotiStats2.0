/*
 * SpotiStats — Zakładka Znajomi: „Ty i znajomy”, muzyczny swat, kto był pierwszy.
 * Najważniejsze: renderFriend, loadFriendRows, swatHtml.
 */
'use strict';

// ─── TY I ZNAJOMY
/** Inne konta z danymi (na GitHubie albo w tej przeglądarce). Przy jednym koncie sekcji nie ma. */
function friendSlots() {
  return [1, 2, 3, 4, 5].filter((n) => n !== state.slot && (slotHasData(n) || localSlots.has(n)));
}
async function loadFriendRows(slot) {
  let exp = [];
  let stored = null;
  try { stored = await loadData(slot); } catch { /* brak IndexedDB */ }
  if (stored && stored.rows && !(stored.meta && stored.meta.demo)) exp = stored.rows;
  const L = window.SpotiLive;
  const acc = accountOf(slot);
  if (L && acc.export && (!exp.length || acc.export.importedAt > ((stored && stored.meta && stored.meta.importedAt) || 0) + 1000)) {
    try { exp = await L.loadExportRows(acc); } catch { /* zostaje lokalny */ }
  }
  let live = state.liveCache.get(slot) || [];
  if (L && !live.length && acc.files && acc.files.length) {
    try { live = A.normalizeRows(await L.loadRows(acc)).rows; state.liveCache.set(slot, live); } catch { /* bez automatu */ }
  }
  const end = exp.length ? exp[exp.length - 1].t : -Infinity;
  return exp.concat(I.calibrateLive(exp, live.filter((r) => r.t > end)));
}
const DEMO_FRIEND = 9; // „znajomy” w danych przykładowych
let demoFriend = null;
function friendRowsOf(slot) {
  if (slot === DEMO_FRIEND) return (demoFriend ||= demoRows(4242, true));
  const got = state.friendRows.get(slot);
  if (Array.isArray(got)) return got;
  if (!got) {
    state.friendRows.set(slot, loadFriendRows(slot).then((rows) => { state.friendRows.set(slot, rows); scheduleRender(); }, () => state.friendRows.set(slot, [])));
  }
  return null;
}
const swatCache = new WeakMap(); // moje wiersze -> { other, data }
let lastFriendArgs = null;
function swatOf(mine, other) {
  const old = swatCache.get(mine);
  if (old && old.other === other) return old.data;
  const data = { mine: I.matchmaker(mine, other), theirs: I.matchmaker(other, mine), first: I.whoWasFirst(mine, other, { limit: 0 }) };
  swatCache.set(mine, { other, data });
  return data;
}
/** Muzyczny swat i „kto był pierwszy”: cała historia obu osób, niezależnie od okresu. */
function swatHtml(mine, other, meName, frName) {
  const s = swatOf(mine, other);
  const rec = (t) => `<li class="fr-row fr-row--rec">${coverAvatar(`${t.name} ${t.artist}`, t.artist, t.album, 'avatar--cover')}
      <span class="track-text"><span class="track-name">${esc(t.name)}</span><span class="track-sub">${esc(t.artist)}</span></span>
      <span class="track-val">${nf.format(t.plays)} odtw.</span>${listenLink('track', { name: t.name, artist: t.artist, uri: t.uri })}</li>`;
  const col = (title, list, id, empty) => {
    const text = `${title}\n${list.slice(0, 10).map((t) => `${t.artist}: ${t.name}`).join('\n')}`;
    return `<div><div class="block-head"><h3 class="sub-title">${esc(title)}</h3>${list.length ? `<button type="button" class="btn btn--ghost btn--sm" data-copy="${esc(text)}">Kopiuj listę</button>` : ''}</div>
        ${list.length ? `<ol class="fr-list">${list.slice(0, listLimit(id)).map(rec).join('')}</ol>${moreButtons(id, list.length)}` : `<p class="no-data">${empty}</p>`}</div>`;
  };
  const f = s.first;
  return `<div class="fr-block"><h3 class="fr-h">Wspólna playlista</h3>
        <p class="duo-lead">25 utworów: to, co gracie oboje, i polecenia w obie strony.</p>
        <button type="button" class="btn btn--primary btn--wide" data-shared>Ułóż playlistę</button></div>
      <div class="fr-block"><h3 class="fr-h">Muzyczny swat</h3>
        <p class="duo-lead">Ulubione utwory jednej osoby, których druga nigdy nie włączyła, choć słucha tego wykonawcy.</p>
        <div class="fr-lists">${col(`Dla: ${frName}`, s.mine, 'swatA', 'Brak poleceń: za mało wspólnych wykonawców.')}${col(`Dla: ${meName}`, s.theirs, 'swatB', 'Brak poleceń: za mało wspólnych wykonawców.')}</div></div>
      ${f.list.length ? `<div class="fr-block"><h3 class="fr-h">Kto był pierwszy</h3>
        <p class="duo-lead">Kto wcześniej włączył wspólnego wykonawcę: <b class="fr-a">${esc(meName)} ${nf.format(f.a)}</b>, <b class="fr-b">${esc(frName)} ${nf.format(f.b)}</b>.</p>
        <ol class="fr-list">${f.list.slice(0, listLimit('first')).map((x) => `<li class="fr-row" data-artist="${esc(x.name)}" tabindex="0" role="button">${artistAvatar(x.name, 'avatar--cover avatar--round')}
          <span class="track-text"><span class="track-name">${esc(x.name)}</span><span class="track-sub">${fmtDate(x[x.first])}</span></span>
          <span class="track-val"><b class="fr-${x.first}">${esc(x.first === 'a' ? meName : frName)}</b> <small>${x.days ? `${plSpan(x.days)} wcześniej` : 'tego samego dnia'}</small></span></li>`).join('')}</ol>${moreButtons('first', f.list.length)}</div>` : ''}`;
}
function renderFriend(slice, from, to) {
  if (slice) lastFriendArgs = [slice, from, to]; else if (lastFriendArgs) [slice, from, to] = lastFriendArgs; else return;
  const slots = isDemo() ? [DEMO_FRIEND] : friendSlots();
  document.getElementById('friend-hint').classList.toggle('hidden', !slots.length);
  if (!slots.length) {
    document.getElementById('friend-pick').classList.add('hidden');
    const free = [1, 2, 3, 4, 5].find((n) => n !== state.slot && !slotHasData(n) && !localSlots.has(n)) || 2;
    document.getElementById('friend-body').innerHTML = `<div class="friend-invite"><p>Dodaj pierwszą osobę, a zobaczysz zgodność gustu, wspólnych wykonawców i wspólne utwory.</p>${inviteHtml(free)}
        <button type="button" class="btn btn--outline btn--sm" data-login="${free}">Mam plik z eksportem tej osoby</button></div>`;
    return;
  }
  if (!slots.includes(state.friend)) state.friend = slots[0];
  const f = state.friend;
  const pick = document.getElementById('friend-pick');
  pick.classList.toggle('hidden', slots.length < 2);
  pick.innerHTML = slots.map((n) => `<button type="button" data-friend="${n}" class="${n === f ? 'is-active' : ''}" aria-pressed="${n === f}">${esc(accountName(n) || `Konto ${n}`)}</button>`).join('');
  const body = document.getElementById('friend-body');
  const rows = friendRowsOf(f);
  const meName = isDemo() ? 'Ty' : accountName(state.slot) || 'Ty';
  const frName = isDemo() ? 'Ola' : accountName(f) || `Konto ${f}`;
  if (!rows) { body.innerHTML = `<p class="no-data">Wczytuję historię: ${esc(frName)}…</p>`; return; }
  const other = sliceOf(rows, from, to);
  if (!other.length || !slice.length) { body.innerHTML = `<p class="no-data">${esc(other.length ? meName : frName)}: brak odsłuchów w tym okresie.</p>${swatHtml(state.rows, rows, meName, frName)}`; return; }
  const c = A.compareUsers(slice, other, { limit: 25 });
  const duel = (label, a, b, fmt) => {
    const tot = a + b || 1;
    return `<div class="duel"><div class="duel__label">${label}</div>
        <div class="duel__vals"><b class="${a >= b ? 'is-win' : ''}">${fmt(a)}</b><b class="${b > a ? 'is-win' : ''}">${fmt(b)}</b></div>
        <div class="duel__bar"><span style="width:${(a / tot) * 100}%"></span><span style="width:${(b / tot) * 100}%"></span></div></div>`;
  };
  const minFmt = (v) => `${nf.format(minutes(v))} min`;
  const share = (x) => `${Math.round(x * 1000) / 10}%`;
  const maxOf = (list) => Math.max(1e-9, ...list.map((x) => Math.max(x.a.share, x.b.share)));
  const scaleA = maxOf(c.artists), scaleT = maxOf(c.tracks);
  const row = (it, kind) => `<li class="fr-row" ${kind === 'artist' ? `data-artist="${esc(it.name)}"` : `data-artist="${esc(it.artist)}" data-item="track" data-key="${encodeURIComponent(it.key)}"`} tabindex="0" role="button">
        ${kind === 'artist' ? artistAvatar(it.name, 'avatar--cover avatar--round') : coverAvatar(`${it.name} ${it.artist}`, it.artist, it.album, 'avatar--cover')}
        <span class="track-text"><span class="track-name">${esc(it.name)}</span>${kind === 'track' ? `<span class="track-sub">${esc(it.artist)}</span>` : ''}
          <span class="fr-bars"><span class="fr-bar fr-bar--a" style="--w:${(it.a.share / (kind === 'artist' ? scaleA : scaleT)) * 100}%"></span><span class="fr-bar fr-bar--b" style="--w:${(it.b.share / (kind === 'artist' ? scaleA : scaleT)) * 100}%"></span></span></span>
        <span class="fr-vals"><span class="fr-a">${minFmt(it.a.ms)}</span><span class="fr-b">${minFmt(it.b.ms)}</span></span>
        ${listenLink(kind, kind === 'artist' ? { name: it.name } : { name: it.name, artist: it.artist, album: it.album, uri: it.uri })}</li>`;
  const verdict = c.score >= 60 ? 'Bardzo podobny gust' : c.score >= 35 ? 'Sporo wspólnego' : c.score >= 15 ? 'Trochę wspólnego' : 'Zupełnie inne klimaty';
  body.innerHTML = `
      <div class="fr-top">
        <p class="fr-verdict"><b>${c.score}%</b> zgodności <small>${verdict}, wspólni wykonawcy: ${nf.format(c.sharedArtists)}</small></p>
        ${musicUi.venn(slice, other, meName, frName)}
        <div class="duels">
          ${duel('Minuty', slice.length ? c.a.ms : 0, c.b.ms, minFmt)}
          ${duel('Odtworzenia', c.a.plays, c.b.plays, (v) => nf.format(v))}
          ${duel('Wykonawcy', c.a.artists, c.b.artists, (v) => nf.format(v))}
        </div>
      </div>
      <div class="fr-lists">
        <div><h3 class="sub-title">Wspólni wykonawcy <span class="fr-key"><i class="fr-a"></i>${esc(meName)} <i class="fr-b"></i>${esc(frName)}</span></h3>
          ${c.artists.length ? `<ol class="fr-list">${c.artists.slice(0, listLimit('frA')).map((x) => row(x, 'artist')).join('')}</ol>${moreButtons('frA', c.artists.length)}` : '<p class="no-data">Brak wspólnych wykonawców.</p>'}</div>
        <div><h3 class="sub-title">Wspólne utwory</h3>
          ${c.tracks.length ? `<ol class="fr-list">${c.tracks.slice(0, listLimit('frT')).map((x) => row(x, 'track')).join('')}</ol>${moreButtons('frT', c.tracks.length)}` : '<p class="no-data">Brak wspólnych utworów.</p>'}</div>
      </div>
      ${swatHtml(state.rows, rows, meName, frName)}`;
  enter(body, `${dataSig()}|${f}`);
}
function wireFriend() {
  document.getElementById('friend-pick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-friend]');
    if (!b) return;
    state.friend = Number(b.dataset.friend);
    const { from, to } = currentBounds();
    renderFriend(sliceOf(state.rows, from, to), from, to);
  });
  const body = document.getElementById('friend-body');
  const go = (e) => {
    if (e.target.closest('[data-shared]')) {
      if (e.type === 'click') openShared(state.rows, friendRowsOf(state.friend), isDemo() ? 'Ty' : accountName(state.slot) || 'Ty', isDemo() ? 'Ola' : accountName(state.friend) || `Konto ${state.friend}`);
      return;
    }
    if (pickItem(e)) return;
    if (e.type === 'keydown' && (e.target.closest('a, button') || !isActivate(e))) return;
    const el = e.target.closest('[data-artist]');
    if (el) selectArtist(el.dataset.artist, true);
  };
  body.addEventListener('click', go);
  body.addEventListener('keydown', go);
}
