// Prawdziwe zapytania (płatne!). Wymaga kluczy w zmiennych środowiskowych:
// OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY – dostawcy bez klucza są pomijani.
//
//   npm run build && node examples/real-apis.mjs
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import { LLMTracker } from '@wsobanska/llm-tracker';

const tracker = new LLMTracker({ logFile: 'llm-usage.jsonl', log: true });
const prompt = 'Napisz jedno zdanie o tym, czym jest token w modelu językowym.';

if (process.env.OPENAI_API_KEY) {
  const openai = tracker.wrapOpenAI(new OpenAI());
  await openai.chat.completions.create({ model: 'gpt-5.4-mini', messages: [{ role: 'user', content: prompt }] });

  const stream = await openai.chat.completions.create({
    model: 'gpt-5.4-mini',
    messages: [{ role: 'user', content: prompt }],
    stream: true,
  });
  for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta?.content ?? '');
  process.stdout.write('\n');
}

if (process.env.ANTHROPIC_API_KEY) {
  const anthropic = tracker.wrapAnthropic(new Anthropic());
  const message = await anthropic.messages
    .stream({ model: 'claude-haiku-5-5', max_tokens: 1024, messages: [{ role: 'user', content: prompt }] })
    .finalMessage();
  console.log(message.content.find((block) => block.type === 'text')?.text);
}

if (process.env.GEMINI_API_KEY) {
  const ai = tracker.wrapGemini(new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));
  const response = await ai.models.generateContent({ model: 'gemini-3-flash-preview', contents: prompt });
  console.log(response.text);
}

console.log('\n' + tracker.report({ groupBy: 'model' }));
console.log('\nPełna historia: npx llm-tracker report llm-usage.jsonl --group-by day');
