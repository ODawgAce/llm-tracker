# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/pl/1.1.0/), wersjonowanie: [SemVer](https://semver.org/lang/pl/).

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
