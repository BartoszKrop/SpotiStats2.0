/*
 * SpotiStats — Zakładka Nawyki: kiedy słuchasz, albumy w całości, wyjazdy, przewijanie i urządzenia.
 * Najważniejsze: renderWhen, renderAlbums, renderTrips, renderHabits.
 */
'use strict';

// ─── KIEDY SŁUCHASZ
const DAY_NAMES = ['Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob', 'Nd'];
let whenData = null;
function bars(values, labels, peak, labelEvery = 1, fmt) {
  const max = Math.max(1, ...values);
  return values.map((v, i) => `<div class="bar${i === peak ? ' is-peak' : ''}" data-i="${i}" aria-label="${esc(fmt(i, v))}" style="--d:${i * 14}ms">
      <span class="bar__fill" style="height:${Math.max(v ? 3 : 0, (v / max) * 100)}%"></span>
      <span class="bar__label">${i % labelEvery === 0 ? labels[i] : ''}</span></div>`).join('');
}
function renderWhen(slice) {
  const r = A.listeningHours(slice);
  const hourLabels = Array.from({ length: 24 }, (_, h) => String(h));
  const hh = (h) => `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`;
  document.getElementById('when-hours').innerHTML = bars(r.hours, hourLabels, r.peakHour, 3, (i, v) => `${hh(i)} · ${nf.format(minutes(v))} min`);
  document.getElementById('when-days').innerHTML = bars(r.days, DAY_NAMES, r.peakDay, 1, (i, v) => `${DAY_NAMES[i]} · ${nf.format(minutes(v))} min`);
  const share = (v, all) => (all ? ` · ${Math.round((v / all) * 100)}%` : '');
  const totalH = r.hours.reduce((a, b) => a + b, 0);
  document.getElementById('when-hours-out').innerHTML = r.total ? `Szczyt: <b>${hh(r.peakHour)}</b> · ${nf.format(minutes(r.hours[r.peakHour]))} min${share(r.hours[r.peakHour], totalH)}` : '';
  document.getElementById('when-days-out').innerHTML = r.total ? `Szczyt: <b>${DAY_NAMES[r.peakDay]}</b> · ${nf.format(minutes(r.days[r.peakDay]))} min${share(r.days[r.peakDay], totalH)}` : '';
  const typeEl = document.getElementById('when-type');
  const lt = A.listenerType(r);
  typeEl.classList.toggle('hidden', !lt);
  if (lt) {
    const pct = (x) => `${Math.round(x * 100)}%`;
    typeEl.innerHTML = `<b>${lt.label}</b> · ${pct(lt.share)} słuchania przypada na ${lt.range}${lt.isWeekender ? ` · <b>Weekendowiec</b>: ${pct(lt.weekend)} czasu w sobotę i niedzielę` : ''}`;
  }
  whenData = { r, hh, totalH, share };
  enter(document.getElementById('sec-when'), dataSig());
}

// ─── ALBUM: CAŁOŚĆ CZY SINGLE
const albumsCache = new WeakMap();
let lastAlbumsSlice = null;
function renderAlbums(slice) {
  if (slice) lastAlbumsSlice = slice; else slice = lastAlbumsSlice;
  if (!slice) return;
  const el = document.getElementById('albums-body');
  const list = cached(albumsCache, slice, () => I.albumHabits(slice));
  if (!list.length) { el.innerHTML = '<p class="no-data">W tym okresie żaden album nie ma jeszcze 12 odtworzeń i 4 różnych utworów. Wybierz dłuższy okres.</p>'; return; }
  const of = (k) => list.filter((a) => a.kind === k);
  const whole = of('whole'), few = of('few');
  const row = (a, i, sub, val) => `<li class="track-row" data-artist="${esc(a.artist)}" data-item="album" data-key="${encodeURIComponent(a.key)}" tabindex="0" role="button"><span class="track-rank">${i + 1}</span>${coverAvatar(a.name, a.artist, a.name, 'avatar--cover')}
      <span class="track-text"><span class="track-name">${esc(a.name)}</span><span class="track-sub">${sub}</span></span><span class="track-val">${val}</span></li>`;
  const col = (title, l, id, make) => (l.length ? `<div><h3 class="sub-title">${title}</h3><ol class="tracklist">${l.slice(0, listLimit(id)).map(make).join('')}</ol>${moreButtons(id, l.length)}</div>` : '');
  const cols = col('Słuchasz w całości', whole, 'alwhole', (a, i) => row(a, i, esc(a.artist), `${nf.format(a.runs)} ${a.runs === 1 ? 'raz' : 'razy'} <small>ciągiem</small>`))
    + col('Dla dwóch utworów', few, 'alfew', (a, i) => row(a, i, a.top.map((t) => esc(t.name)).join(', '), `${pctOf(a.topShare)} <small>odtworzeń</small>`));
  el.innerHTML = `${cols ? `<div class="duo">${cols}</div>` : '<p class="no-data">W tym okresie żaden album nie leci ciągiem ani nie trzyma się na dwóch utworach.</p>'}
      <p class="hint">Sprawdzone albumy: ${nf.format(list.length)}${of('mix').length ? `, z czego pośrodku: ${nf.format(of('mix').length)} (różne utwory, ale nie po kolei)` : ''}.</p>`;
  enter(document.getElementById('sec-albums'), dataSig());
}

