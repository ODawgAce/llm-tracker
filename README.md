# llm-tracker

Moduł npm, który pokazuje, **ile kosztuje każde zapytanie do modelu językowego**.
Zlicza tokeny automatycznie, wycenia je według cennika modelu, zapisuje historię zapytań
i tworzy raporty oraz eksport do JSON i CSV.

- **OpenAI**, **Anthropic (Claude)** i **Google Gemini**: wystarczy owinąć klienta SDK jedną linijką
- zapytania zwykłe i **strumieniowane** (`stream: true`, `.stream()`, czaty Gemini)
- cache promptów, tokeny rozumowania, ceny długiego kontekstu, zaplanowane zmiany cen
- **tagi** (np. funkcja aplikacji, użytkownik), także dla całych fragmentów kodu (`withTags`)
- raporty grupowane po modelu, dostawcy, dniu, miesiącu lub tagu
- historia w pliku JSON Lines, która przetrwa restart aplikacji
- **CLI** do raportów, eksportu i kalkulacji kosztów
- bez zależności w czasie działania, TypeScript, Node.js ≥ 22.12

```ts
import OpenAI from 'openai';
import { LLMTracker } from '@wsobanska/llm-tracker';

const tracker = new LLMTracker({ logFile: 'llm-usage.jsonl', log: true });
const openai = tracker.wrapOpenAI(new OpenAI());

await openai.chat.completions.create({ model: 'gpt-5.4-mini', messages: [{ role: 'user', content: 'Cześć!' }] });
// [llm-tracker] openai gpt-5.4-mini-2026-03-17 · 1,200 in / 350 out · $0.001935 · 812 ms

console.log(tracker.report({ groupBy: 'model' }));
```

## Pokaz bez kluczy API

Oba skrypty działają na symulowanym API: zapytania przechodzą przez prawdziwe biblioteki OpenAI,
Anthropic i Google, ale odpowiedzi są przygotowane wcześniej, więc nikt nie płaci za tokeny.

```bash
npm install
npm run pokaz   # pokaz krok po kroku (Enter = następny krok)
npm run czat    # czat: piszesz pytania, zmieniasz dostawcę i model, koszt liczy się na bieżąco
```

W czacie: `/dostawca` (OpenAI, Anthropic, Google), `/model`, `/porownaj` (ile ostatnie zapytanie
kosztowałoby w każdym modelu), `/raport`, `/eksport`, `/nowy`, `/koniec`. Dostawcę i model można też
wybrać od razu: `npm run czat -- --dostawca anthropic --model claude-opus-5-5`.
Pliki z eksportu trafiają do folderu `pokaz-wyniki/`.

## Instalacja

```bash
npm install @wsobanska/llm-tracker
```

SDK dostawców instalujesz osobno (tylko te, których używasz): `openai`, `@anthropic-ai/sdk`, `@google/genai`.
Biblioteka nie importuje żadnego z nich, więc nie dokłada zależności.

## Użycie

### OpenAI

```ts
const openai = tracker.wrapOpenAI(new OpenAI());
```

Zliczane są `chat.completions.create`, `responses.create`, `completions.create` i `embeddings.create`,
zwykłe i strumieniowane, a także zbudowane na nich helpery SDK (`chat.completions.stream()`,
`chat.completions.parse()`, `runTools()`, `responses.stream()`).

> OpenAI podaje zużycie tokenów w strumieniu Chat Completions tylko z opcją
> `stream_options: { include_usage: true }`. Jeśli jej nie ustawisz, tracker ustawi ją sam i ukryje
> dodatkowy fragment z samym zużyciem, więc Twój kod dostaje te same fragmenty co bez trackera.
> Żeby nie zmieniać zapytań, użyj `wrapOpenAI(client, { injectStreamUsage: false })`
> (wtedy strumienie Chat Completions nie są liczone).

### Anthropic (Claude)

```ts
import Anthropic from '@anthropic-ai/sdk';

const anthropic = tracker.wrapAnthropic(new Anthropic());
const message = await anthropic.messages
  .stream({ model: 'claude-opus-5-5', max_tokens: 4096, messages })
  .finalMessage();
```

Zliczane są `messages.create` i `beta.messages.create` (zwykłe i `stream: true`), a więc też
`messages.stream()` i tool runner. Odczyty i zapisy cache (5-minutowego i 1-godzinnego) są wyceniane osobno.

### Google Gemini

