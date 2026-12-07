// Czat demonstracyjny: piszesz pytania, wybierasz dostawcę i model, a llm-tracker liczy koszt
// każdej wiadomości według cennika wybranego modelu. Odpowiedzi są symulowane (examples/symulator.mjs),
// więc nic nie płacisz, ale zapytania przechodzą przez prawdziwe biblioteki OpenAI, Anthropic i Google.
//
//   npm run czat
//   npm run czat -- --dostawca anthropic --model claude-opus-5-5
import { createInterface } from 'node:readline';
import { styleText } from 'node:util';
import { EXCEL_CSV, LLMTracker, calculateCost, effectivePrices, formatUSD } from '@wsobanska/llm-tracker';
import { DOSTAWCY, utworzSymulator, zapytania } from './symulator.mjs';

const SYSTEM = 'Jesteś pomocnym asystentem. Odpowiadaj krótko i po polsku.';
const KATALOG = 'pokaz-wyniki';

// ------------------------------------------------------------------ opcje z wiersza poleceń
const argumenty = process.argv.slice(2);
const opcja = (nazwa) => {
  const i = argumenty.indexOf(nazwa);
  return i >= 0 ? argumenty[i + 1] : undefined;
};
const szybko = argumenty.includes('--szybko');

const kolor = (styl, tekst) => styleText(styl, tekst);
const pogrubiony = (t) => kolor('bold', t);
const szary = (t) => kolor('gray', t);
const zielony = (t) => kolor('green', t);
const zolty = (t) => kolor('yellow', t);
const liczba = (n) => n.toLocaleString('pl-PL');

// ------------------------------------------------------------------ tracker i klienci
const symulator = utworzSymulator({ szybko });
const tracker = new LLMTracker({ logFile: `${KATALOG}/czat.jsonl` });
tracker.clear(); // każda sesja pokazu zaczyna od zera

const klienci = {
  openai: tracker.wrapOpenAI(symulator.openai),
  anthropic: tracker.wrapAnthropic(symulator.anthropic),
  google: tracker.wrapGemini(symulator.google),
};

let dostawca = 'openai';
let model = DOSTAWCY.openai.domyslny;
let historia = [];
let ostatnieTokeny;

function ustawDostawce(klucz) {
  dostawca = klucz;
  model = DOSTAWCY[klucz].domyslny;
}

{
  const d = opcja('--dostawca');
  if (d) {
    if (!DOSTAWCY[d]) {
      console.error(`Nieznany dostawca "${d}". Dostępni: ${Object.keys(DOSTAWCY).join(', ')}`);
      process.exit(2);
    }
    ustawDostawce(d);
  }
  const m = opcja('--model');
  if (m) model = m;
}

function cennik(m) {
  const cena = tracker.pricing.get(m);
  if (!cena) return 'brak ceny';
  const p = effectivePrices(cena, { inputTokens: 0, outputTokens: 0 });
  const usd = (v) => `$${Number.isInteger(v * 100) ? v.toFixed(2) : v}`;
  return `${usd(p.input)} wejście / ${usd(p.output)} wyjście za 1 mln tokenów`;
}

