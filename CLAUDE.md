# SpotiStats: instrukcja dla Claude'a

Statystyki słuchania Spotify (jak stats.fm). Statyczna strona na GitHub Pages z gałęzi `main`: czysty JS, bez builda, bez zależności, działa też z `file://` (dlatego zwykłe skrypty, nie moduły ES). Interfejs, komentarze i opisy PR po polsku.

## Jak czytać kod tanio

Nie czytaj całych plików. Najpierw mapa poniżej, potem spis funkcji, potem tylko potrzebne linie:

```bash
grep -nE '^\s*(// ───|(async )?function )' app/home.js   # spis sekcji i funkcji jednego pliku
grep -rn 'function renderKpis' app *.js                  # gdzie jest funkcja
grep -n 'sec-kept' index.html app/*.js *.css             # wszystko o jednej sekcji strony
grep -nF '.kpi-row' *.css                                # reguły są jednoliniowe, więc grep pokazuje je w całości
```

Nigdy nie otwieraj `jszip.min.js`. `styles.css`, `index.html` i `analytics.js` są duże: tylko grep i zakres linii. Opis funkcji dla użytkownika jest w `README.md` i do zmian w kodzie zwykle niepotrzebny.

## Mapa

`app/`: logika strony. Pliki mają **wspólny zasięg** (funkcje i stałe z jednego są widoczne w pozostałych, bez importów), więc nazwy na najwyższym poziomie nie mogą się powtarzać.

| Plik | Co w nim jest |
|---|---|
| `app/core.js` | `state` (cały stan), preferencje, IndexedDB, import eksportu, formatowanie, zakres dat, drobne pomocnicze |
| `app/nav.js` | jeden stos widoków na wierzchu (karty, okna, wyszukiwarka) i „wstecz” |
| `app/images.js` | zdjęcia, okładki, inicjały, linki, HTML przycisku „Posłuchaj” |
| `app/accounts.js` | konta, ekran „Kto słucha?”, „Edytuj profil” |
| `app/render.js` | `setData`, `render()`, zakładki `TABS`, wspólne listy i „Pokaż więcej” |
| `app/motion.js` | FLIP wierszy i zdjęcie rosnące w kartę |
| `app/home.js` | Przegląd: nagłówek, kafelki, topki, „Na szczycie”, ostatnio słuchane |
| `app/discover.js` | Odkrycia: nowości, co zostało, białe plamy, obsesje |
| `app/habits.js` | Nawyki: kiedy słuchasz, albumy, wyjazdy, przewijanie |
| `app/time.js` | W czasie: ranking, wyścig, dwa okresy; legendy wykresów |
| `app/friends.js` | Znajomi: porównanie, swat |
| `app/sheet.js` | okno karty na wierzchu, karta utworu i albumu, obrazek wykonawcy (okno) |
| `app/artist-card.js` | karta wykonawcy, porównanie wykonawców, lista wyboru wykonawcy |
| `app/settings.js` | `openDialog`/`closeDialog` i przyciski w nagłówkach okien |
| `app/order.js` | „Ułóż sekcje”: kolejność, ukrywanie, przeciąganie |
| `app/range.js` | okno własnego zakresu z kalendarzem |
| `app/sync.js` | wczytanie konta, odświeżanie z gałęzi `dane`, zapis eksportu na GitHubie |
| `app/playback.js` | okno „Odtwarzanie Spotify”, playlista, działanie „Posłuchaj” |
| `app/capsule.js` | „Kapsuła czasu” i „Wspólna playlista” |
| `app/summaries.js` | kafel podsumowania na Przeglądzie i ekran „Twoje podsumowania” |
| `app/menu.js` | okno menu „⋯” i „Stan danych” |
| `app/confirm.js` | potwierdzenie usunięcia (co zostaje, co przepadnie) |
| `app/hints.js` | wskazówki na podium przy pierwszym wejściu |
| `app/textsize.js` | „Wielkość tekstu” |
| `app/pull.js` | „Pociągnij, żeby odświeżyć” |
| `app/demo.js` | dane przykładowe |
| `app/events.js` | `wire()`: podpięcie przełączników i kliknięć |
| `app/start.js` | hasło, `init()`, service worker (musi być ostatni) |

Moduły w katalogu głównym (każdy zamknięty, wystawia jeden obiekt `window.Spoti…`):