```ts
import { GoogleGenAI } from '@google/genai';

const ai = tracker.wrapGemini(new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));
const response = await ai.models.generateContent({ model: 'gemini-3-flash-preview', contents: 'Cześć!' });
```

Zliczane są `models.generateContent` i `models.generateContentStream`, a więc też czaty
(`ai.chats.create()`). Tokeny „myślenia” (`thoughtsTokenCount`) są liczone jako tokeny wyjściowe, bo tak je rozlicza Google.

### Inni dostawcy: zapis ręczny

```ts
tracker.track({ model: 'mistral-large', provider: 'mistral', inputTokens: 1200, outputTokens: 300 });
```

Model bez ceny jest zapisywany z kosztem `null` (tracker ostrzega raz na model). Cenę dodasz opcją `pricing`.

### Tagi

```ts
const tracker = new LLMTracker({ tags: { app: 'sklep', env: 'prod' } });     // każdy rekord
const openai = tracker.wrapOpenAI(new OpenAI(), { tags: { client: 'main' } }); // jeden klient

// Każde zapytanie rozpoczęte wewnątrz (także w zagnieżdżonych funkcjach async):
await tracker.withTags({ feature: 'streszczenia', user: userId }, () => summarize(text));
```

### Raporty

```ts
tracker.summary();                                   // sumy: zapytania, tokeny, koszt
tracker.summary({ groupBy: 'model' });               // + grupy: model | provider | day | month | operation | tag:<klucz>
tracker.summary({ since: '2026-12-01', provider: 'openai', tags: { feature: 'czat' } });
tracker.report({ groupBy: 'tag:feature' });          // to samo jako czytelny tekst
tracker.totalCost;                                   // łączny koszt w USD
```

```
LLM usage report
Period:   2026-12-06T01:52:50.214Z → 2026-12-06T01:52:50.239Z
Requests: 4
Tokens:   10,800 in (6,600 cached) / 2,200 out (0 reasoning)
Cost:     $0.0278

model                    requests  input  cached  output       cost  share
-----------------------  --------  -----  ------  ------  ---------  -----
claude-opus-5-5                 1  5,400   5,000     900    $0.0206  74.2%
gpt-5.4-mini-2026-03-17         2  2,400   1,600     700  $0.003870  13.9%
gemini-3-flash-preview          1  3,000       0     600  $0.003300  11.9%
```

### Eksport

```ts
tracker.exportCSV({ path: 'raporty/grudzien.csv', since: '2026-12-01' });
const json = tracker.exportJSON({ provider: 'anthropic' }); // zwraca tekst; `path` jest opcjonalne
```

CSV ma nagłówek i jeden wiersz na zapytanie: tokeny, koszt całkowity i jego składowe, czas trwania, tagi (jako JSON).

Excel z polskimi ustawieniami oczekuje średnika i przecinka dziesiętnego. Plik, który otworzy się w nim od razu:

```ts
import { EXCEL_CSV } from '@wsobanska/llm-tracker';

tracker.exportCSV({ path: 'koszty.csv', ...EXCEL_CSV }); // średniki, przecinek dziesiętny, BOM UTF-8
```

Własny format: opcje `delimiter`, `decimalSeparator` i `bom`.

### Historia w pliku

```ts
const tracker = new LLMTracker({ logFile: 'llm-usage.jsonl' });
```

Każde zapytanie jest dopisywane jako jedna linia JSON. Po restarcie tracker wczytuje wcześniejsze
rekordy, więc raporty obejmują całą historię. Własny magazyn (np. baza danych) to klasa z metodami
`append`, `all` i `clear` przekazana w opcji `storage`.

### Zdarzenia

```ts
tracker.on('record', (record) => metrics.increment('llm.cost', record.cost ?? 0));
tracker.on('warning', (error) => logger.warn(error.message)); // np. model bez ceny
```

## Cennik

Wbudowany cennik obejmuje aktualne modele OpenAI, Anthropic i Google (ceny standardowe w USD za 1M tokenów,
sprawdzone 2026-12-06 na stronach dostawców). Podgląd: `npx llm-tracker models`.

- Nazwy z datą (`gpt-4o-2024-08-06`, `claude-haiku-4-5-20251001`) i prefiksy platform
  (`models/…`, `us.anthropic.…-v1:0` z Bedrocka) są dopasowywane do rodziny modelu.
- **Długi kontekst**: np. Gemini 3.1 Pro powyżej 200 tys. tokenów wejścia, Claude Haiku 5.5 powyżej 100 tys.
- **Zaplanowane zmiany cen**: np. Gemini 3.8/3.6 Flash drożeje 2027-01-01. Cena zależy od daty zapytania.

