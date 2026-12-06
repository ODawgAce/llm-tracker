/**
 * Integration tests against the real SDKs. Network access is replaced by a fake `fetch` that returns
 * recorded-shape responses, so the tests check that the instrumentation works with the SDKs' own
 * classes (APIPromise, Stream, MessageStream, async generators…).
 */
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import { LLMTracker } from '../src/index.js';

type Handler = (url: string, body: any) => Response;

function fakeFetch(handler: Handler) {
  const requests: Array<{ url: string; body: any }> = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    requests.push({ url, body });
    return handler(url, body);
  };
  return { fetch, requests };
}

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
}

function sse(events: Array<{ event?: string; data: unknown }>, done = false): Response {
  const text =
    events.map((e) => (e.event ? `event: ${e.event}\n` : '') + `data: ${JSON.stringify(e.data)}\n\n`).join('') +
    (done ? 'data: [DONE]\n\n' : '');
  return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function quietTracker(): LLMTracker {
  return new LLMTracker({ warnOnUnknownModel: false });
}

// ------------------------------------------------------------------------------------------ OpenAI

const chatCompletion = {
  id: 'chatcmpl-1',
  object: 'chat.completion',
  created: 1765000000,
  model: 'gpt-5.4-mini-2026-03-17',
  choices: [{ index: 0, message: { role: 'assistant', content: 'Hi!', refusal: null }, finish_reason: 'stop', logprobs: null }],
  usage: {
    prompt_tokens: 100,
    completion_tokens: 20,
    total_tokens: 120,
    prompt_tokens_details: { cached_tokens: 40 },
    completion_tokens_details: { reasoning_tokens: 5 },
  },
};

function chatChunks(includeUsage: boolean) {
  const base = { id: 'chatcmpl-2', object: 'chat.completion.chunk', created: 1765000000, model: 'gpt-4o-2024-08-06' };
  const events = [
    { data: { ...base, choices: [{ index: 0, delta: { role: 'assistant', content: 'Hel' }, finish_reason: null }] } },
    { data: { ...base, choices: [{ index: 0, delta: { content: 'lo' }, finish_reason: null }] } },
    { data: { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] } },
  ];
  if (includeUsage) {
    events.push({ data: { ...base, choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } } as any });
  }
  return events;
}

function openaiClient(handler: Handler) {
  const fake = fakeFetch(handler);
  return { client: new OpenAI({ apiKey: 'test', fetch: fake.fetch, maxRetries: 0 }), requests: fake.requests };
}