// ─── ŚCIEŻKI DŹWIĘKOWE WYJAZDÓW
/** Kod kraju w ramce zamiast emoji; kolor z kodu, więc ten sam kraj zawsze wygląda tak samo. */
const flagOf = (cc) => `<svg class="flag" viewBox="0 0 32 22" aria-hidden="true" style="--h:${hueOf(cc)}"><rect width="32" height="22" rx="4"/><text x="16" y="15.5">${esc(cc)}</text></svg>`;
const tripsCache = new WeakMap();
const REUPLOAD = `<div class="habits-empty"><p><b>Wgraj ponownie pełny eksport ze Spotify.</b> Obecny zapis nie zawiera krajów. Odsłuchy się nie zdublują, dojdą tylko brakujące informacje. Potem w menu ⋯ → Automat i kopia zapisz kopię na GitHubie, żeby były na każdym urządzeniu.</p>
    <label for="reimport-files" class="btn btn--primary btn--sm">Wybierz plik eksportu</label></div>`;
function renderTrips() {
  const el = document.getElementById('trips-body');
  const t = tripsOf(state.rows);
  // Bez krajów w eksporcie sekcja nie ma czego pokazać; o ponowne wgranie prosi „Przewijanie i urządzenia”.
  const off = getHidden();
  document.getElementById('sec-trips').classList.toggle('hidden', off.has('sec-trips') || !t.known && !off.has('sec-habits'));
  if (!t.known) { el.innerHTML = REUPLOAD; return; }
  if (!t.list.length) { el.innerHTML = '<p class="no-data">Nie widać żadnego wyjazdu za granicę z muzyką.</p>'; return; }
  const open = new Set([...el.querySelectorAll('details[open]')].map((d) => d.dataset.trip));
  const shown = t.list.slice(0, listLimit('trips'));
  const years = [...new Set(shown.map((x) => new Date(x.from).getFullYear()))];
  const byArtist = new Map();
  for (const x of t.list) byArtist.set(x.artist.name, (byArtist.get(x.artist.name) || 0) + x.artist.ms);
  const total = t.list.reduce((a, x) => a + x.spanDays, 0);
  el.innerHTML = `<div class="axis">${years.map((y) => `<h3 class="axis__year">${y}</h3>${shown.filter((x) => new Date(x.from).getFullYear() === y).map((x) => `<details class="fold axis__trip" data-trip="${x.from}"${open.has(String(x.from)) ? ' open' : ''}><summary>${flagOf(x.cc)}
        <span class="track-text"><span class="track-name">${esc(countryName(x.cc))}</span><span class="track-sub">${plDays(x.spanDays)} · ${fmtSpan(x.from, x.to + 1)}</span></span>
        <span class="fold-val"><b>${esc(x.artist.name)}</b><small>${nf.format(minutes(x.ms))} min muzyki</small></span></summary>
        <ol class="tracklist">${x.tracks.map((it, i) => pickedTrackRow(it, i, esc(it.artist), `${nf.format(it.plays)} odtw.`)).join('')}</ol></details>`).join('')}`).join('')}</div>${moreButtons('trips', t.list.length)}
    <dl class="stats stats--2">${stat('Dni za granicą', nf.format(total), `wyjazdy: ${nf.format(t.list.length)}`)}${stat('Grał najczęściej', esc([...byArtist].sort((a, b) => b[1] - a[1])[0][0]), 'na wyjazdach')}</dl>`;
}