Ceny często się zmieniają, więc możesz je nadpisać lub dodać własne:

```ts
const tracker = new LLMTracker({
  pricing: {
    'gpt-5.4-mini': { input: 0.75, cachedInput: 0.075, output: 4.5 },           // nadpisanie
    'llama-3.3-70b': { provider: 'groq', input: 0.59, output: 0.79 },             // nowy model
  },
});

tracker.pricing.set('my-model', { input: 1, output: 2 });
```

Kalkulator bez trackera:

```ts
import { calculateCost } from '@wsobanska/llm-tracker';

calculateCost('claude-opus-5-5', { inputTokens: 10_000, cachedInputTokens: 8_000, outputTokens: 1_000 });
// { input: 0.008, cachedInput: 0.0016, cacheWrite: 0, output: 0.02, total: 0.0296, currency: 'USD' }
```

Nie są uwzględniane: rabaty Batch API, tryby priorytetowe i „fast”, mnożniki regionalne (np. `inference_geo`),
osobne ceny audio w Gemini, opłaty za narzędzia (wyszukiwanie w sieci itp.) i przechowywanie cache.

## Jak liczone są tokeny

Każdy dostawca raportuje zużycie inaczej; tracker sprowadza je do jednego formatu:

| Pole rekordu | OpenAI | Anthropic | Gemini |
|---|---|---|---|
| `inputTokens` (wszystkie wejściowe) | `prompt_tokens` / `input_tokens` | `input_tokens` + odczyty cache + zapisy cache | `promptTokenCount` + `toolUsePromptTokenCount` |
| `cachedInputTokens` | `cached_tokens` | `cache_read_input_tokens` | `cachedContentTokenCount` |
| `cacheWriteTokens` | – | `cache_creation_input_tokens` | – |
| `outputTokens` (wszystkie wyjściowe) | `completion_tokens` / `output_tokens` | `output_tokens` | `candidatesTokenCount` + `thoughtsTokenCount` |
| `reasoningTokens` | `reasoning_tokens` | – (wliczone w `output_tokens`) | `thoughtsTokenCount` |

Zapytanie, które zakończyło się błędem, nie jest zapisywane. Strumień przerwany przed otrzymaniem
informacji o zużyciu też nie (dostawca nie podał, ile tokenów zużył). Strumień jest liczony,
gdy czytasz go przez `for await` (tak robią też helpery SDK); `tee()` i `toReadableStream()`
w strumieniach OpenAI i Anthropic omijają licznik.

## CLI

```bash
npx llm-tracker report llm-usage.jsonl --group-by model
npx llm-tracker report llm-usage.jsonl --group-by day --since 2026-12-01 --tag feature=czat
npx llm-tracker export llm-usage.jsonl --format csv --out raport.csv
npx llm-tracker export llm-usage.jsonl --excel --out raport.csv     # dla polskiego Excela
npx llm-tracker cost claude-opus-5-5 --input 10000 --cached 8000 --output 1000
npx llm-tracker models --provider google
```

Każda komenda ma opcję `--json`; `npx llm-tracker --help` pokazuje wszystkie opcje.

## API

| | |
|---|---|
| `new LLMTracker(options?)` | `storage`, `logFile`, `pricing`, `tags`, `log`, `warnOnUnknownModel` |
| `tracker.wrapOpenAI(client, { tags?, injectStreamUsage? })` | instrumentuje klienta OpenAI i go zwraca |
| `tracker.wrapAnthropic(client, { tags? })` | instrumentuje klienta Anthropic i go zwraca |
| `tracker.wrapGemini(client, { tags? })` | instrumentuje klienta Google Gen AI i go zwraca |
| `tracker.unwrap(client)` | usuwa instrumentację |
| `tracker.track(input)` | zapis ręczny; zwraca rekord z kosztem |
| `tracker.withTags(tags, fn)` | tagi dla zapytań rozpoczętych w `fn` |
| `tracker.getRecords(filter?)` | rekordy (filtr: `since`, `until`, `provider`, `model`, `tags`) |
| `tracker.summary(options?)` / `tracker.report(options?)` | sumy i grupy / raport tekstowy |
| `tracker.exportJSON(options?)` / `tracker.exportCSV(options?)` | eksport (opcjonalnie do pliku `path`; CSV: `delimiter`, `decimalSeparator`, `bom` lub `...EXCEL_CSV`) |
| `tracker.totalCost`, `tracker.clear()` | łączny koszt / usunięcie historii |
| `calculateCost(model, usage, { pricing?, at? })` | koszt jednego zapytania |
| `new Pricing(overrides?, { includeDefaults? })` | cennik: `find`, `get`, `set`, `delete`, `list`, `calculate` |
| `summarize`, `formatReport`, `toCSV`, `toJSON`, `readJsonl` | funkcje do pracy na zapisanych rekordach |

