// Symulator API OpenAI, Anthropic i Google Gemini na potrzeby pokazu.
//
// Klienci są prawdziwymi obiektami z oficjalnych bibliotek (`openai`, `@anthropic-ai/sdk`,
// `@google/genai`), tylko zamiast łączyć się z serwerem dostają podstawiony `fetch`, który
// odpowiada w formacie danego dostawcy. Dzięki temu llm-tracker działa dokładnie tak jak
// z prawdziwym API, a nikt nie płaci za tokeny.
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';

export const DOSTAWCY = {
  openai: {
    nazwa: 'OpenAI',
    modele: ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-5.5', 'gpt-5.4-mini', 'gpt-5.4-nano', 'gpt-6-luna'],
    domyslny: 'gpt-5.4-mini',
  },
  anthropic: {
    nazwa: 'Anthropic',
    modele: ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
    domyslny: 'claude-sonnet-5-5',
  },
  google: {
    nazwa: 'Google',
    modele: ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    domyslny: 'gemini-3.8-flash',
  },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Przybliżona liczba tokenów: ok. 4 znaki na token. */
export function szacujTokeny(tekst) {
  return Math.max(1, Math.ceil(String(tekst).length / 4));
}

/** „1 zapytanie”, „3 zapytania”, „5 zapytań”. */
export function zapytania(n) {
  const d = n % 10;
  const s = n % 100;
  const slowo = n === 1 ? 'zapytanie' : d >= 2 && d <= 4 && (s < 12 || s > 14) ? 'zapytania' : 'zapytań';
  return `${n} ${slowo}`;
}

/** Dzieli tekst na kawałki (słowa ze spacjami), jak w strumieniu z API. */
function kawalki(tekst) {
  return tekst.match(/\S+\s*/g) ?? [tekst];
}

function json(dane) {
  return new Response(JSON.stringify(dane), { headers: { 'content-type': 'application/json' } });
}

/** Odpowiedź Server-Sent Events wysyłana kawałek po kawałku, z opóźnieniem. Tekst (`string`) idzie bez zmian. */
function sse(zdarzenia, opoznienie) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      for (const { event, data } of zdarzenia) {
        const linia = typeof data === 'string' ? data : JSON.stringify(data);
        controller.enqueue(encoder.encode((event ? `event: ${event}\n` : '') + `data: ${linia}\n\n`));
        await sleep(opoznienie);
      }
      controller.close();
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

function tekstWiadomosci(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => c.text ?? '').join(' ');
  return '';
}

/**
 * Tworzy symulator. `odpowiedz(pytanie)` zwraca tekst odpowiedzi.
 * `nastepne({ tekst, usage })` ustala odpowiedź i zużycie tokenów dla najbliższego zapytania
 * (format `usage` jak w danym API); bez tego tokeny są szacowane z długości tekstu.
 */
