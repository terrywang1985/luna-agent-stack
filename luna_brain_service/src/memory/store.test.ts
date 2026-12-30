import assert from "node:assert/strict";
import test from "node:test";
import { BrainMemoryStore } from "./store.js";

test("BrainMemoryStore deduplicates owned memories and persists session summaries", () => {
  const store = new BrainMemoryStore(":memory:");
  try {
    const first = store.remember({
      scope: "objective",
      ownerId: "objective-1",
      kind: "decision",
      title: "Architecture",
      content: "Keep Brain independent from Luna Cloud.",
      importance: 0.9,
    });
    const duplicate = store.remember({
      scope: "objective",
      ownerId: "objective-1",
      kind: "decision",
      title: "Architecture",
      content: "Keep Brain independent from Luna Cloud.",
      importance: 0.95,
    });
    assert.equal(duplicate.id, first.id);
    assert.equal(duplicate.importance, 0.95);
    assert.equal(store.listSubjects([{ scope: "objective", ownerId: "objective-1" }]).length, 1);

    store.saveSessionSummary({
      sessionId: "session-1",
      summary: "Built the Brain memory boundary.",
      decisions: ["No shared Memory Service yet"],
      openLoops: ["Build Chat"],
      updatedAt: "2026-08-26T00:00:00.000Z",
    });
    assert.deepEqual(store.getSessionSummary("session-1")?.openLoops, ["Build Chat"]);
  } finally {
    store.close();
  }
});
