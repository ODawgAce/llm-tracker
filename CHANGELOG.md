# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/pl/1.1.0/), wersjonowanie: [SemVer](https://semver.org/lang/pl/).

## [Unreleased]

### Dodane
- Pokaz na zajęcia bez kluczy API: `npm run pokaz` (krok po kroku) i `npm run czat`
  (czat z wyborem dostawcy i modelu, koszt według cennika wybranego modelu, `/porownaj`, `/eksport`).
  Symulowane API działa na prawdziwych bibliotekach OpenAI, Anthropic i Google (`examples/symulator.mjs`).
- Opcje CSV: `delimiter`, `decimalSeparator`, `bom` oraz gotowe ustawienia `EXCEL_CSV` dla polskiego Excela.
- CLI: `llm-tracker export --excel`.

### Zmienione
- CSV nie zapisuje już liczb w notacji wykładniczej (np. `0.0000001` zamiast `1e-7`).

## [0.1.0] - 2026-12-06

### Dodane
- `LLMTracker`: automatyczne zliczanie tokenów i kosztów dla klientów OpenAI (`wrapOpenAI`),
  Anthropic (`wrapAnthropic`) i Google Gen AI (`wrapGemini`), zapytania zwykłe i strumieniowane.
- Ręczny zapis zapytań (`track`) dla innych dostawców.
- Cennik modeli OpenAI, Anthropic i Google (stan na 2026-12-06) z dopasowaniem nazw z datą,
  cenami cache, długiego kontekstu i zaplanowanymi zmianami cen; `calculateCost`, klasa `Pricing`.
- Tagi (`tags`, `withTags`), zdarzenia `record` i `warning`, logowanie do konsoli.
- Historia w pliku JSON Lines (`logFile`), własne magazyny (`storage`).
- Raporty (`summary`, `report`) z grupowaniem po modelu, dostawcy, dniu, miesiącu, operacji i tagu.
- Eksport do JSON i CSV.
- CLI `llm-tracker`: `report`, `export`, `cost`, `models`.