Wszystkie typy (`UsageRecord`, `TokenUsage`, `ModelPrice`, `UsageSummary`…) są eksportowane.

Wrappery modyfikują przekazanego klienta (podmieniają metody wymienione wyżej) i zwracają tego samego klienta.
Ponowne owinięcie tym samym lub innym trackerem zastępuje poprzednie, więc zapytania nie są liczone podwójnie.

## Rozwój

```bash
npm install
npm test               # testy (Vitest), w tym integracyjne z prawdziwymi SDK i podstawionym fetch
npm run test:coverage  # testy z pokryciem kodu (raport HTML w coverage/index.html)
npm run typecheck
npm run build          # dist/
npm run bench          # pomiar wydajności (bench/benchmark.mjs)
npm run demo           # krótkie demo bez kluczy API
npm run pokaz          # pokaz krok po kroku (symulowane API)
npm run czat           # czat z wyborem dostawcy i modelu (symulowane API)
```

`examples/real-apis.mjs` wysyła prawdziwe (płatne) zapytania, jeśli ustawisz `OPENAI_API_KEY`,
`ANTHROPIC_API_KEY` lub `GEMINI_API_KEY`.

### Remote Development (VS Code Dev Containers)

Repozytorium ma konfigurację `.devcontainer/` (Node.js 24, rozszerzenia Vitest, Docker, Live Share,
GitHub Copilot). W VS Code z rozszerzeniem *Dev Containers*: **Dev Containers: Reopen in Container**.
Zależności instalują się same (`npm ci`) do osobnego wolumenu Dockera, więc nie mieszają się
z `node_modules` na komputerze. Cały zespół pracuje w identycznym środowisku.

### Docker

Bez instalowania Node.js na komputerze:

```bash
docker compose run --rm test    # testy z pokryciem
docker compose run --rm pokaz   # pokaz krok po kroku
docker compose run --rm czat    # czat z wyborem dostawcy
```

### Testy i pokrycie

74 testy (Vitest): jednostkowe, integracyjne z prawdziwymi SDK OpenAI, Anthropic i Google
(z podstawionym `fetch`) oraz testy CLI. Pokrycie: 96% linii, 87% gałęzi. Progi w `vitest.config.ts`
(90% linii, funkcji i instrukcji, 80% gałęzi) zatrzymują build, gdy pokrycie spadnie.

### CI/CD

- **Jenkins** (`Jenkinsfile`): instalacja, typecheck, testy z pokryciem (wyniki JUnit i raport pokrycia
  w Jenkinsie), build, próbne uruchomienie przykładów, `npm pack`, a z parametrem `PUBLISH` publikacja w npm.
  Lokalny Jenkins z gotowym zadaniem: `docker compose -f jenkins/docker-compose.yml up --build`,
  potem http://localhost:8080 (użytkownik `admin`, hasło z `jenkins/.env`, domyślnie `admin`).
- **GitHub Actions** (`.github/workflows/ci.yml`): te same kroki na Node.js 22 i 24 przy każdym pushu.

Publikacja w npm: [PUBLIKACJA.md](PUBLIKACJA.md). Refaktoryzacja z AI: [REFAKTORYZACJA.md](REFAKTORYZACJA.md).

### Plan (Product Backlog)

Pełny backlog ze sprintami: [BACKLOG.md](BACKLOG.md).

- [x] Etap 1 – MVP: wrapper klienta OpenAI, cennik i kalkulator kosztów, logowanie zapytań
- [x] Etap 2 – pełna wersja: Anthropic i Google Gemini, raporty i eksport danych
- [x] Etap 3 – Remote Development i Docker, testy z pokryciem, CI/CD z Jenkinsem, przygotowanie publikacji, refaktoryzacja z AI
- [ ] Dalej: limity budżetowe, automatyczna aktualizacja cennika

## Autorzy

Wiktoria Sobańska, Oliver Wójcik

## Licencja

[MIT](LICENSE)
