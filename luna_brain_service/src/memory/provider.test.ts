import assert from "node:assert/strict";
import test from "node:test";
import { enrichContextWithMemory } from "./context.js";
import { BrainMemoryProvider, FederatedMemoryRecall } from "./provider.js";
import { BrainMemoryStore } from "./store.js";
import type { MemoryProvider } from "./types.js";

test("BrainMemoryProvider recalls relevant owned memory without crossing subjects", async () => {
  const store = new BrainMemoryStore(":memory:");
  const provider = new BrainMemoryProvider(store);
  try {
    await provider.remember({
      scope: "objective",
      ownerId: "objective-1",
      kind: "decision",
      title: "Provider boundary",
      content: "Provider Connection and MCP Connection remain separate capabilities.",
      importance: 0.95,
    });
    await provider.remember({
      scope: "objective",
      ownerId: "objective-other",
      kind: "fact",
      title: "Unrelated",
      content: "This must not leak across objective ownership.",
      importance: 1,
    });
    const recalled = await provider.recall({
      query: "provider MCP connection boundary",
      subjects: [{ scope: "objective", ownerId: "objective-1" }],
      limit: 5,
    });
    assert.equal(recalled.length, 1);
    assert.equal(recalled[0]?.title, "Provider boundary");
    assert.equal(recalled[0]?.ownerId, "objective-1");
  } finally {
    store.close();
  }
});

test("Federated recall deduplicates providers and context enrichment preserves external memory", async () => {
  const a: MemoryProvider = {
    id: "brain",
    async recall() {
      return [
        { source: "brain", score: 0.9, title: "Decision", content: "Keep products independent." },
      ];
    },
  };
  const b: MemoryProvider = {
    id: "external",
    async recall() {
      return [
        { source: "external", score: 0.8, title: "Decision", content: "Keep products independent." },
        { source: "external", score: 0.7, title: "Goal memory", content: "OAuth dogfood passed." },
      ];
    },
  };
  const federation = new FederatedMemoryRecall([a, b]);
  const recalled = await federation.recall({ query: "independent oauth", subjects: [], limit: 8 });
  assert.equal(recalled.length, 2);

  const enriched = await enrichContextWithMemory(
    { memories: [{ title: "External", content: "Luna Goal stays authoritative." }] },
    federation,
    { query: "independent oauth", subjects: [], limit: 8 },
  );
  assert.deepEqual(enriched.memories?.map((memory) => memory.title), [
    "External",
    "Decision",
    "Goal memory",
  ]);
});
