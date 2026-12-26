/*
 * SpotiStats — Zakładka Przegląd: nagłówek, kafelki, topki, „Na szczycie”, „Ostatnio słuchane”.
 * Najważniejsze: renderHero, renderKpis, renderTops, renderRecords, renderRecent.
 */
'use strict';

// ─── NAGŁÓWEK, KAFELKI I TOPKI
/** Które kubełki osi mają odsłuchy z szacowanymi minutami (null, gdy żaden). */
function estFlags(rows, buckets, unit) {
  const at = new Set();
  for (const r of rows) if (r.est) at.add(A.bucketStart(r.t, unit));
  return at.size ? buckets.map((b) => at.has(b)) : null;
}
function renderHero(sum) {
  const name = state.meta && state.meta.demo ? 'Dane przykładowe' : accountName(state.slot) || `Wolne miejsce ${state.slot}`;
  document.getElementById('hero-name').textContent = name;
  const demo = state.meta && state.meta.demo;
  const prof = demo ? {} : profileOf(state.slot);
  const av = prof.avatar
    ? `<button type="button" id="hero-avatar" class="avatar avatar--xl avatar--img hero-avatar-btn" data-edit-profile title="Edytuj profil"><img class="is-in" src="${esc(prof.avatar)}" alt="" /></button>`
    : `<button type="button" id="hero-avatar" class="avatar avatar--xl hero-avatar-btn" style="--h:${hueOf(name)}" data-edit-profile title="Edytuj profil">${esc(initials(name))}</button>`;
  const avEl = document.getElementById('hero-avatar');
  if (avEl.dataset.sig !== av) { avEl.outerHTML = av; document.getElementById('hero-avatar').dataset.sig = av; }
  // Tło: własne zdjęcie → zdjęcie Twojego nr 1 (rozmyte) → spokojny gradient.
    const hero = document.getElementById('hero');
  let cover = prof.cover || '';
  let blurred = false;
  if (!cover && sum && state.rows.length) {
    const { from, to } = currentBounds();
    const topA = A.top(sliceOf(state.rows, from, to), 'artist', { sortBy: state.sortBy, limit: 1 })[0];
    const img = topA && (state.images.get(topA.name.toLowerCase()) || (art && !isDemo() ? art.artist(topA.name) : null));
    if (img) { cover = img; blurred = true; }
  }
  hero.classList.toggle('has-cover', Boolean(cover));
  hero.classList.toggle('cover-blur', blurred);
  const bg = hero.querySelector('.hero-bg');
  const want = cover ? `url("${cover.replace(/"/g, '%22')}")` : '';
  if (bg.dataset.src !== want) { bg.dataset.src = want; if (want) bg.style.setProperty('--cover', want); else bg.style.removeProperty('--cover'); }
  const when = state.range === 'year' ? `w ${state.year} roku` : RANGE_NAMES[state.range];
  document.getElementById('hero-sub').textContent = sum
    ? `${sum.ms < 5_400_000 ? `${nf.format(minutes(sum.ms))} min` : `${nf.format(Math.round(sum.ms / 3_600_000))} godz.`} muzyki ${when}`
    : 'Brak danych dla tego konta';
}

