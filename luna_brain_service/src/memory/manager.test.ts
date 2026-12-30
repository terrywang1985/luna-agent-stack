import assert from "node:assert/strict";
import test from "node:test";
import { ObjectiveStore } from "../objectives/store.js";
import { BrainMemoryManager } from "./manager.js";
import { BrainMemoryStore } from "./store.js";

test("BrainMemoryManager allows Brain-owned objective memory and rejects external objective copies", async () => {
  const objectives = new ObjectiveStore(":memory:");
  const memories = new BrainMemoryStore(":memory:");
  const manager = new BrainMemoryManager(memories, objectives);
  try {
    const now = "2026-08-26T00:00:00.000Z";
    objectives.createObjective({
      id: "objective-brain",
      ownership: "brain",
      title: "Brain goal",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    objectives.createObjective({
      id: "objective-external",
      ownership: "external",
      title: "External goal",
      status: "active",
      externalRef: { connector: "luna-cloud", kind: "goal", id: "goal-1" },
      createdAt: now,
      updatedAt: now,
    });

    const saved = await manager.remember({
      scope: "objective",
      ownerId: "objective-brain",
      kind: "decision",
      title: "Memory ownership",
      content: "Brain owns this Objective memory.",
    });
    assert.equal(saved.ownerId, "objective-brain");

    await assert.rejects(
      manager.remember({
        scope: "objective",
        ownerId: "objective-external",
        kind: "decision",
        title: "Do not copy",
        content: "This belongs to the external system.",
      }),
      /authoritative in its connector/,
    );
  } finally {
    memories.close();
    objectives.close();
  }
});
