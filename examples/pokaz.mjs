// Pokaz krok po kroku na zajęcia. Między krokami czeka na Enter.
// Odpowiedzi API są symulowane (examples/symulator.mjs), więc nic nie płacisz.
//
//   npm run pokaz
//   npm run pokaz -- --bez-pauz      (bez czekania na Enter)
import { createInterface } from 'node:readline/promises';
import { styleText } from 'node:util';
import { EXCEL_CSV, LLMTracker, calculateCost, formatUSD } from '@odawgace/llm-tracker';
import { DOSTAWCY, utworzSymulator, zapytania } from './symulator.mjs';

const KATALOG = 'pokaz-wyniki';
const bezPauz = process.argv.includes('--bez-pauz') || !process.stdin.isTTY;
const szybko = process.argv.includes('--szybko');

const pogrubiony = (t) => styleText('bold', t);
const szary = (t) => styleText('gray', t);
const zielony = (t) => styleText('green', t);
const niebieski = (t) => styleText(['bold', 'cyan'], t);
const liczba = (n) => n.toLocaleString('pl-PL');

const KROKI = 8;
let krok = 0;

async function pauza() {
  if (bezPauz) return;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  await rl.question(szary('\n   [Enter] dalej '));
  rl.close();
}

async function naglowek(tytul) {
  if (krok > 0) await pauza();
  krok += 1;
  console.log('\n' + niebieski(`Krok ${krok}/${KROKI}: ${tytul}`) + '\n');
}

function kod(tekst) {
  for (const linia of tekst.trim().split('\n')) console.log('   ' + styleText('yellow', linia));
  console.log();
}

// ------------------------------------------------------------------ przygotowanie
const symulator = utworzSymulator({ szybko });
let wTrakcieStrumienia = false; // tekst odpowiedzi jest jeszcze w bieżącej linii
const tracker = new LLMTracker({
  logFile: `${KATALOG}/pokaz.jsonl`,
  log: (rekord) => {
    if (wTrakcieStrumienia) {
      process.stdout.write('\n\n');
      wTrakcieStrumienia = false;
    }
    console.log(
      zielony('   ✔ ') +
        `${rekord.provider} ${pogrubiony(rekord.model)} · ${liczba(rekord.inputTokens)} wej. / ${liczba(rekord.outputTokens)} wyj.` +
        (rekord.cacheWriteTokens ? ` (${liczba(rekord.cacheWriteTokens)} zapisane do cache)` : '') +
        (rekord.cachedInputTokens ? ` (${liczba(rekord.cachedInputTokens)} z cache)` : '') +
        (rekord.reasoningTokens ? ` (${liczba(rekord.reasoningTokens)} na „myślenie”)` : '') +
        ' · ' +
        pogrubiony(formatUSD(rekord.cost ?? 0)),
    );
  },
});
tracker.clear();

console.log(`
${pogrubiony('llm-tracker')} · automatyczne zliczanie tokenów i kosztów zapytań do API modeli językowych
${szary('Pokaz na symulowanym API: prawdziwe biblioteki OpenAI, Anthropic i Google, ale bez płacenia za tokeny.')}`);

// ------------------------------------------------------------------ 1. problem
await naglowek('Problem: API zwraca tokeny, a nie koszt');
symulator.nastepne({
  usage: { prompt_tokens: 1200, completion_tokens: 350, total_tokens: 1550, prompt_tokens_details: { cached_tokens: 0 } },
});
const surowa = await symulator.openai.chat.completions.create({
  model: 'gpt-5.4-mini',
  messages: [{ role: 'user', content: 'Streść ten dokument…' }],
});
console.log('   Odpowiedź OpenAI zawiera tylko liczby tokenów:\n');
kod(`usage: ${JSON.stringify(surowa.usage, null, 2)}`);
console.log('   Ile to dolarów? Trzeba znać cennik modelu, a każdy dostawca podaje zużycie w innym formacie.');

// ------------------------------------------------------------------ 2. jedna linijka
await naglowek('Rozwiązanie: jedna linijka w kodzie aplikacji');
kod(`
const tracker = new LLMTracker({ logFile: 'llm-usage.jsonl' });
const openai = tracker.wrapOpenAI(new OpenAI());   // ← jedyna zmiana

await openai.chat.completions.create({ model: 'gpt-5.4-mini', messages });
`);
const openai = tracker.wrapOpenAI(symulator.openai);
const anthropic = tracker.wrapAnthropic(symulator.anthropic);
const google = tracker.wrapGemini(symulator.google);

await tracker.withTags({ funkcja: 'czat' }, async () => {
  symulator.nastepne({ usage: { prompt_tokens: 1200, completion_tokens: 350, total_tokens: 1550 } });
  await openai.chat.completions.create({ model: 'gpt-5.4-mini', messages: [{ role: 'user', content: 'Streść ten dokument…' }] });
  symulator.nastepne({ usage: { prompt_tokens: 900, completion_tokens: 120, total_tokens: 1020 } });
  await openai.chat.completions.create({ model: 'gpt-5.4-mini', messages: [{ role: 'user', content: 'A krócej?' }] });
});
console.log(
  szary('\n   Sprawdzenie ręczne (cennik gpt-5.4-mini: $0.75 / $4.50 za 1 mln tokenów):\n') +
    szary('   (1200 × $0.75 + 350 × $4.50) / 1 000 000 = $0.002475'),
);