describe('OpenAI SDK', () => {
  it('tracks chat.completions.create', async () => {
    const tracker = quietTracker();
    const { client } = openaiClient(() => json(chatCompletion));
    const openai = tracker.wrapOpenAI(client, { tags: { feature: 'chat' } });

    const completion = await openai.chat.completions.create({ model: 'gpt-5.4-mini', messages: [{ role: 'user', content: 'Hi' }] });
    expect(completion.choices[0]!.message.content).toBe('Hi!');

    const [record] = tracker.getRecords();
    expect(record).toMatchObject({
      provider: 'openai',
      model: 'gpt-5.4-mini-2026-03-17',
      operation: 'chat.completions.create',
      inputTokens: 100,
      cachedInputTokens: 40,
      outputTokens: 20,
      reasoningTokens: 5,
      stream: false,
      requestId: 'chatcmpl-1',
      tags: { feature: 'chat' },
    });
    expect(record!.cost).toBeCloseTo(0.000138, 12);
    expect(record!.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('keeps APIPromise helpers such as withResponse()', async () => {
    const tracker = quietTracker();
    const { client } = openaiClient(() => json(chatCompletion));
    const { data, response } = await tracker
      .wrapOpenAI(client)
      .chat.completions.create({ model: 'gpt-5.4-mini', messages: [] })
      .withResponse();
    expect(data.id).toBe('chatcmpl-1');
    expect(response.status).toBe(200);
    expect(tracker.getRecords()).toHaveLength(1);
  });

  it('tracks a streamed chat completion and hides the usage chunk it asked for', async () => {
    const tracker = quietTracker();
    const { client, requests } = openaiClient(() => sse(chatChunks(true), true));
    const openai = tracker.wrapOpenAI(client);

    const stream = await openai.chat.completions.create({ model: 'gpt-4o', messages: [], stream: true });
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);

    expect(requests[0]!.body.stream_options).toEqual({ include_usage: true });
    expect(chunks).toHaveLength(3);
    expect(chunks.every((c) => c.choices.length === 1)).toBe(true);
    const [record] = tracker.getRecords();
    expect(record).toMatchObject({ model: 'gpt-4o-2024-08-06', inputTokens: 1000, outputTokens: 100, stream: true });
    expect(record!.cost).toBeCloseTo(0.0035, 12);
  });

  it('passes the usage chunk through when the caller asked for it', async () => {
    const tracker = quietTracker();
    const { client, requests } = openaiClient(() => sse(chatChunks(true), true));
    const stream = await tracker.wrapOpenAI(client).chat.completions.create({
      model: 'gpt-4o',
      messages: [],
      stream: true,
      stream_options: { include_usage: true },
    });
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    expect(requests[0]!.body.stream_options).toEqual({ include_usage: true });
    expect(chunks).toHaveLength(4);
    expect(tracker.getRecords()).toHaveLength(1);
  });

  it('leaves streamed requests untouched with injectStreamUsage: false', async () => {
    const tracker = quietTracker();
    const { client, requests } = openaiClient(() => sse(chatChunks(false), true));
    const stream = await tracker
      .wrapOpenAI(client, { injectStreamUsage: false })
      .chat.completions.create({ model: 'gpt-4o', messages: [], stream: true });
    for await (const _ of stream);
    expect(requests[0]!.body.stream_options).toBeUndefined();
    expect(tracker.getRecords()).toHaveLength(0);
  });

  it('tracks the chat.completions.stream() helper once', async () => {
    const tracker = quietTracker();
    const { client } = openaiClient(() => sse(chatChunks(true), true));
    const runner = tracker.wrapOpenAI(client).chat.completions.stream({ model: 'gpt-4o', messages: [] });
    const final = await runner.finalChatCompletion();
    expect(final.choices[0]!.message.content).toBe('Hello');
    expect(tracker.getRecords()).toHaveLength(1);
    expect(tracker.getRecords()[0]!.outputTokens).toBe(100);
  });

  it('does not record a stream stopped before its usage arrived', async () => {
    const tracker = quietTracker();
    const { client } = openaiClient(() => sse(chatChunks(true), true));
    const stream = await tracker.wrapOpenAI(client).chat.completions.create({ model: 'gpt-4o', messages: [], stream: true });
    for await (const _ of stream) break;
    expect(tracker.getRecords()).toHaveLength(0);
  });

  it('tracks responses.create, streamed and not', async () => {
    const response = {
      id: 'resp_1',
      object: 'response',
      created_at: 1765000000,
      model: 'gpt-5.4-2026-03-05',
      status: 'completed',
      output: [
        {
          type: 'message',
          id: 'msg_1',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text: 'Hi', annotations: [] }],
        },
      ],
      usage: {
        input_tokens: 2000,
        input_tokens_details: { cached_tokens: 1000 },
        output_tokens: 500,
        output_tokens_details: { reasoning_tokens: 300 },
        total_tokens: 2500,
      },
    };
    const tracker = quietTracker();
    const { client } = openaiClient((_url, body) =>
      body.stream
        ? sse([
            { event: 'response.created', data: { type: 'response.created', sequence_number: 0, response: { ...response, status: 'in_progress', output: [], usage: null } } },
            { event: 'response.completed', data: { type: 'response.completed', sequence_number: 1, response } },
          ])
        : json(response),
    );
    const openai = tracker.wrapOpenAI(client);

    const result = await openai.responses.create({ model: 'gpt-5.4', input: 'Hi' });
    expect(result.output_text).toBe('Hi');
    const stream = await openai.responses.create({ model: 'gpt-5.4', input: 'Hi', stream: true });
    for await (const _ of stream);

    const records = tracker.getRecords();
    expect(records.map((r) => r.stream)).toEqual([false, true]);
    for (const record of records) {
      expect(record).toMatchObject({ operation: 'responses.create', inputTokens: 2000, cachedInputTokens: 1000, reasoningTokens: 300 });
      // gpt-5.4: 1000 × $2.50 + 1000 × $0.25 + 500 × $15
      expect(record.cost).toBeCloseTo((2500 + 250 + 7500) / 1e6, 12);
    }
  });

  it('tracks embeddings.create', async () => {
    const tracker = quietTracker();
    const { client } = openaiClient(() =>
      json({
        object: 'list',
        model: 'text-embedding-3-small',
        data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2] }],
        usage: { prompt_tokens: 50_000, total_tokens: 50_000 },
      }),
    );
    await tracker.wrapOpenAI(client).embeddings.create({ model: 'text-embedding-3-small', input: 'x', encoding_format: 'float' });
    expect(tracker.getRecords()[0]).toMatchObject({ operation: 'embeddings.create', inputTokens: 50_000, outputTokens: 0, cost: 0.001 });
  });

  it('does not record failed requests and passes the error through', async () => {
    const tracker = quietTracker();
    const { client } = openaiClient(
      () => new Response(JSON.stringify({ error: { message: 'bad' } }), { status: 400, headers: { 'content-type': 'application/json' } }),
    );
    await expect(tracker.wrapOpenAI(client).chat.completions.create({ model: 'gpt-4o', messages: [] })).rejects.toThrow(
      OpenAI.BadRequestError,
    );
    expect(tracker.getRecords()).toHaveLength(0);
  });

  it('does not double count when wrapped twice, and can be unwrapped', async () => {
    const first = quietTracker();
    const second = quietTracker();
    const { client } = openaiClient(() => json(chatCompletion));
    first.wrapOpenAI(client);
    second.wrapOpenAI(client);
    await client.chat.completions.create({ model: 'gpt-4o', messages: [] });
    expect(first.getRecords()).toHaveLength(0);
    expect(second.getRecords()).toHaveLength(1);

    second.unwrap(client);
    await client.chat.completions.create({ model: 'gpt-4o', messages: [] });
    expect(second.getRecords()).toHaveLength(1);
    expect(Object.prototype.hasOwnProperty.call(client.chat.completions, 'create')).toBe(false);
  });

  it('applies withTags() to requests started inside it', async () => {
    const tracker = quietTracker();
    const { client } = openaiClient(() => sse(chatChunks(true), true));
    const openai = tracker.wrapOpenAI(client);
    const stream = await tracker.withTags({ user: '42' }, () =>
      openai.chat.completions.create({ model: 'gpt-4o', messages: [], stream: true }),
    );
    for await (const _ of stream); // consumed outside withTags()
    expect(tracker.getRecords()[0]!.tags).toEqual({ user: '42' });
  });
});

