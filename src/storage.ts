import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { UsageRecord } from './types.js';

/** Where the tracker keeps its records. Implement it to store records elsewhere (a database, a queue…). */
export interface UsageStorage {
  append(record: UsageRecord): void;
  all(): UsageRecord[];
  clear(): void;
}

/** Keeps records in memory only (the default). */
export class MemoryStorage implements UsageStorage {
  protected records: UsageRecord[] = [];

  append(record: UsageRecord): void {
    this.records.push(record);
  }

  all(): UsageRecord[] {
    return [...this.records];
  }

  clear(): void {
    this.records = [];
  }
}

/**
 * Appends every record as one JSON line to a file (JSON Lines), and loads the records already in
 * it on start, so the history survives restarts. The CLI reads the same format.
 */
export class JsonlFileStorage extends MemoryStorage {
  private dirReady = false;

  constructor(readonly path: string) {
    super();
    this.records = readJsonl(path);
  }

  override append(record: UsageRecord): void {
    const line = JSON.stringify(record) + '\n';
    if (!this.dirReady) {
      mkdirSync(dirname(this.path), { recursive: true });
      this.dirReady = true;
    }
    try {
      appendFileSync(this.path, line, 'utf8');
    } catch (error) {
      // The folder may have been removed while the app was running: create it again once.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      mkdirSync(dirname(this.path), { recursive: true });
      appendFileSync(this.path, line, 'utf8');
    }
    super.append(record);
  }

  override clear(): void {
    if (existsSync(this.path)) writeFileSync(this.path, '', 'utf8');
    super.clear();
  }
}

/** Reads a JSON Lines log; skips blank and malformed lines. */
export function readJsonl(path: string): UsageRecord[] {
  if (!existsSync(path)) return [];
  const records: UsageRecord[] = [];
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line) as UsageRecord);
    } catch {
      // A partially written line (e.g. after a crash) must not make the whole log unreadable.
    }
  }
  return records;
}