| Plik | Co w nim jest |
|---|---|
| `analytics.js` | w `app/` jako `A`: normalizacja, zakresy, topki, osie czasu, rankingi, rekordy (czyste funkcje) |
| `insights.js` | w `app/` jako `I`: wnioski z historii, `calibrateLive` (czyste funkcje) |
| `days.js`, `music.js` | dni i podsumowanie roku; gatunki, dekady, sesje (czyste funkcje) |
| `charts.js` | w `app/` jako `C`: wykres liniowy SVG |
| `days-ui.js`, `music-ui.js`, `top-ui.js`, `recap.js`, `race.js`, `now.js`, `search.js`, `poster.js` | rysowanie: kalendarz; półka, gatunki i sesje; fale i podium; podsumowanie roku; wyścig; „Teraz gra”; wyszukiwarka; obrazki 9:16. Dostają `kit` z `init()` i nie sięgają do `state` |
| `art.js` | zdjęcia, okładki i fragmenty utworów z Deezera |
| `live.js`, `cloud.js`, `crypt.js` | odczyt gałęzi `dane`; zapis eksportu na GitHubie; szyfrowanie hasłem |
| `player.js` | Spotify w przeglądarce: logowanie PKCE, playlisty, urządzenia |
| `sw.js` | działanie offline (lista plików `FILES`) |
| `styles.css`, `features.css` | wygląd ogólny; wygląd osobnych funkcji (nowe rzeczy tutaj) |
| `spotify.html`, `scripts/spotify-sync.mjs` | podłączenie automatu; automat co godzinę (`.github/workflows/`) |
| `scripts/muzyka.mjs`, `scripts/okladki.mjs` | gatunki i lata wydania; zdjęcia i okładki (uruchamia automat) |

Wiersz odsłuchu: `{ t, artist, track, album, uri, ms }`, z eksportu także `skip, shuf, plat, cc`; `est: 1` oznacza minuty szacowane. Dane są posortowane po `t`. Po wczytaniu nie zmieniaj `artist`, `track` ani `album` (klucze są zapamiętane na wierszu).

## Typowe zmiany

- **Nowa sekcja:** `<section id="sec-…" class="section card">` w `index.html`, id w `TABS[…].secs` i funkcja w `TABS[…].parts` (`app/render.js`), nazwa w `ORDER_NAMES` (`app/order.js`), kliknięcia w `wire()`. Rysuje się tylko otwarta zakładka.
- **Nowe liczenie:** czysta funkcja w `analytics.js`, `insights.js`, `days.js` albo `music.js`, dopisana do `API`, z testem. Ciężkie wyniki z całej historii przez `cached()`, ew. `warmUp()`: historia ma ponad 100 tys. wierszy.
- **Nowy plik:** `<script>` w `index.html`, `FILES` w `sw.js`, wiersz w mapie powyżej (pilnują testy).
- **Nowa lista:** `trackList()` albo klasy `tracklist` + `track-row`; na telefonie najpierw 3 pozycje (`listSteps`).
- **Nowe okno:** `openDialog`/`closeDialog` i klasy `panel-box`, `panel-title`, `panel-text`. Nie wciskaj paneli w stronę.
- **Każda zmiana JS lub CSS:** podbij jeden wspólny numer wersji: `sed -i -E 's/(\.(js|css))\?v=[0-9]+/\1?v=NOWY/' index.html spotify.html`.

## Zasady wyglądu

Najpierw telefon (iPhone), potem komputer. Statystyki jako jeden panel z cienkimi liniami (`stat()`, `.stats`), nie luźne kafelki. Kolory i odstępy ze zmiennych w `:root`; zielony tylko dla najważniejszej rzeczy. `:hover` tylko w `@media (hover: hover)`. Pola tekstowe mają co najmniej 16 px. Nie wołaj `render()` po wczytaniu zdjęć (miga).

## Pułapki

- Cały tekst z danych w HTML przechodzi przez `esc()`.
- „Posłuchaj”: nasłuch w fazie capture; na iPhonie dźwięk trzeba włączyć od razu w kliknięciu, przed `await` (stąd `SILENCE`). Przy utworze nigdy nie przenosi samo do Spotify.
- Service worker: nowa wersja działa od następnego otwarcia strony.
- Dane na gałęzi `dane` są zaszyfrowane, repo jest publiczne: żadnych haseł, tokenów ani prywatnych danych w kodzie, testach i PR.

## Sprawdzanie przed PR

```bash
node --test                                  # ok. 2 s
node scripts/podglad.mjs                     # wszystkie widoki na telefonie, błędy strony, zrzuty w /tmp/podglad
node scripts/podglad.mjs --tylko home,karta  # tylko wybrane; --komputer = szeroki ekran
```

Nie pisz własnych skryptów Playwrighta: `podglad.mjs` omija hasło i ładuje dane przykładowe; nowy widok dopisz do `VIEWS`. Deezer i Spotify są w kontenerze zablokowane.
