<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="images/banner-still.webp">
  <img src="images/banner.webp" width="100%" alt="Napis sentinel ze stalowych liter na ceglanej ścianie w nocy. Snop latarki przesuwa się po literach i znajduje za literą n zielonego żuka, kamera obraca się w jego stronę, a żuk ucieka, cały czas w świetle">
</picture>

<h1 align="center">sentinel</h1>

<p align="center"><strong>Znajduje błędy i dziury w Twojej grze i udowadnia je, grając</strong></p>

<p align="center">
  sentinel to plugin do Claude Code dla gier przeglądarkowych i zwykłych gier w sieci. Gra w Twoją grę jak niewygodny gracz, żeby znaleźć, co się psuje, czyta serwer pod kątem dziur, które mają gry, a potem gra oszustem przeciw Twojemu serwerowi, żeby pokazać, które dziury są prawdziwe.
</p>

## Instalacja

```text
/plugin install sentinel --marketplace kinetixia/sentinel
```

Uruchom Claude Code ponownie i napisz po swojemu, na przykład „mam błąd w grze, znajdź go" albo „sprawdź moją grę pod kątem oszustw". Potrzebujesz Node 20 oraz Chrome, Edge, Brave albo Chromium.

## Co robi

Trzy zadania. Poleceń nie musisz znać, Claude uruchamia je za Ciebie.

| `node dist/sentinel.mjs …` | |
| --- | --- |
| `play <gra>` | gra jak niewygodny gracz i zgłasza każdy błąd z linią kodu |
| `secure <gra>` | czyta serwer pod kątem dziur, potem gra oszustem, żeby je potwierdzić |
| `who <gra> "game.player.hp"` | wskazuje linię kodu, która ustawia wartość |

`<gra>` to folder z `index.html` albo adres serwera deweloperskiego. Najpierw Claude pisze krótką trasę, `.sentinel/route.json`, która mówi, co robi gracz, żeby sentinel grał w to miejsce, które się liczy.

### Błędy, których szuka grą

| | |
| --- | --- |
| Awarie | błędy, pętla gry staje albo chodzi dwa razy (podwójna prędkość) |
| Złe liczby | pozycja albo obrót, które stają się NaN, z linią, która je zapisała |
| Liczba klatek | rzeczy szybsze na szybkim ekranie (trasa przy 30, 60 i 120 FPS) |
| Utrata okna | minuta w innym oknie, klawisz wciśnięty, gdy gracz wychodzi |
| Rozmiar okna | rozciągnięty albo źle dopasowany obraz po zmianie rozmiaru |
| Karta graficzna | czarny ekran, który nie wraca, gdy karta zniknęła na chwilę |
| Wczytywanie | plik, który nie dochodzi, uszkodzony albo stary zapis |
| Szarpanie | dzikie klawisze i kliknięcia, potem najkrótsza droga do błędu |

### Dziury, które sprawdza

| | |
| --- | --- |
| Oszustwa | gracz sam decyduje o swoim wyniku, monetach, życiu, pozycji, prędkości |
| Inni gracze | wiadomość mówi, czyj rekord się zmienia, albo zapisuje całą wiadomość |
| Wstrzyknięcia | tekst gracza staje się HTML-em, poleceniem powłoki, bazy albo ścieżką pliku |
| Awaria serwera | `JSON.parse` bez `try`/`catch`, WebSocket bez limitu rozmiaru |
| Sekrety | klucze w kodzie albo w `.env` w gicie, klucze wbudowane w przeglądarkę |
| Reguły | reguły bazy, które pozwalają każdemu pisać, `Math.random()` na tokeny |

Tam, gdzie gra łączy się z serwerem, sentinel gra drugim graczem przeciw serwerowi i potwierdza dziurę tylko wtedy, gdy serwer naprawdę przekaże zmienioną wartość drugiemu graczowi albo wiadomość zrywa połączenie. Mówi w JSON, socket.io, MessagePack i Colyseus.

## Z czym działa

| Gra | Co dostajesz |
| --- | --- |
| three.js | wszystko, z linią kodu dla złej liczby |
| Babylon, Phaser, Pixi, czysty WebGL, canvas | błędy, awarie, utrata okna, zapisy |
| Serwery na ws, socket.io, Colyseus | kod przeczytany i dziury zagrane na żywo |
| Express, Fastify, Koa, Hono, Bun, Deno | kod serwera przeczytany |
| Firebase, Supabase | reguły i klucze przeczytane |

## Ograniczenia

- sentinel ocenia tylko na trasie, którą gra. Czego trasa nie dosięgnie, tego nie zobaczy. Znalezisko z samego kodu to miejsce do sprawdzenia, nie dowód.
- Niczego nie naprawia sam. Pokazuje dziurę i linię; naprawę wybieracie Ty i Claude.
- Liczba klatek i rysowanie to zadanie [ferret](https://github.com/kinetixia/ferret). Roblox to [playermind](https://github.com/kinetixia/playermind). sentinel zgłasza *błędy* zależne od liczby klatek, nie to, jak szybko gra chodzi.

Jeszcze nie sprawdzono: prawdziwej karty graficznej, macOS i Windows, WebGPU rysującego na ekran, Unreala i buildów natywnych (nie przeglądarkowych).

[English](../README.md) · [Zmiany](../CHANGELOG.md) · [Prywatność](../PRIVACY.md) · [Bezpieczeństwo](../SECURITY.md)
