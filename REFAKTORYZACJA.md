# Refaktoryzacja z wykorzystaniem AI (spotkanie 7)

Data: 2026-12-07. Narzędzie: **Claude Code** (asystent AI firmy Anthropic, model Claude Opus 5.5),
uruchomiony w repozytorium projektu. W środowisku Dev Container skonfigurowano również rozszerzenie
GitHub Copilot, ale ta refaktoryzacja została wykonana z Claude Code.

## Przebieg

1. **Pomiar przed zmianami.** Dodano skrypt `bench/benchmark.mjs` (`npm run bench`), który mierzy
   najczęstsze operacje biblioteki. Każdy pomiar uruchomiono 3 razy; w tabeli są mediany.
2. **Analiza kodu przez AI.** Asystent przeczytał moduły `src/` i wskazał miejsca, w których ta sama praca
   jest wykonywana wielokrotnie (dla każdego zapytania lub każdego rekordu), choć wynik się nie zmienia.
3. **Ocena sugestii przez zespół.** Część sugestii przyjęto, część odrzucono (niżej, z uzasadnieniem).
4. **Wprowadzenie zmian i testy.** Do każdej zmiany dopisano testy (`test/refaktoryzacja.test.ts`).
   Wszystkie 74 testy przechodzą, pokrycie linii 96,4% (przed zmianami 96,3%).
5. **Pomiar po zmianach** tym samym skryptem.

## Wprowadzone zmiany

| # | Plik | Problem wskazany przez AI | Zmiana |
| --- | --- | --- | --- |
| 1 | `src/pricing.ts` | `Pricing.find()` przy każdym zapytaniu normalizował nazwę modelu (5 wyrażeń regularnych) i przeszukiwał cały cennik, choć aplikacja używa kilku nazw modeli | Pamięć podręczna wyników `find()` według nazwy modelu; czyszczona po `set()` i `delete()`, ograniczona do 1000 nazw |
| 2 | `src/storage.ts` | `JsonlFileStorage.append()` wywoływał `mkdirSync` przy każdym zapisie | Folder jest tworzony raz; jeśli zniknie w trakcie działania, zostaje odtworzony przy błędzie `ENOENT` |
| 3 | `src/report.ts` | `filterRecords()` dla każdego rekordu parsował datę (także bez filtra czasu) i rozkładał obiekt tagów filtra | Daty parsowane tylko przy filtrze czasu; lista tagów filtra przygotowywana raz |
| 4 | `src/report.ts` | `formatUSD()`: dwie gałęzie warunku zwracały tę samą wartość | Uproszczony warunek, bez zmiany wyniku |

## Wpływ na wydajność

Komputer: Windows 11, Node.js 24.20. Czas jednej operacji w milisekundach (mniej = lepiej).

| Operacja | Przed | Po | Zmiana |
| --- | ---: | ---: | --- |
| `calculateCost` × 10 000 | 10,7 | 3,3 | 3,3 razy szybciej |
| `getRecords({ tags })` na 50 000 rekordów | 20,9 | 3,0 | 6,9 razy szybciej |
| `summary({ groupBy: 'model' })` na 50 000 rekordów | 16,5 | 5,0 | 3,3 razy szybciej |
| `track()` × 50 000 (w pamięci) | 169 | 139 | 18% szybciej |
| `track()` z plikiem JSONL × 5 000 | 2343 | 1401 | 40% szybciej |

API biblioteki się nie zmieniło: istniejący kod użytkowników działa bez zmian.

## Sugestie odrzucone

| Sugestia AI | Dlaczego odrzucona |
| --- | --- |
| Trzymać plik JSONL otwarty (`openSync` + `writeSync`) zamiast otwierać go przy każdym zapisie | Dałoby to dalsze przyspieszenie, ale wymaga nowej metody `close()`; bez niej każdy tracker zostawiałby otwarty plik do końca procesu |
| `MemoryStorage.all()` bez kopiowania tablicy | Kod używający biblioteki mógłby wtedy przypadkiem zmienić historię zapytań |
| Pamiętać sumę kosztów zamiast liczyć ją w `totalCost` | Własny magazyn (`storage`) może zmieniać się poza trackerem; zapamiętana suma mogłaby się rozjechać z danymi |

## Ocena przydatności narzędzia AI

**Przydatne:**
- Szybko wskazało miejsca powtarzanej pracy w całym kodzie (ok. 2000 linii) i zaproponowało poprawki
  z uzasadnieniem.
- Zaproponowało pomiar przed i po zmianach oraz testy nowych zachowań, więc wpływ zmian da się wykazać liczbami.
- Przy każdej sugestii podawało ryzyko, co ułatwiło decyzję o odrzuceniu trzech z nich.

**Ograniczenia:**
- Pierwsza wersja testu napisanego przez AI była błędna: użyła nazwy `moj-model-v2`, którą biblioteka
  celowo skraca do `moj-model` (końcówki wersji z AWS Bedrock). Test wykrył to od razu, ale pokazuje,
  że wygenerowany kod trzeba uruchamiać i sprawdzać.
- Wyniki pomiarów na Windows wahają się między uruchomieniami (np. `track()` od 127 do 320 ms przed
  zmianami), dlatego potrzebne były powtórzenia i mediany.
- Decyzje o tym, co przyjąć, wymagały zrozumienia, jak biblioteka jest używana. Tego AI nie rozstrzyga samo.

**Wniosek:** narzędzie AI przyspieszyło analizę i przygotowanie zmian, ale ostateczne decyzje
i weryfikacja (testy, pomiary) pozostały po stronie zespołu.
