// Prosty pomiar wydajności najczęściej używanych operacji (do oceny refaktoryzacji).
//   npm run bench
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LLMTracker, calculateCost } from '@wsobanska/llm-tracker';

const MODELE = [
  'gpt-5.4-mini-2026-03-17',
  'gpt-4o-2024-08-06',
  'claude-sonnet-5-5-20261001',
  'us.anthropic.claude-opus-5-5-v1:0',
  'models/gemini-3.8-flash',
  'gemini-3.1-pro-preview',
];

function zmierz(nazwa, powtorzenia, fn) {
  fn(); // rozgrzewka
  const start = performance.now();
  for (let i = 0; i < powtorzenia; i++) fn();
  const ms = (performance.now() - start) / powtorzenia;
  console.log(`${nazwa.padEnd(44)} ${ms.toFixed(3).padStart(10)} ms`);
  return ms;
}

const N = 50_000;
const wyniki = {};

wyniki.calculateCost = zmierz('calculateCost × 10 000', 5, () => {
  for (let i = 0; i < 10_000; i++) calculateCost(MODELE[i % MODELE.length], { inputTokens: 1200, outputTokens: 300 });
});

const tracker = new LLMTracker({ warnOnUnknownModel: false });
wyniki.track = zmierz(`track() × ${N.toLocaleString('pl-PL')}`, 1, () => {
  tracker.clear();
  for (let i = 0; i < N; i++) {
    tracker.track({
      model: MODELE[i % MODELE.length],
      inputTokens: 1000 + (i % 500),
      outputTokens: 200 + (i % 100),
      tags: { funkcja: i % 3 ? 'czat' : 'streszczenia' },
    });
  }
});

wyniki.filtr = zmierz('getRecords({ tags }) na 50 000 rekordów', 20, () => tracker.getRecords({ tags: { funkcja: 'czat' } }));
wyniki.raport = zmierz('summary({ groupBy: model }) na 50 000', 20, () => tracker.summary({ groupBy: 'model' }));

const katalog = mkdtempSync(join(tmpdir(), 'llm-tracker-bench-'));
try {
  const plik = new LLMTracker({ logFile: join(katalog, 'usage.jsonl'), warnOnUnknownModel: false });
  wyniki.jsonl = zmierz('track() z plikiem JSONL × 5 000', 1, () => {
    for (let i = 0; i < 5_000; i++) plik.track({ model: MODELE[i % MODELE.length], inputTokens: 1000, outputTokens: 200 });
  });
} finally {
  rmSync(katalog, { recursive: true, force: true });
}

if (process.argv.includes('--json')) console.log(JSON.stringify(wyniki));