function renderKpis(s, slice, from, to) {
  // Zmiana względem poprzedniego okresu; bez niej, gdy historia tak daleko nie sięga.
  const pb = window.SpotiDays.previousBounds(state.rows, state.range, from, to);
  const prev = pb ? A.summary(sliceOf(state.rows, pb.from, pb.to), pb.from, pb.to) : null;
  const change = (n, before) => {
    if (!before) return '';
    const pct = Math.round(((n - before) / before) * 100);
    const text = pct > 999 ? '>999%' : `${nf.format(Math.abs(pct))}%`;
    return `<div class="kpi-delta ${pct > 0 ? 'is-up' : pct < 0 ? 'is-down' : ''}" title="Poprzednio: ${nf.format(before)}">${pct > 0 ? '▲ ' : pct < 0 ? '▼ ' : ''}${esc(text)}</div>`;
  };
  const num = (label, n) => `<div class="kpi-value" data-count="${n}" data-key="${label}">${nf.format(kpiPrev.has(label) ? kpiPrev.get(label) : n)}</div>`;
  const kpi = (label, n, key) => `<div class="kpi-card"><div class="kpi-label">${label}</div>${num(label, n)}${prev ? change(n, prev[key]) : ''}</div>`;
  const days = (to - from) / 86_400_000;
  const unit = days <= 62 ? 'day' : days <= 500 ? 'week' : 'month';
  const line = A.timeline(slice, from, to, unit, [{ key: 'ms', match: () => true }]).series[0].values;
  const max = Math.max(1, ...line);
  // Automat zna tylko długość utworu, więc jego minuty są szacowane (calibrateLive).
  const est = slice.some((r) => r.est);
  const buckets = A.bucketList(from, to, unit);
  const estAt = estFlags(slice, buckets, unit);
  const estMin = est ? minutes(slice.reduce((a, r) => a + (r.est ? r.ms : 0), 0)) : 0;
  const mixed = est && slice.some((r) => !r.est);
  const row = document.getElementById('kpi-row');
  row.innerHTML = `<div class="kpi-card kpi-lead${est ? ' is-est' : ''}"${est ? ' title="Świeże odsłuchy z automatu nie mówią, ile utworu poleciało. Ich minuty szacujemy z Twojej typowej długości odsłuchu."' : ''}>
        <div><div class="kpi-label">Minuty</div>${num('Minuty', minutes(s.ms))}<div class="kpi-sub">śr. ${nf.format(Math.round(s.minutesPerDay))} min dziennie</div>${est ? `<div class="kpi-sub">w tym ≈ ${nf.format(estMin)} min szacowanych</div>` : ''}${prev ? change(minutes(s.ms), minutes(prev.ms)) : ''}</div>
        <div class="kpi-spark" aria-hidden="true">${line.map((v, i) => `<i${estAt && estAt[i] ? ' class="is-est"' : ''} style="height:${Math.max(v ? 4 : 1.5, (v / max) * 100).toFixed(1)}%"></i>`).join('')}</div>
      </div>${kpi('Odtworzenia', s.plays, 'plays')}${kpi('Wykonawcy', s.artists, 'artists')}${kpi('Utwory', s.tracks, 'tracks')}${kpi('Albumy', s.albums, 'albums')}
      ${prev || est ? `<p class="kpi-note">${[prev ? `Zmiana względem okresu ${fmtSpan(pb.from, pb.to)}` : '', ''].filter(Boolean).join(' · ')}${mixed ? '<span class="est-legend"><span><i></i>z eksportu</span><span><i class="est-key"></i>szacowane</span></span>' : ''}</p>` : ''}`;
  countUp(row);
}

/** Pozycje z poprzedniego, równie długiego okresu (do strzałek ▲▼). Dla „cały czas” brak porównania. */
function previousRanks(kind) {
  const { from, to } = currentBounds();
  const pb = window.SpotiDays.previousBounds(state.rows, state.range, from, to);
  if (!pb) return null;
  const prev = sliceOf(state.rows, pb.from, pb.to);
  if (!prev.length) return null;
  const map = new Map();
  A.top(prev, kind, { sortBy: state.sortBy, limit: 0 }).forEach((it, i) => map.set(it.key, i + 1));
  return map;
}
/** Zmiana pozycji względem poprzedniego okresu: ▲2, ▼1, „nowy”. */
function delta(prev, it, i) {
  if (!prev) return '';
  const before = prev.get(it.key);
  if (before == null) return '<span class="delta delta--new" title="Nie było w poprzednim okresie">nowy</span>';
  const d = before - (i + 1);
  if (!d) return ''; // bez zmian: kreska przy każdej pozycji byłaby szumem
  return `<span class="delta ${d > 0 ? 'delta--up' : 'delta--down'}" title="Poprzednio miejsce ${before}">${d > 0 ? '▲' : '▼'}${Math.abs(d)}</span>`;
}