export function utworzSymulator({ odpowiedz = domyslnaOdpowiedz, szybko = false } = {}) {
  const opoznienieStartu = szybko ? 0 : 400;
  const opoznienieKawalka = szybko ? 0 : 35;
  let zaplanowane;

  const nastepne = (dane) => {
    zaplanowane = dane;
  };
  const wez = () => {
    const dane = zaplanowane;
    zaplanowane = undefined;
    return dane ?? {};
  };

  // ------------------------------------------------------------------ OpenAI (Chat Completions)
  const fetchOpenAI = async (_url, init) => {
    await sleep(opoznienieStartu);
    const body = JSON.parse(init.body);
    const plan = wez();
    const pytanie = tekstWiadomosci(body.messages.at(-1)?.content);
    const tekst = plan.tekst ?? odpowiedz(pytanie);
    const wejscie = body.messages.reduce((suma, m) => suma + szacujTokeny(tekstWiadomosci(m.content)) + 4, 8);
    const usage = plan.usage ?? {
      prompt_tokens: wejscie,
      completion_tokens: szacujTokeny(tekst),
      total_tokens: wejscie + szacujTokeny(tekst),
    };
    const id = `chatcmpl-sym-${Date.now()}`;
    const model = body.model;
    if (!body.stream) {
      return json({
        id,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [{ index: 0, message: { role: 'assistant', content: tekst, refusal: null }, finish_reason: 'stop', logprobs: null }],
        usage,
      });
    }
    const baza = { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model };
    const zdarzenia = kawalki(tekst).map((k, i) => ({
      data: { ...baza, choices: [{ index: 0, delta: i === 0 ? { role: 'assistant', content: k } : { content: k }, finish_reason: null }] },
    }));
    zdarzenia.push({ data: { ...baza, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] } });
    if (body.stream_options?.include_usage) zdarzenia.push({ data: { ...baza, choices: [], usage } });
    zdarzenia.push({ data: '[DONE]' }); // OpenAI kończy strumień linią `data: [DONE]`
    return sse(zdarzenia, opoznienieKawalka);
  };

  // ------------------------------------------------------------------ Anthropic (Messages)
  const fetchAnthropic = async (_url, init) => {
    await sleep(opoznienieStartu);
    const body = JSON.parse(init.body);
    const plan = wez();
    const pytanie = tekstWiadomosci(body.messages.at(-1)?.content);
    const tekst = plan.tekst ?? odpowiedz(pytanie);
    const wejscie =
      szacujTokeny(tekstWiadomosci(body.system ?? '')) +
      body.messages.reduce((suma, m) => suma + szacujTokeny(tekstWiadomosci(m.content)) + 4, 8);
    const usage = plan.usage ?? { input_tokens: wejscie, output_tokens: szacujTokeny(tekst) };
    const wiadomosc = {
      id: `msg_sym_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'text', text: tekst }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage,
    };
    if (!body.stream) return json(wiadomosc);
    return sse(
      [
        {
          event: 'message_start',
          data: { type: 'message_start', message: { ...wiadomosc, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } },
        },
        { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
        ...kawalki(tekst).map((k) => ({
          event: 'content_block_delta',
          data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: k } },
        })),
        { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
        {
          event: 'message_delta',
          data: { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: usage.output_tokens } },
        },
        { event: 'message_stop', data: { type: 'message_stop' } },
      ],
      opoznienieKawalka,
    );
  };

  // ------------------------------------------------------------------ Google Gemini
  const fetchGoogle = async (url, init) => {
    await sleep(opoznienieStartu);
    const adres = String(url);
    const body = JSON.parse(init.body);
    const plan = wez();
    const model = decodeURIComponent(adres.match(/models\/([^:]+):/)?.[1] ?? 'gemini');
    const tresci = (body.contents ?? []).map((c) => (c.parts ?? []).map((p) => p.text ?? '').join(' '));
    const tekst = plan.tekst ?? odpowiedz(tresci.at(-1) ?? '');
    const wejscie = tresci.reduce((suma, t) => suma + szacujTokeny(t) + 4, 8);
    const usage = plan.usage ?? {
      promptTokenCount: wejscie,
      candidatesTokenCount: szacujTokeny(tekst),
      totalTokenCount: wejscie + szacujTokeny(tekst),
    };
    const fragment = (t, u) => ({
      candidates: [{ content: { role: 'model', parts: [{ text: t }] }, index: 0 }],
      ...(u ? { usageMetadata: u } : {}),
      modelVersion: model,
      responseId: `sym-${Date.now()}`,
    });
    if (!adres.includes(':streamGenerateContent')) {
      const odp = fragment(tekst, usage);
      odp.candidates[0].finishReason = 'STOP';
      return json(odp);
    }
    const czesci = kawalki(tekst);
    return sse(
      czesci.map((k, i) => ({ data: fragment(k, i === czesci.length - 1 ? usage : { promptTokenCount: usage.promptTokenCount }) })),
      opoznienieKawalka,
    );
  };

  return {
    nastepne,
    openai: new OpenAI({ apiKey: 'symulacja', fetch: fetchOpenAI, maxRetries: 0 }),
    anthropic: new Anthropic({ apiKey: 'symulacja', fetch: fetchAnthropic, maxRetries: 0 }),
    google: new GoogleGenAI({ apiKey: 'symulacja', httpOptions: { fetch: fetchGoogle } }),
  };
}

const ODPOWIEDZI = [
  'Token to fragment tekstu, na który model dzieli wejście i wyjście. W języku angielskim jeden token to średnio około czterech znaków, w polskim zwykle trochę mniej. Dostawcy liczą opłaty właśnie za tokeny, osobno za wejściowe i wyjściowe.',
  'Koszt zapytania zależy od liczby tokenów wejściowych i wyjściowych oraz od cennika modelu. Tokeny wyjściowe są zwykle kilka razy droższe od wejściowych, dlatego długie odpowiedzi kosztują najwięcej.',
  'Cache promptu pozwala ponownie wykorzystać początek rozmowy, który się nie zmienia, na przykład długą instrukcję systemową. Tokeny odczytane z cache są dużo tańsze niż zwykłe tokeny wejściowe.',
  'Większe modele lepiej radzą sobie z trudnymi zadaniami, ale są droższe. Do prostych zadań, takich jak klasyfikacja albo krótkie streszczenia, często wystarczy mały i tani model.',
  'Każda kolejna wiadomość w rozmowie wysyła do modelu całą dotychczasową historię. Dlatego liczba tokenów wejściowych rośnie z każdą wiadomością, nawet jeśli pytania są krótkie.',
];

/** Wybiera jedną z przygotowanych odpowiedzi na podstawie treści pytania. */
export function domyslnaOdpowiedz(pytanie) {
  const p = pytanie.toLowerCase();
  if (p.includes('cache')) return ODPOWIEDZI[2];
  if (p.includes('koszt') || p.includes('cen') || p.includes('ile')) return ODPOWIEDZI[1];
  if (p.includes('model')) return ODPOWIEDZI[3];
  if (p.includes('token')) return ODPOWIEDZI[0];
  let hash = 0;
  for (const znak of p) hash = (hash * 31 + znak.charCodeAt(0)) >>> 0;
  return ODPOWIEDZI[hash % ODPOWIEDZI.length];
}
