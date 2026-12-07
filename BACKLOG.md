# Product Backlog: llm-tracker

Moduł npm (wariant 2): automatyczne zliczanie tokenów i kosztów zapytań do API modeli językowych.
Zespół: Wiktoria Sobańska, Oliver Wójcik. Repozytorium: https://github.com/ODawgAce/llm-tracker

Priorytety: **M** (must), **S** (should), **C** (could). Status: ✅ zrobione, ⏳ do zrobienia przez zespół.

## Sprint 1 · Podział na grupy, wybór tematu

| # | Zadanie | Priorytet | Status |
| --- | --- | --- | --- |
| 1 | Zespół dwuosobowy, wybór wariantu 2 (moduł npm) i tematu | M | ✅ |
| 2 | Repozytorium na GitHubie | M | ✅ |
| 3 | Product Backlog (ten plik) | M | ✅ |

## Sprint 2 · Podstawowa funkcjonalność

| # | Zadanie | Priorytet | Status |
| --- | --- | --- | --- |
| 4 | Owinięcie klienta OpenAI (`wrapOpenAI`), zapytania zwykłe i strumieniowane | M | ✅ |
| 5 | Kalkulator kosztów z cennikiem modeli (`calculateCost`, `Pricing`) | M | ✅ |
| 6 | Logowanie zapytań do konsoli i pliku JSON Lines | M | ✅ |

## Sprint 3 · Pełna funkcjonalność, Remote Development, Docker

| # | Zadanie | Priorytet | Status |
| --- | --- | --- | --- |
| 7 | Anthropic (`wrapAnthropic`) i Google Gemini (`wrapGemini`) | M | ✅ |
| 8 | Raporty z grupowaniem (model, dostawca, dzień, miesiąc, tag) | M | ✅ |
| 9 | Eksport do JSON i CSV (także w formacie dla polskiego Excela) | M | ✅ |
| 10 | CLI `llm-tracker` (`report`, `export`, `cost`, `models`) | S | ✅ |
| 11 | Pokaz bez kluczy API (`npm run pokaz`, `npm run czat`) | S | ✅ |
| 12 | Środowisko VS Code Remote Development (`.devcontainer/`) | M | ✅ |
| 13 | Uruchomienie środowiska w kontenerze Docker (`Dockerfile`, `docker-compose.yml`) | M | ✅ |

## Sprint 4 · Testy automatyczne

| # | Zadanie | Priorytet | Status |
| --- | --- | --- | --- |
| 14 | Testy jednostkowe i integracyjne z prawdziwymi SDK (Vitest) | M | ✅ |
| 15 | Pomiar pokrycia kodu i progi minimalne (90% linii, 80% gałęzi) | M | ✅ |

## Sprint 5 · CI/CD z Jenkinsem

| # | Zadanie | Priorytet | Status |
| --- | --- | --- | --- |
| 16 | `Jenkinsfile`: instalacja, typecheck, testy z pokryciem, build, pakiet | M | ✅ |
| 17 | Publikacja w npm z Jenkinsa po wypchnięciu tagu `v*` | M | ✅ |
| 18 | Jenkins w kontenerze Docker do pokazu (`jenkins/`) | S | ✅ |
| 19 | GitHub Actions jako drugi CI (Node 22 i 24) | C | ✅ |

## Sprint 6 · Publikacja

| # | Zadanie | Priorytet | Status |
| --- | --- | --- | --- |
| 20 | Wersjonowanie SemVer, CHANGELOG, dokumentacja w README | M | ✅ |
| 21 | Publikacja `@wsobanska/llm-tracker` w npm | M | ⏳ (`npm login`, `npm publish`, zob. [PUBLIKACJA.md](PUBLIKACJA.md)) |

## Sprint 7 · Refaktoryzacja z AI, sprawozdanie

| # | Zadanie | Priorytet | Status |
| --- | --- | --- | --- |
| 22 | Analiza kodu narzędziem AI i wprowadzenie optymalizacji | M | ✅ ([REFAKTORYZACJA.md](REFAKTORYZACJA.md)) |
| 23 | Ocena przydatności narzędzi AI i wpływu na projekt | M | ✅ ([REFAKTORYZACJA.md](REFAKTORYZACJA.md)) |
| 24 | Sprawozdanie końcowe (PDF) | M | ⏳ |

## Pomysły na kolejne wersje

| # | Zadanie | Priorytet |
| --- | --- | --- |
| 25 | Limity budżetowe z ostrzeżeniem lub blokadą po przekroczeniu kwoty | S |
| 26 | Automatyczne pobieranie aktualnego cennika | C |
| 27 | Kolejni dostawcy (Mistral, Cohere, AWS Bedrock) | C |