function renderTops(slice) {
  const topOf = (kind) => {
    const all = A.top(slice, kind, { sortBy: state.sortBy, limit: 0 });
    return { items: all.slice(0, listLimit(`top-${kind}`)), more: moreButtons(`top-${kind}`, all.length) };
  };
  const artists = topOf('artist');
  const allTracks = A.top(slice, 'track', { sortBy: state.sortBy, limit: 0 });
  const { from, to } = currentBounds();
  const albums = topOf('album');
  musicUi.shelf(A.top(slice, 'album', { sortBy: state.sortBy, limit: 24 }), valueOf, state.sortBy);
  topUi.artists(artists.items, previousRanks('artist'), state.sortBy);
  document.getElementById('top-artists-more').innerHTML = artists.more;
  topUi.tracks(allTracks.slice(0, listLimit('top-track')), allTracks.length, previousRanks('track'), state.sortBy, slice, from, to);
  document.getElementById('top-albums').innerHTML = trackList(albums.items, 'album', previousRanks('album')) + albums.more;
  ['top-artists', 'top-tracks', 'top-albums'].forEach((id) => enter(document.getElementById(id), dataSig()));
}

// ─── NA SZCZYCIE (rekordy)
const recordsMemo = new WeakMap(); // odsłuchy okresu -> { „rodzaj|sortowanie”: wynik }
const recordsData = (slice) => cached(recordsMemo, slice, () => ({}));
const recordsFor = (kind, slice) => (recordsData(slice)[`${kind}|${state.sortBy}`] ||= A.records(slice, kind, { limit: 5, sortBy: state.sortBy }));
let lastRecordsArgs = null;
function renderRecords(slice, from, to) {
  if (slice) lastRecordsArgs = [slice, from, to]; else if (lastRecordsArgs) [slice, from, to] = lastRecordsArgs; else return;
  document.querySelectorAll('#records-kind button').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.kind === state.recordsKind);
    b.setAttribute('aria-pressed', String(b.dataset.kind === state.recordsKind));
  });
  const kind = state.recordsKind;
  const r = recordsFor(kind, slice);
  const el = document.getElementById('records-body');
  if (!r.totalWeeks) { el.innerHTML = '<p class="no-data">Brak odsłuchów.</p>'; return; }
  const av = (it, cls) => (kind === 'artist' ? artistAvatar(it.name, cls) : coverAvatar(`${it.name} ${it.artist}`, it.artist, it.album, cls, it.name));
  const sub = (it) => (kind === 'track' ? `<span class="track-sub">${esc(it.artist)}</span>` : '');
  const itm = (it) => (kind === 'track' && it.key ? ` data-item="track" data-key="${encodeURIComponent(it.key)}"` : '');
  const hero = r.longest;
  let now = r.current;
  // Tydzień przełomu roku, który w większości należy już do następnego roku (jak w tygodniach ISO), pomijamy.
  const edge = A.bucketStart(to - 1, 'week');
  if (to <= Date.now() && to - edge < 4 * 86_400_000 && now && now.week === edge) {
    const c = recordsData(slice), k = `${kind}|${state.sortBy}|cut`;
    c[k] ||= A.records(slice.filter((x) => x.t < edge), kind, { limit: 1, sortBy: state.sortBy });
    if (c[k].current) now = c[k].current;
  }
  // „W tym tygodniu” tylko gdy okres obejmuje dziś; dla przeszłego okresu (np. rok 2025) to ostatni tydzień tego okresu.
  let lastWeek = A.bucketStart(Math.min(to - 1, state.rows[state.rows.length - 1].t), 'week');
  if (lastWeek === edge && to - edge < 4 * 86_400_000 && to <= Date.now()) lastWeek = A.bucketStart(edge - 1, 'week');
  const thisWeek = A.bucketStart(Date.now(), 'week');
  const periodName = state.range === 'year' ? `${state.year} roku` : state.range === 'all' ? 'danych' : 'okresu';
  const nowLabel = !now ? '' : now.week === thisWeek && to > Date.now() ? 'Nr 1 w tym tygodniu'
    : now.week === lastWeek ? `Nr 1 w ostatnim tygodniu ${periodName}` : `Ostatni nr 1 ${state.range === 'year' ? `w ${state.year}` : 'w tym okresie'}`;
  const nowSub = now ? `${now.run > 1 ? `${plWeeks(now.run)} z rzędu · ` : ''}${state.sortBy === 'plays' ? `${nf.format(now.plays)} odtw.` : `${nf.format(minutes(now.ms))} min`} w tygodniu od ${fmtDate(now.week)}` : '';
  const same = now && now.key === hero.key && now.run === hero.weeks; // trwa właśnie najdłuższa seria
  const pic = (x) => (kind === 'track' ? coverAvatar(`${x.name} ${x.artist}`, x.artist, x.album || '', 'avatar--cover', x.name) : artistAvatar(x.name, 'avatar--cover avatar--round'));
  const leaders = r.leaders.slice(0, listLimit('records')).map((l, i) => `<li class="rec-row" data-artist="${esc(l.artist)}"${itm(l)} tabindex="0" role="button">
        <span class="track-rank">${i + 1}</span>${pic(l)}
        <span class="track-text"><span class="track-name">${esc(l.name)}</span><span class="track-sub">${kind === 'track' ? `${esc(l.artist)} · ` : ''}najdłużej ${l.longest} z rzędu</span></span>
        <span class="rec-val"><b>${plWeeks(l.weeks)}</b></span></li>`).join('');
  const peaks = r.peaks.slice(0, listLimit('records')).map((p, i) => `<li class="rec-row" data-artist="${esc(p.artist)}"${itm(p)} tabindex="0" role="button">
        <span class="track-rank">${i + 1}</span>${pic(p)}
        <span class="track-text"><span class="track-name">${esc(p.name)}</span><span class="track-sub">${kind === 'track' ? `${esc(p.artist)} · ` : ''}${fmtWeek(p.week)}</span></span>
        <span class="rec-val"><b>${state.sortBy === 'plays' ? `${nf.format(p.plays)} odtw.` : `${nf.format(minutes(p.ms))} min`}</b><small>${state.sortBy === 'plays' ? `${nf.format(minutes(p.ms))} min` : `${nf.format(p.plays)} odtw.`}</small></span></li>`).join('');
  el.innerHTML = `
      <div class="rec-heroes">
      ${now ? `<button type="button" class="rec-hero rec-hero--now" data-artist="${esc(now.artist)}"${itm(now)}>
        <span class="rec-hero__label"><svg class="ico ico--sm" aria-hidden="true"><use href="#i-crown"/></svg> ${nowLabel}</span>
        <span class="rec-hero__main">${av(now, 'avatar--lg')}<span><span class="rec-hero__name">${esc(now.name)}</span>
          ${kind === 'track' ? `<span class="rec-hero__sub">${esc(now.artist)}</span>` : ''}
          <span class="rec-hero__sub">${nowSub}</span>${same && now.run > 1 ? '<span class="rec-hero__sub">To najdłuższa seria na nr 1.</span>' : ''}</span></span>
      </button>` : ''}
      ${same ? '' : `<button type="button" class="rec-hero" data-artist="${esc(hero.artist)}"${itm(hero)}>
        <span class="rec-hero__label"><svg class="ico ico--sm" aria-hidden="true"><use href="#i-trophy"/></svg> Najdłuższa seria na nr 1</span>
        <span class="rec-hero__main">${av(hero, 'avatar--lg')}<span><span class="rec-hero__name">${esc(hero.name)}</span>
          <span class="rec-hero__val">${plWeeks(hero.weeks)} z rzędu</span>
          <span class="rec-hero__sub">od ${fmtDate(hero.from)}</span></span></span>
      </button>`}
      </div>
      <div class="rec-col"><h3 class="sub-title">Najwięcej tygodni na nr 1</h3><ol class="rec-list">${leaders}</ol></div>
      <div class="rec-col"><h3 class="sub-title">Największe tygodnie</h3><ol class="rec-list">${peaks}</ol></div>
      ${moreButtons('records', Math.max(r.leaders.length, r.peaks.length))}`;
  enter(el, `${dataSig()}|${kind}`);
}

