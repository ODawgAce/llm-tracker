// Demo bez kluczy API: prawdziwe klienty OpenAI i Anthropic, ale z podstawionym `fetch`,
// który zwraca przykładowe odpowiedzi. Pokazuje automatyczne zliczanie, raport i eksport.
//
//   npm run build && node examples/demo.mjs
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { LLMTracker } from '@wsobanska/llm-tracker';

const reply = (data) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });

const fakeOpenAI = async () =>
  reply({
    id: 'chatcmpl-demo',
    object: 'chat.completion',
    created: 0,
    model: 'gpt-5.4-mini-2026-03-17',
    choices: [{ index: 0, message: { role: 'assistant', content: 'Cześć!' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1200, completion_tokens: 350, prompt_tokens_details: { cached_tokens: 800 } },
  });

const fakeAnthropic = async () =>
  reply({
    id: 'msg_demo',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text: 'Cześć!' }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 400, output_tokens: 900, cache_read_input_tokens: 5000 },
  });

const tracker = new LLMTracker({ log: true, tags: { app: 'demo' } });
const openai = tracker.wrapOpenAI(new OpenAI({ apiKey: 'demo', fetch: fakeOpenAI }));
const anthropic = tracker.wrapAnthropic(new Anthropic({ apiKey: 'demo', fetch: fakeAnthropic }));

await tracker.withTags({ feature: 'czat' }, async () => {
  await openai.chat.completions.create({ model: 'gpt-5.4-mini', messages: [{ role: 'user', content: 'Cześć' }] });
  await openai.chat.completions.create({ model: 'gpt-5.4-mini', messages: [{ role: 'user', content: 'Co słychać?' }] });
});
await tracker.withTags({ feature: 'streszczenia' }, () =>
  anthropic.messages.create({ model: 'claude-opus-5-5', max_tokens: 1024, messages: [{ role: 'user', content: 'Streść…' }] }),
);
// Dostawca bez wbudowanej integracji: zapis ręczny.
tracker.track({ model: 'gemini-3-flash-preview', inputTokens: 3000, outputTokens: 600, tags: { feature: 'czat' } });

console.log('\n' + tracker.report({ groupBy: 'model' }));
console.log('\n' + tracker.report({ groupBy: 'tag:feature' }));
console.log('\nCSV:\n' + tracker.exportCSV());