// ------------------------------------------------------------------ wysyłanie wiadomości
async function wyslij(pytanie) {
  historia.push({ rola: 'user', tekst: pytanie });
  process.stdout.write(`${zielony(`${DOSTAWCY[dostawca].nazwa} (${model}):`)} `);
  let odpowiedz = '';
  const pisz = (t) => {
    odpowiedz += t;
    process.stdout.write(t);
  };

  if (dostawca === 'openai') {
    const stream = await klienci.openai.chat.completions.create({
      model,
      stream: true,
      messages: [
        { role: 'system', content: SYSTEM },
        ...historia.map((w) => ({ role: w.rola, content: w.tekst })),
      ],
    });
    for await (const fragment of stream) pisz(fragment.choices[0]?.delta?.content ?? '');
  } else if (dostawca === 'anthropic') {
    const stream = klienci.anthropic.messages.stream({
      model,
      max_tokens: 1024,
      system: SYSTEM,
      messages: historia.map((w) => ({ role: w.rola, content: w.tekst })),
    });
    stream.on('text', pisz);
    await stream.finalMessage();
  } else {
    const stream = await klienci.google.models.generateContentStream({
      model,
      config: { systemInstruction: SYSTEM },
      contents: historia.map((w) => ({ role: w.rola === 'user' ? 'user' : 'model', parts: [{ text: w.tekst }] })),
    });
    for await (const fragment of stream) pisz(fragment.text ?? '');
  }
  historia.push({ rola: 'assistant', tekst: odpowiedz });

  const rekord = tracker.getRecords().at(-1);
  ostatnieTokeny = { inputTokens: rekord.inputTokens, outputTokens: rekord.outputTokens };
  console.log('\n');
  console.log(
    szary('   ↳ ') +
      `${liczba(rekord.inputTokens)} tokenów wejściowych, ${liczba(rekord.outputTokens)} wyjściowych · ` +
      pogrubiony(`koszt ${rekord.cost === null ? 'nieznany' : formatUSD(rekord.cost)}`) +
      szary(` · razem w sesji: ${formatUSD(tracker.totalCost)}`),
  );
  console.log(szary(`     cennik ${model}: ${cennik(model)}`));
  console.log();
}

// ------------------------------------------------------------------ komendy
function pomoc() {
  console.log(`
${pogrubiony('Komendy:')}
  /dostawca [numer]   zmień dostawcę (OpenAI, Anthropic, Google)
  /model [numer]      zmień model u bieżącego dostawcy
  /porownaj           ile ostatnie zapytanie kosztowałoby w każdym modelu
  /raport             podsumowanie kosztów sesji
  /eksport            zapisz historię do CSV (Excel) i JSON
  /nowy               nowa rozmowa (bez historii)
  /koniec             zakończ
Wszystko inne jest wysyłane jako wiadomość do modelu.
`);
}

function listaDostawcow() {
  console.log(pogrubiony('\nDostawcy:'));
  Object.entries(DOSTAWCY).forEach(([klucz, d], i) => {
    const znacznik = klucz === dostawca ? zielony(' ← teraz') : '';
    console.log(`  ${i + 1}. ${d.nazwa} ${szary(`(domyślny model: ${d.domyslny})`)}${znacznik}`);
  });
  console.log(szary('Wybierz: /dostawca <numer>\n'));
}

function listaModeli() {
  console.log(pogrubiony(`\nModele ${DOSTAWCY[dostawca].nazwa}:`));
  DOSTAWCY[dostawca].modele.forEach((m, i) => {
    const znacznik = m === model ? zielony(' ← teraz') : '';
    console.log(`  ${i + 1}. ${m.padEnd(22)} ${szary(cennik(m))}${znacznik}`);
  });
  console.log(szary('Wybierz: /model <numer>\n'));
}

function wybierz(arg, lista) {
  const numer = Number(arg);
  if (Number.isInteger(numer) && numer >= 1 && numer <= lista.length) return lista[numer - 1];
  return lista.find((x) => x === arg);
}

function porownaj() {
  const tokeny = ostatnieTokeny ?? { inputTokens: 1000, outputTokens: 500 };
  const zrodlo = ostatnieTokeny ? 'ostatniej wiadomości' : 'przykładowego zapytania';
  const wiersze = Object.values(DOSTAWCY)
    .flatMap((d) => d.modele.map((m) => ({ dostawca: d.nazwa, model: m, koszt: calculateCost(m, tokeny)?.total ?? NaN })))
    .sort((a, b) => a.koszt - b.koszt);
  console.log(
    pogrubiony(`\nTe same tokeny co w ${zrodlo} `) +
      szary(`(${liczba(tokeny.inputTokens)} wejściowych, ${liczba(tokeny.outputTokens)} wyjściowych):`),
  );
  console.log(szary(`  ${'model'.padEnd(22)} ${'dostawca'.padEnd(10)} ${'1 zapytanie'.padStart(12)} ${'1000 zapytań'.padStart(13)}`));
  for (const w of wiersze) {
    const linia = `  ${w.model.padEnd(22)} ${w.dostawca.padEnd(10)} ${formatUSD(w.koszt).padStart(12)} ${formatUSD(w.koszt * 1000).padStart(13)}`;
    console.log(w.model === model ? zielony(linia + ' ← teraz') : linia);
  }
  console.log(szary('  (rzeczywista liczba tokenów trochę się różni między dostawcami, bo każdy inaczej dzieli tekst)\n'));
}