// ─── PRZEWIJANIE, URZĄDZENIA, KRAJE
const PLAT_NAMES = { phone: 'Telefon lub tablet', pc: 'Komputer', web: 'Przeglądarka', tv: 'Telewizor lub konsola', speaker: 'Głośnik', other: 'Inne' };
let regionNames = null;
try { regionNames = new Intl.DisplayNames(['pl'], { type: 'region' }); } catch { /* stara przeglądarka: zostaje kod kraju */ }
function countryName(cc) {
  try { return (regionNames && regionNames.of(cc)) || cc; } catch { return cc; }
}
function shareBars(list, nameOf) {
  const shown = list.slice(0, 6);
  const rest = list.length - shown.length;
  return `<ul class="shares">${shown.map((e) => `<li title="${nf.format(e.plays)} odtw.">
        <span class="shares-name">${esc(nameOf(e.id))}</span><span class="shares-val"><b>${pctOf(e.share)}</b> ${nf.format(minutes(e.ms))} min</span>
        <span class="shares-track" aria-hidden="true"><i style="width:${Math.max(1, e.share * 100).toFixed(1)}%"></i></span></li>`).join('')}</ul>${rest ? `<p class="hint">Pozostałe kraje: ${rest}</p>` : ''}`;
}
const secs = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${nf.format(Math.round(ms / 6000) / 10)} min`);
/** Po jakim czasie przewijasz i co porzucasz tuż przed końcem. */
function skipWhen(w) {
  if (!w.count) return '';
  const max = Math.max(...w.steps.map((s) => s.n));
  return `<div class="habits-head"><h4>Kiedy odpuszczasz</h4><span class="section-hint">zwykle po ${secs(w.medianMs)}</span></div>
      <ul class="steps">${w.steps.map((s) => `<li><span>${s.label}</span><span class="shares-track" aria-hidden="true"><i class="${s.n === max ? '' : 'is-dim'}" style="width:${((s.n / max) * 100).toFixed(1)}%"></i></span><b>${pctOf(s.n / w.count)}</b></li>`).join('')}</ul>`;
}
const habitsCache = new WeakMap();
const extrasCache = new WeakMap();
const olderCache = new WeakMap();
const hasExtras = (r) => r.skip !== undefined || Boolean(r.plat || r.cc);
function olderHabits(slice) {
  if (slice.some(hasExtras)) return null;
  const rows = state.rows;
  let i = rows.length - 1;
  while (i >= 0 && !hasExtras(rows[i])) i--;
  if (i < 0) return null;
  const { from, to } = currentBounds();
  if (rows[i].t >= from) return null; // eksport jest nowszy niż ten okres, więc to po prostu pusty okres w historii
  const end = rows[i].t + 1;
  return { rows: A.sliceRange(rows, end - (to - from), end), from: end - (to - from), to: end };
}
let lastHabitsSlice = null;
function renderHabits(slice) {
  if (slice) lastHabitsSlice = slice; else slice = lastHabitsSlice;
  if (!slice) return;
  const el = document.getElementById('habits-body');
  // Automat nie zna przewinięć, urządzeń ani krajów. Dla świeżego okresu pokazujemy więc ostatni równie długi z eksportu.
  const older = cached(olderCache, slice, () => ({ v: olderHabits(slice) })).v;
  if (older) slice = older.rows;
  const h = cached(habitsCache, slice, () => ({ skip: A.skipStats(slice), plat: A.breakdown(slice, 'plat'), cc: A.breakdown(slice, 'cc'), when: I.skipMoments(slice, state.rows), top: {} }));
  const known = Math.max(h.skip.known, h.plat.known, h.cc.known);
  if (!known) {
    const any = cached(extrasCache, state.rows, () => ({ v: state.rows.some(hasExtras) })).v;
    el.innerHTML = any
      ? '<p class="no-data">W tym okresie nie ma odsłuchów z eksportu, a automat nie zapisuje przewinięć, urządzeń ani krajów. Wybierz wcześniejszy okres albo dodaj nowszy eksport.</p>'
      : `<div class="habits-empty"><p><b>Wgraj ponownie pełny eksport ze Spotify.</b> Obecny zapis nie zawiera przewinięć, urządzeń ani krajów, więc nie widać też wyjazdów. Odsłuchy się nie zdublują, dojdą tylko brakujące informacje. Potem wybierz „Zapisz na GitHubie” w menu ⋯ → Dane i konto, żeby były na każdym urządzeniu.</p>
          <label for="reimport-files" class="btn btn--primary btn--sm">Wybierz plik eksportu</label></div>`;
    enter(document.getElementById('sec-habits'), dataSig());
    return;
  }
  const almost = h.when.almost;
  const kind = state.skipKind === 'almost' && !almost.length ? 'track' : state.skipKind;
  const top = kind === 'almost' ? almost : (h.top[kind] ||= A.mostSkipped(slice, kind, { limit: 25 }));
  const rows = top.slice(0, listLimit('skip')).map((it, i) => {
    if (kind === 'almost') return pickedTrackRow(it, i, `${esc(it.artist)} · ${secs(it.left)} przed końcem`, `${nf.format(it.n)} razy`);
    const val = `${pctOf(it.rate)} <small>${nf.format(it.skipped)} z ${nf.format(it.known)}</small>`;
    if (kind === 'track') return pickedTrackRow(it, i, esc(it.artist), val);
    return `<li class="track-row" data-artist="${esc(it.name)}" tabindex="0" role="button" title="Pokaż wykres: ${esc(it.name)}"><span class="track-rank">${i + 1}</span>${artistAvatar(it.name, 'avatar--cover avatar--round')}
        <span class="track-text"><span class="track-name">${esc(it.name)}</span></span><span class="track-val">${val}</span></li>`;
  }).join('');
  const none = '<p class="no-data">Brak tych danych w tym okresie.</p>';
  const seg = [['track', 'Utwory'], ['artist', 'Wykonawcy'], ...(almost.length ? [['almost', 'Pod koniec']] : [])].map(([k, l]) => `<button type="button" data-skip-kind="${k}" class="${k === kind ? 'is-active' : ''}" aria-pressed="${k === kind}">${l}</button>`).join('');
  el.innerHTML = `${older ? `<p class="habits-older"><svg class="ico" aria-hidden="true"><use href="#i-clock"/></svg><span>Dane z okresu <b>${fmtSpan(older.from, older.to)}</b>, bo tam kończy się Twój eksport. Automat nie zapisuje przewinięć, urządzeń ani krajów.</span></p>` : ''}<div class="duo">
        <div>
          <h3 class="sub-title">Przewijanie</h3>
          ${h.skip.known ? `<p class="habits-big"><b>${pctOf(h.skip.skipped / h.skip.known)}</b> odsłuchów przewijasz przed końcem <small>${nf.format(h.skip.skipped)} z ${nf.format(h.skip.known)}</small></p>
          <div class="habits-head"><h4>${kind === 'almost' ? 'Porzucane tuż przed końcem' : 'Najczęściej przewijane'}</h4><div class="seg seg--sm" role="group" aria-label="Co pokazać">${seg}</div></div>
          ${rows ? `<ol class="tracklist">${rows}</ol>${moreButtons('skip', top.length)}` : '<p class="no-data">Nic nie zostało przewinięte co najmniej 3 razy.</p>'}${skipWhen(h.when)}` : none}
        </div>
        <div>
          <h3 class="sub-title">Urządzenia</h3>${h.plat.known ? shareBars(h.plat.list, (id) => PLAT_NAMES[id] || id) : none}
          <h3 class="sub-title sub-title--next">Kraje</h3>${h.cc.known ? shareBars(h.cc.list, countryName) : none}
        </div>
      </div>
      <p class="hint habits-note">${!older && known < slice.length ? `Dane z eksportu: ${nf.format(known)} z ${nf.format(slice.length)} odsłuchów w tym okresie. Automat ich nie zapisuje. ` : ''}Ranking przewijanych obejmuje pozycje z co najmniej 5 odsłuchami i 3 przewinięciami. Udziały urządzeń i krajów liczymy z czasu słuchania.</p>`;
  enter(document.getElementById('sec-habits'), dataSig());
}
