import type { BrainMemoryStore } from "./store.js";
import type {
  BrainMemoryRecord,
  MemoryProvider,
  MemoryRecallRequest,
  RecalledMemory,
  RememberBrainMemoryInput,
  WritableMemoryProvider,
} from "./types.js";

const tokenPattern = /[\p{L}\p{N}_-]+/gu;

function tokens(value: string): Set<string> {
  return new Set(
    (value.toLocaleLowerCase().match(tokenPattern) ?? [])
      .map((token) => token.trim())
      .filter((token) => token.length > 1),
  );
}

function ageScore(updatedAt: string): number {
  const ageDays = Math.max(0, (Date.now() - Date.parse(updatedAt)) / 86_400_000);
  return 1 / (1 + ageDays / 30);
}

function scoreMemory(record: BrainMemoryRecord, queryTokens: Set<string>): number {
  const memoryTokens = tokens(`${record.title} ${record.content}`);
  let overlap = 0;
  for (const token of queryTokens) {
    if (memoryTokens.has(token)) overlap += 1;
  }
  const relevance = queryTokens.size ? overlap / queryTokens.size : 0;
  return (
    relevance * 0.62 +
    record.importance * 0.2 +
    record.confidence * 0.08 +
    ageScore(record.updatedAt) * 0.08 +
    Math.min(1, Math.log2(record.accessCount + 1) / 8) * 0.02
  );
}

export class BrainMemoryProvider implements WritableMemoryProvider {
  readonly id = "brain-native";

  constructor(private readonly store: BrainMemoryStore) {}

  async remember(input: RememberBrainMemoryInput): Promise<BrainMemoryRecord> {
    return this.store.remember(input);
  }

  async forget(id: string): Promise<boolean> {
    return this.store.forget(id);
  }

  async recall(request: MemoryRecallRequest): Promise<RecalledMemory[]> {
    const limit = Math.max(1, Math.min(50, request.limit ?? 8));
    const queryTokens = tokens(request.query);
    const ranked = this.store
      .listSubjects(request.subjects)
      .map((record) => ({ record, score: scoreMemory(record, queryTokens) }))
      .filter(({ score, record }) => score >= 0.08 || record.importance >= 0.85)
      .sort((a, b) => b.score - a.score || b.record.updatedAt.localeCompare(a.record.updatedAt))
      .slice(0, limit);
    this.store.touch(ranked.map(({ record }) => record.id));
    return ranked.map(({ record, score }) => ({
      id: record.id,
      source: this.id,
      score,
      scope: record.scope,
      ownerId: record.ownerId,
      title: record.title,
      content: record.content,
    }));
  }
}

function canonical(memory: Pick<RecalledMemory, "title" | "content">): string {
  return `${memory.title.trim()}\n${memory.content.trim()}`.toLocaleLowerCase();
}

/** Merge independent memory providers without forcing shared storage/ownership. */
export class FederatedMemoryRecall implements MemoryProvider {
  readonly id = "federated";

  constructor(private readonly providers: readonly MemoryProvider[]) {}

  async recall(request: MemoryRecallRequest): Promise<RecalledMemory[]> {
    const limit = Math.max(1, Math.min(50, request.limit ?? 8));
    const batches = await Promise.all(
      this.providers.map(async (provider) => {
        try {
          return await provider.recall({ ...request, limit: Math.max(limit, 12) });
        } catch {
          return [];
        }
      }),
    );
    const best = new Map<string, RecalledMemory>();
    for (const memory of batches.flat()) {
      const key = canonical(memory);
      const existing = best.get(key);
      if (!existing || memory.score > existing.score) best.set(key, memory);
    }
    return [...best.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
}