function eksport() {
  tracker.exportCSV({ path: `${KATALOG}/czat.csv`, ...EXCEL_CSV });
  tracker.exportJSON({ path: `${KATALOG}/czat.json` });
  console.log(`\nZapisano ${zapytania(tracker.getRecords().length)}:`);
  console.log(`  ${KATALOG}/czat.csv   ${szary('(otwórz w Excelu)')}`);
  console.log(`  ${KATALOG}/czat.json`);
  console.log(`  ${KATALOG}/czat.jsonl ${szary(`(historia dla CLI: npx llm-tracker report ${KATALOG}/czat.jsonl --group-by model)`)}\n`);
}

function raport() {
  if (tracker.getRecords().length === 0) {
    console.log(szary('\nNie wysłano jeszcze żadnej wiadomości.\n'));
    return;
  }
  console.log('\n' + tracker.report({ groupBy: 'model' }) + '\n');
}

/** @returns `false`, gdy trzeba zakończyć. */
async function obsluz(linia) {
  if (!linia) return true;
  if (!linia.startsWith('/')) {
    await wyslij(linia);
    return true;
  }
  const [komenda, arg] = linia.split(/\s+/, 2);
  switch (komenda) {
    case '/pomoc':
      pomoc();
      break;
    case '/dostawca': {
      const klucz = arg && wybierz(arg.toLowerCase(), Object.keys(DOSTAWCY));
      if (!klucz) listaDostawcow();
      else {
        ustawDostawce(klucz);
        console.log(zielony(`\nDostawca: ${DOSTAWCY[klucz].nazwa}, model: ${model}`) + szary(` (${cennik(model)})\n`));
      }
      break;
    }
    case '/model': {
      const m = arg && wybierz(arg, DOSTAWCY[dostawca].modele);
      if (!m) listaModeli();
      else {
        model = m;
        console.log(zielony(`\nModel: ${model}`) + szary(` (${cennik(model)})\n`));
      }
      break;
    }
    case '/porownaj':
      porownaj();
      break;
    case '/raport':
      raport();
      break;
    case '/eksport':
      eksport();
      break;
    case '/nowy':
      historia = [];
      console.log(szary('\nNowa rozmowa: historia wyczyszczona, kolejne pytanie zacznie od małej liczby tokenów.\n'));
      break;
    case '/koniec':
      return false;
    default:
      console.log(zolty(`\nNieznana komenda ${komenda}.`));
      pomoc();
  }
  return true;
}

// ------------------------------------------------------------------ pętla czatu
console.log(`
${pogrubiony('llm-tracker · czat demonstracyjny')}
${szary('Odpowiedzi są symulowane, więc nie płacisz za tokeny. Koszt liczony jest według cennika wybranego modelu.')}
Dostawca: ${zielony(DOSTAWCY[dostawca].nazwa)}, model: ${zielony(model)} ${szary(`(${cennik(model)})`)}`);
pomoc();

const interaktywny = process.stdin.isTTY;
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: interaktywny });
const zacheta = () => `${pogrubiony(`[${DOSTAWCY[dostawca].nazwa} · ${model}]`)} Ty: `;
let zamkniety = false;
rl.on('close', () => (zamkniety = true)); // np. koniec danych z potoku
const zachec = () => {
  if (zamkniety) {
    // Wejście z potoku już się skończyło, ale są jeszcze wiersze do obsłużenia.
    process.stdout.write(zacheta());
    return;
  }
  rl.setPrompt(zacheta());
  rl.prompt();
};
zachec();

for await (const wiersz of rl) {
  if (!interaktywny) console.log(wiersz); // przy wejściu z pliku/potoku pokaż, co „wpisano”
  let dalej = true;
  try {
    dalej = await obsluz(wiersz.trim());
  } catch (blad) {
    console.log(zolty(`\nBłąd: ${blad.message}\n`));
  }
  if (!dalej) break;
  zachec();
}
rl.close();

raport();
console.log(szary('Do zobaczenia!'));