// --------------------------------------------------------------------------------------- Anthropic

const anthropicMessage = {
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [{ type: 'text', text: 'Hi!' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: {
    input_tokens: 10,
    output_tokens: 20,
    cache_read_input_tokens: 1000,
    cache_creation_input_tokens: 500,
    cache_creation: { ephemeral_5m_input_tokens: 400, ephemeral_1h_input_tokens: 100 },
  },
};

const anthropicEvents = [
  {
    event: 'message_start',
    data: {
      type: 'message_start',
      message: {
        ...anthropicMessage,
        id: 'msg_2',
        model: 'claude-sonnet-5-5',
        content: [],
        stop_reason: null,
        usage: { input_tokens: 2000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    },
  },
  { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello' } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
  { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 300 } } },
  { event: 'message_stop', data: { type: 'message_stop' } },
];

function anthropicClient(handler: Handler) {
  const fake = fakeFetch(handler);
  return new Anthropic({ apiKey: 'test', fetch: fake.fetch, maxRetries: 0 });
}

describe('Anthropic SDK', () => {
  it('tracks messages.create with cache reads and writes', async () => {
    const tracker = quietTracker();
    const anthropic = tracker.wrapAnthropic(anthropicClient(() => json(anthropicMessage)));
    const message = await anthropic.messages.create({ model: 'claude-opus-5-5', max_tokens: 1024, messages: [{ role: 'user', content: 'Hi' }] });
    expect(message.content[0]).toMatchObject({ type: 'text', text: 'Hi!' });

    const [record] = tracker.getRecords();
    expect(record).toMatchObject({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      operation: 'messages.create',
      inputTokens: 1510,
      cachedInputTokens: 1000,
      cacheWriteTokens: 500,
      outputTokens: 20,
      requestId: 'msg_1',
    });
    // 10 × $4 + 1000 × $0.20 + 400 × $5 + 100 × $8 + 20 × $20
    expect(record!.cost).toBeCloseTo((40 + 200 + 2000 + 800 + 400) / 1e6, 12);
  });

  it('tracks messages.create({ stream: true })', async () => {
    const tracker = quietTracker();
    const anthropic = tracker.wrapAnthropic(anthropicClient(() => sse(anthropicEvents)));
    const stream = await anthropic.messages.create({ model: 'claude-sonnet-5-5', max_tokens: 1024, messages: [], stream: true });
    const types = [];
    for await (const event of stream) types.push(event.type);
    expect(types).toHaveLength(6);
    expect(tracker.getRecords()[0]).toMatchObject({
      model: 'claude-sonnet-5-5',
      inputTokens: 2000,
      outputTokens: 300,
      stream: true,
      requestId: 'msg_2',
    });
  });

  it('tracks the messages.stream() helper once', async () => {
    const tracker = quietTracker();
    const anthropic = tracker.wrapAnthropic(anthropicClient(() => sse(anthropicEvents)));
    const final = await anthropic.messages.stream({ model: 'claude-sonnet-5-5', max_tokens: 1024, messages: [] }).finalMessage();
    expect(final.content[0]).toMatchObject({ type: 'text', text: 'Hello' });
    expect(tracker.getRecords()).toHaveLength(1);
    // claude-sonnet-5-5: 2000 × $2 + 300 × $10
    expect(tracker.getRecords()[0]!.cost).toBeCloseTo(0.007, 12);
  });

  it('tracks beta.messages.create', async () => {
    const tracker = quietTracker();
    const anthropic = tracker.wrapAnthropic(anthropicClient(() => json(anthropicMessage)));
    await anthropic.beta.messages.create({ model: 'claude-opus-5-5', max_tokens: 10, messages: [] });
    expect(tracker.getRecords()[0]!.operation).toBe('beta.messages.create');
  });
});

// ------------------------------------------------------------------------------------------ Gemini

function geminiResponse(usage: Record<string, number> | undefined, text = 'Hi') {
  return {
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 }],
    ...(usage ? { usageMetadata: usage } : {}),
    modelVersion: 'gemini-3-flash-preview',
    responseId: 'resp-g1',
  };
}

function geminiClient(handler: Handler) {
  const fake = fakeFetch(handler);
  return { client: new GoogleGenAI({ apiKey: 'test', httpOptions: { fetch: fake.fetch } }), requests: fake.requests };
}

const geminiUsage = { promptTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 30, totalTokenCount: 180 };

describe('Google Gen AI SDK', () => {
  it('tracks models.generateContent, counting thinking tokens as output', async () => {
    const tracker = quietTracker();
    const { client } = geminiClient(() => json(geminiResponse(geminiUsage)));
    const ai = tracker.wrapGemini(client);
    const response = await ai.models.generateContent({ model: 'gemini-3-flash-preview', contents: 'Hi' });
    expect(response.text).toBe('Hi');
    const [record] = tracker.getRecords();
    expect(record).toMatchObject({
      provider: 'google',
      model: 'gemini-3-flash-preview',
      operation: 'models.generateContent',
      inputTokens: 100,
      outputTokens: 80,
      reasoningTokens: 30,
      requestId: 'resp-g1',
    });
    // gemini-3-flash: 100 × $0.50 + 80 × $3
    expect(record!.cost).toBeCloseTo(0.00029, 12);
  });

  it('tracks models.generateContentStream using the last usage', async () => {
    const tracker = quietTracker();
    const { client } = geminiClient(() =>
      sse([
        { data: geminiResponse({ promptTokenCount: 100, candidatesTokenCount: 5, totalTokenCount: 105 }, 'Hel') },
        { data: geminiResponse(geminiUsage, 'lo') },
      ]),
    );
    const ai = tracker.wrapGemini(client);
    const stream = await ai.models.generateContentStream({ model: 'gemini-3-flash-preview', contents: 'Hi' });
    let text = '';
    for await (const chunk of stream) text += chunk.text;
    expect(text).toBe('Hello');
    expect(tracker.getRecords()).toHaveLength(1);
    expect(tracker.getRecords()[0]).toMatchObject({ inputTokens: 100, outputTokens: 80, stream: true });
  });

  it('tracks chats created with ai.chats.create()', async () => {
    const tracker = quietTracker();
    const { client } = geminiClient(() => json(geminiResponse(geminiUsage)));
    const ai = tracker.wrapGemini(client);
    const chat = ai.chats.create({ model: 'gemini-3-flash-preview' });
    await chat.sendMessage({ message: 'Hi' });
    await chat.sendMessage({ message: 'Again' });
    expect(tracker.getRecords()).toHaveLength(2);
  });
});

describe('wrap* argument checks', () => {
  it('rejects objects that are not SDK clients', () => {
    const tracker = quietTracker();
    expect(() => tracker.wrapOpenAI({})).toThrow(/OpenAI client/);
    expect(() => tracker.wrapAnthropic({})).toThrow(/Anthropic client/);
    expect(() => tracker.wrapGemini({})).toThrow(/GoogleGenAI/);
  });
});
