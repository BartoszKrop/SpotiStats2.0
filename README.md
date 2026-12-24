# SpotiStats

**Moje projekty:** [Mountained](https://mountained.pl) · [ChessStats (Chess.com)](https://bartoszkrop.github.io/ChessCom-Analiza/) · [SpotiStats (Spotify)](https://bartoszkrop.github.io/SpotiStats2.0/)

Statystyki słuchania Spotify w stylu stats.fm, liczone z **pełnego eksportu historii** — w całości w przeglądarce. Nic nie jest wysyłane na serwer; dane zostają w IndexedDB tej przeglądarki.

**Strona:** https://bartoszkrop.github.io/SpotiStats2.0/ (GitHub Pages z gałęzi `main`)

## Co potrafi

- **Zakładki:** Przegląd, Odkrycia, Nawyki, W czasie, Znajomi (dolne menu na telefonie, pasek boczny na komputerze). „Ułóż sekcje” w menu „⋯” zmienia kolejność i ukrywa sekcje.
- **Zakresy:** 7 dni, 28 dni, pół roku, wybrany rok kalendarzowy, cały czas.
  7/28 dni i pół roku liczone są wstecz od **ostatniego odsłuchu w danych** (eksport bywa sprzed kilku tygodni, więc „od dziś” dawałoby pusto).
- **Top 10** wykonawców, utworów i albumów — sortowanie wg czasu albo wg liczby odtworzeń.
- **W czasie** — na górze Wyścig, pod nim jedna sekcja z przełącznikiem Ranking / Dwa okresy (porównanie dowolnych dwóch lat, miesięcy albo dat).
- **Ranking** — przełącznik Minuty / Pozycja (miejsce w rankingu w każdym okresie); wykres liniowy minut słuchania (dni / tygodnie / miesiące) dla top 10 wykonawców albo utworów z wybranego zakresu; legenda pozwala włączać i wyłączać linie.
- **Wyścig** — animowane słupki top 10 wykonawców, utworów albo albumów przez całą historię: odtwarzanie, suwak czasu, prędkość, suma od początku albo z ostatnich 12 lub 6 miesięcy.
- **Na szczycie** — kto jest nr 1 w tym tygodniu, najdłuższa seria na nr 1, najwięcej tygodni na szczycie i największe tygodnie (wykonawcy albo utwory).
- **Hasło do strony** — pierwsze wejście na danym urządzeniu pyta o hasło (z podpowiedzią), potem przeglądarka je pamięta. Wszystkie pliki na gałęzi `dane` są zaszyfrowane tym hasłem (AES-256-GCM, klucz z PBKDF2), więc bez niego nie da się ich odczytać ani ze strony, ani z repo. „Zapomnij hasło” w menu „⋯” → „Dane i konto” blokuje urządzenie z powrotem.
- **Logowanie na konto** — po haśle ekran „Kto słucha?”: wybierasz osobę i widzisz tylko jej statystyki; „Zmień konto” (w menu „⋯” → „Dane i konto” albo klik w awatar) wraca do wyboru.
- **5 kont** — Ty + 4 znajomych (limit Spotify dla prywatnych aplikacji). Każde konto ma osobny eksport w przeglądarce i osobny automat.
- **Wykonawca w czasie** — wykres dowolnego wykonawcy (wyszukiwarka albo klik w topce), cały czas lub wybrany zakres, do tego jego najczęściej słuchane utwory.
- **Teraz gra** — po połączeniu Spotify na Przeglądzie widać utwór, który właśnie leci, który to odsłuch i od którego roku go znasz.
- **Co po nim włączasz** — w karcie utworu: co zwykle leci zaraz potem.
- **Obrazek wykonawcy** — w karcie wykonawcy: grafika 9:16 do wysłania (minuty, najlepsze miejsce w topce, ulubione utwory).
- **Karta wykonawcy** — klik w dowolnego wykonawcę (topka, utwór, rekord) otwiera jego kartę na wierzchu; gest/przycisk „wstecz” ją zamyka.
- Na telefonie: wybór okresu przypięty u góry, zakładki na dole pod kciukiem, eksport, zapis na GitHubie, automat i hasło w oknie „Dane i konto” (menu „⋯”).
- **Interaktywne wykresy** — na każdym wykresie klik w nazwę w legendzie włącza/wyłącza serię, a najechanie (lub fokus) wyróżnia ją i przygasza resztę. W karcie wykonawcy można dodać do 4 innych wykonawców do porównania. Słupki „Kiedy słuchasz” po dotknięciu pokazują minuty i udział.
- **Dzień po dniu** (Nawyki) — kalendarz roku, pełna lista odsłuchów wybranego dnia i ten sam dzień w innych latach.
- **Co zostało z odkryć** — ilu nowych wykonawców słuchasz nadal po 3 miesiącach, rok po roku.
- **Białe plamy** — utwory z ulubionych albumów, których nie ma w Twojej historii (listy utworów z Deezera, wysyłana jest tylko nazwa wykonawcy i albumu).
- **Krzywa życia utworu** — w karcie utworu: kiedy się rozkręcił, kiedy miał szczyt i kiedy się znudził.
- **Kiedy odpuszczasz**, **Album: całość czy single**, **Ścieżki dźwiękowe wyjazdów** — w zakładce Nawyki.
- **Zwroty akcji** — wyścig zwalnia przy zmianie lidera, a listą pod spodem można wrócić do tych momentów.
- **Półka z albumami** — w Topkach: grubość grzbietu to minuty, stuknięcie wysuwa płytę, a okładka otwiera kartę albumu (przełącznik Półka / Lista).
- **Gatunki** i **Z jakich lat jest Twoja muzyka** — w Odkryciach, z danych `muzyka.json`, które automat zbiera z Deezera (`scripts/muzyka.mjs`; wysyłane są tylko nazwy wykonawców i albumów).
- **Sesje słuchania** — w Nawykach: najdłuższe ciągi i utwory, od których zaczynasz.
- **Wspólne pole ze znajomym** — kto Was łączy, a kto jest bliższy jednej osobie.
- **Muzyczny swat** i **Kto był pierwszy** — w zakładce Znajomi: co możecie sobie polecić i kto wcześniej odkrył wspólnego wykonawcę.
- Podcasty, audiobooki i wpisy bez wykonawcy są **pomijane**. Duplikaty z nakładających się plików są usuwane.
- „Odtworzenie” liczy się od 30 s słuchania (jak w stats.fm); minuty liczą się zawsze.

## Automatyczne dociąganie nowych odsłuchów

Jak w stats.fm: eksport wczytujesz raz, a nowe odsłuchy dociągają się same.

- Workflow `.github/workflows/spotify-sync.yml` co godzinę pyta Spotify o 50 ostatnich utworów każdego podłączonego konta (`/me/player/recently-played`) i dopisuje nowe do `konta/<n>/odsluchy/<rok>.json` na gałęzi **`dane`** (publicznej, ale z zaszyfrowanymi plikami). Spis kont: `konta.json`.
- Znajomego dodajesz: developer.spotify.com → Twoja aplikacja → User Management, potem wysyłasz mu link `spotify.html?konto=<n>`, a kod, który odeśle, wklejasz w **Run workflow** z wybranym kontem.
- Strona przy otwarciu pobiera te pliki i dokłada odsłuchy **nowsze niż koniec eksportu**, więc nic się nie dubluje. Świeży eksport zawsze ma pierwszeństwo.
- Refresh token leży na gałęzi `dane` zaszyfrowany (AES-256-GCM) kluczem z sekretu `SPOTIFY_CLIENT_SECRET`.
- API nie mówi, ile utworu faktycznie słuchano (zwraca tylko te grane ≥30 s). Automat zapisuje pełną długość, a strona skraca ją do Twojej typowej długości odsłuchu z eksportu (`calibrateLive` w `insights.js`) i oznacza takie minuty znakiem „≈”.
- Spotify unieważnia logowanie po ok. 6 miesiącach — strona pokaże baner i trzeba zalogować się ponownie.

Konfiguracja krok po kroku jest na podstronie **`spotify.html`** (link „⟳ Automat” w górnym pasku). W skrócie: aplikacja na developer.spotify.com (wymaga Premium), dwa sekrety w repo (`SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`), logowanie na `spotify.html` i przekazanie kodu do workflow przez **Run workflow**.

## Hasło i szyfrowanie

- `szyfr.json` (w repo) to sól, liczba iteracji, podpowiedź i zaszyfrowany „sprawdzacz” hasła. Samego hasła nie ma w repo.
- Automat szyfruje dane hasłem z sekretu Actions **`SPOTISTATS_HASLO`** (Settings → Secrets and variables → Actions). Bez sekretu zapisuje jeszcze jawnie (z ostrzeżeniem w logu); po dodaniu sekretu przy najbliższym uruchomieniu szyfruje wszystkie jawne pliki.
- Stara, jawna historia gałęzi `dane`: Run workflow → zaznacz „usuń starą (jawną) historię gałęzi dane”. Zostaje jeden commit z zaszyfrowanymi plikami.
- Zmiana hasła: nowy `szyfr.json` (`node -e` z `crypt.js` → `createConfig`) wymaga też ponownego zaszyfrowania danych — najprościej poprosić Claude'a.
- Ochrona jest na miarę hasła: krótkie hasło z podpowiedzią odsiewa przypadkowe osoby, ale zdeterminowany ktoś może je zgadnąć offline.

## Działanie offline i szybki start

Po pierwszym wejściu strona otwiera się z pamięci urządzenia, także bez internetu (`sw.js`). Najpierw widać ostatnio pobrane dane, a świeże odsłuchy dociągają się w tle (też po powrocie do aplikacji). Dane z GitHuba leżą w pamięci w tej samej postaci co na GitHubie (z hasłem — zaszyfrowane). Nowa wersja strony pobiera się w tle i działa od następnego otwarcia.

## Jak zdobyć dane

1. spotify.com → Konto → **Prywatność** → zaznacz **„Rozszerzona historia strumieniowania”** (Extended streaming history) → poproś o dane.
2. Po kilku dniach przyjdzie mail z plikiem `my_spotify_data.zip`.
3. Otwórz stronę i wrzuć ten `.zip` w całości (albo pliki `Streaming_History_Audio_*.json`).

Działa też krótki eksport „Dane konta” (`StreamingHistory_music_*.json`, tylko ostatni rok). Jeśli wrzucisz oba, krótki jest ignorowany, żeby nic się nie zdublowało.

## Uruchomienie lokalnie

Bez builda i bez zależności. Wystarczy otworzyć `index.html` w przeglądarce (działa też z `file://`) albo:

```bash
python3 -m http.server 8080   # potem http://localhost:8080
```

## Testy

```bash
node --test
```

## Pliki

| Plik | Co robi |
|------|---------|
| `index.html`, `styles.css` | strona |
| `app.js` | import, zapis w IndexedDB, renderowanie |
| `analytics.js` | czyste funkcje: normalizacja, zakresy, topki, osie czasu |
| `insights.js` | czyste funkcje: szacowanie minut z automatu i wnioski z historii |
| `charts.js` | wykres liniowy w SVG |
| `sw.js` | service worker: otwieranie z pamięci urządzenia i działanie offline |
| `race.js` | animacja „Wyścigu wykonawców” |
| `jszip.min.js` | odczyt .zip (lokalnie, bez CDN) |
| `live.js` | odczyt dociągniętych odsłuchów z gałęzi `dane`, ekran hasła (klucz) |
| `crypt.js`, `szyfr.json` | szyfrowanie danych hasłem (przeglądarka i automat) |
| `spotify.html` | jednorazowe połączenie automatu ze Spotify |
| `scripts/spotify-sync.mjs` | skrypt automatu (GitHub Actions) |