// ------------------------------------------------------------------ 3. strumieniowanie
await naglowek('Odpowiedzi strumieniowane (tekst pojawia się na bieżąco)');
await tracker.withTags({ funkcja: 'czat' }, async () => {
  const stream = await openai.chat.completions.create({
    model: 'gpt-5.4-mini',
    stream: true,
    messages: [{ role: 'user', content: 'Czym jest token?' }],
  });
  process.stdout.write('   ');
  wTrakcieStrumienia = true;
  for await (const fragment of stream) process.stdout.write(fragment.choices[0]?.delta?.content ?? '');
  if (wTrakcieStrumienia) console.log(); // gdyby koszt nie został zapisany
  console.log();
});
console.log(szary('   OpenAI podaje zużycie w strumieniu tylko na żądanie: llm-tracker sam je włącza.'));

// ------------------------------------------------------------------ 4. Anthropic i cache
await naglowek('Anthropic (Claude) i cache promptu');
console.log('   Dwa zapytania z tym samym długim dokumentem (6000 tokenów). Za drugim razem dokument jest w cache:\n');
await tracker.withTags({ funkcja: 'streszczenia' }, async () => {
  symulator.nastepne({ usage: { input_tokens: 300, cache_creation_input_tokens: 6000, cache_read_input_tokens: 0, output_tokens: 700 } });
  await anthropic.messages.create({ model: 'claude-opus-5-5', max_tokens: 1024, messages: [{ role: 'user', content: 'Streść dokument' }] });
  symulator.nastepne({ usage: { input_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 6000, output_tokens: 650 } });
  await anthropic.messages.create({ model: 'claude-opus-5-5', max_tokens: 1024, messages: [{ role: 'user', content: 'Wypisz wnioski' }] });
});
const [pierwsze, drugie] = tracker.getRecords({ provider: 'anthropic' });
console.log(
  szary(`\n   Drugie zapytanie jest ${(pierwsze.cost / drugie.cost).toFixed(1).replace('.', ',')} razy tańsze, `) +
    szary('bo tokeny z cache kosztują $0.20 zamiast $4 za 1 mln (zapis do cache: $5).'),
);

// ------------------------------------------------------------------ 5. Gemini
await naglowek('Google Gemini i tokeny „myślenia”');
await tracker.withTags({ funkcja: 'analiza' }, async () => {
  symulator.nastepne({ usage: { promptTokenCount: 2500, candidatesTokenCount: 400, thoughtsTokenCount: 900, totalTokenCount: 3800 } });
  await google.models.generateContent({ model: 'gemini-3.8-flash', contents: 'Przeanalizuj dane sprzedaży' });
});
console.log(szary('\n   Google podaje tokeny „myślenia” osobno, ale płaci się za nie jak za wyjściowe: llm-tracker je dolicza.'));

// ------------------------------------------------------------------ 6. raporty
await naglowek('Raporty');
console.log(tracker.report({ groupBy: 'model' }).replace(/^/gm, '   '));
await pauza();
console.log('\n' + szary('   Według funkcji aplikacji (tagi ustawione przez tracker.withTags):') + '\n');
const wgFunkcji = tracker.report({ groupBy: 'tag:funkcja' }).split('\n');
console.log(wgFunkcji.slice(wgFunkcji.indexOf('') + 1).join('\n').replace(/^/gm, '   '));

// ------------------------------------------------------------------ 7. eksport
await naglowek('Eksport danych');
tracker.exportCSV({ path: `${KATALOG}/pokaz.csv`, ...EXCEL_CSV });
tracker.exportJSON({ path: `${KATALOG}/pokaz.json` });
console.log(`   ${pogrubiony(`${KATALOG}/pokaz.csv`)}    ${szary('arkusz dla Excela (średniki, przecinek dziesiętny)')}`);
console.log(`   ${pogrubiony(`${KATALOG}/pokaz.json`)}   ${szary('dane dla innych programów')}`);
console.log(`   ${pogrubiony(`${KATALOG}/pokaz.jsonl`)}  ${szary('pełna historia, z której korzysta CLI:')}\n`);
kod(`npx llm-tracker report ${KATALOG}/pokaz.jsonl --group-by day`);

// ------------------------------------------------------------------ 8. porównanie cenników
await naglowek('Ten sam ruch u różnych dostawców');
const ruch = { inputTokens: 10_000, outputTokens: 1_000 };
console.log(`   Zapytanie: ${liczba(ruch.inputTokens)} tokenów wejściowych, ${liczba(ruch.outputTokens)} wyjściowych. Koszt 1000 takich zapytań:\n`);
const wiersze = Object.values(DOSTAWCY)
  .flatMap((d) => d.modele.map((m) => ({ dostawca: d.nazwa, model: m, koszt: calculateCost(m, ruch).total * 1000 })))
  .sort((a, b) => a.koszt - b.koszt);
const max = Math.max(...wiersze.map((w) => w.koszt));
for (const w of wiersze) {
  const pasek = '█'.repeat(Math.max(1, Math.round((w.koszt / max) * 30)));
  console.log(`   ${w.model.padEnd(22)} ${szary(w.dostawca.padEnd(10))} ${formatUSD(w.koszt).padStart(8)}  ${styleText('cyan', pasek)}`);
}

// ------------------------------------------------------------------ koniec
await pauza();
console.log(`
${pogrubiony('Podsumowanie')}: ${zapytania(tracker.getRecords().length)}, łączny koszt ${pogrubiony(formatUSD(tracker.totalCost))}.

Spróbuj sam: ${pogrubiony('npm run czat')} ${szary('(piszesz pytania, zmieniasz dostawcę i model, koszt liczy się na bieżąco)')}
Dalej (Etap 3): limity budżetowe, publikacja w npm, Remote Development.
`);