// ─── OSTATNIO SŁUCHANE
const dayPart = (t) => { const h = new Date(t).getHours(); return h < 5 ? 'W nocy' : h < 11 ? 'Rano' : h < 14 ? 'W południe' : h < 18 ? 'Po południu' : h < 23 ? 'Wieczorem' : 'W nocy'; };
const clock = (t) => new Date(t).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
function recentRow(r, first) {
  const seen = first.get(A.keyOf('track', r));
  return `<li class="track-row track-row--recent${state.addedSince && r.t > state.addedSince ? ' is-added' : ''}" data-artist="${esc(r.artist)}" data-item="track" data-key="${encodeURIComponent(A.keyOf('track', r))}" tabindex="0" role="button" title="Szczegóły: ${esc(r.track)}">
      ${coverAvatar(`${r.track} ${r.artist}`, r.artist, r.album, 'avatar--cover', r.track)}
      <span class="track-text"><span class="track-name">${esc(r.track)}</span><span class="track-sub">${esc(r.artist)}${seen && seen.t === r.t ? ' · <b class="first-time">pierwszy raz</b>' : ''}</span></span>
      <span class="track-val track-val--when">${clock(r.t)}</span></li>`;
}
function renderRecent() {
  const el = document.getElementById('recent-list');
  const more = document.getElementById('recent-more');
  document.querySelector('[data-open-days]').classList.toggle('hidden', getHidden().has('sec-cal'));
  const base = isPhone() ? 3 : 8;
  const count = Math.max(state.recentCount, base);
  const res = window.SpotiMusic.recentSessions(state.rows, { limit: count });
  const first = A.firstSeen(state.rows, 'track');
  const open = new Set([...el.querySelectorAll('details[open]')].map((d) => d.dataset.session));
  el.innerHTML = res.groups.length ? res.groups.map((g) => {
    const covers = [...new Map(g.plays.map((r) => [r.album || r.track, r])).values()].slice(0, 3);
    const n = g.plays.length;
    const added = state.addedSince && g.to > state.addedSince;
    return `<details class="fold session${added ? ' is-added' : ''}" data-session="${g.to}"${open.has(String(g.to)) ? ' open' : ''}><summary>
        <span class="session__covers">${covers.map((r) => coverAvatar(`${r.track} ${r.artist}`, r.artist, r.album, 'avatar--cover', r.track)).join('')}</span>
        <span class="track-text"><span class="track-name">${g.single ? 'Pojedyncze utwory' : `${dayPart(g.from)}, ${esc(g.artist)}`}</span>
          <span class="track-sub">${agoLabel(g.to)} · ${clock(g.from)}–${clock(g.to)} · ${n} ${plural(n, 'utwór', 'utwory', 'utworów')}</span></span></summary>
      <ol class="tracklist">${g.plays.map((r) => recentRow(r, first)).join('')}</ol></details>`;
  }).join('') : '<p class="no-data">Brak odsłuchów.</p>';
  more.innerHTML = (res.more ? '<button type="button" class="more-btn" data-more-recent="more">Pokaż starsze</button>' : '')
    + (count > base ? '<button type="button" class="more-btn" data-more-recent="less">Pokaż mniej</button>' : '');
  enter(el, `${state.slot}|${res.groups.length ? res.groups[0].to : 0}`);
}
