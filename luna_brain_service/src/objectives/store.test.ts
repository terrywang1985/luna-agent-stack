import assert from "node:assert/strict";
import test from "node:test";
import { ObjectiveStore } from "./store.js";

test("Brain-owned Objective owns local tasks and checkpoints", () => {
  const store = new ObjectiveStore(":memory:");
  try {
    store.createObjective({
      id: "obj-brain-1",
      ownership: "brain",
      title: "Ship independent Brain",
      description: "Make the Brain useful without Luna Cloud.",
      status: "active",
      priority: "high",
      createdAt: "2026-08-26T00:00:00.000Z",
      updatedAt: "2026-08-26T00:00:00.000Z",
    });
    store.createBrainTask({
      id: "task-1",
      objectiveId: "obj-brain-1",
      title: "Implement Objective model",
      status: "active",
      createdAt: "2026-08-26T00:00:01.000Z",
      updatedAt: "2026-08-26T00:00:01.000Z",
    });
    store.createBrainCheckpoint({
      id: "cp-1",
      objectiveId: "obj-brain-1",
      summary: "Foundation ready",
      decisions: ["Keep projects independent"],
      completed: ["AgentRun"],
      nextSteps: ["Objective mode"],
      createdAt: "2026-08-26T00:00:02.000Z",
    });

    assert.equal(store.listBrainTasks("obj-brain-1").length, 1);
    assert.equal(store.latestBrainCheckpoint("obj-brain-1")?.nextSteps[0], "Objective mode");
  } finally {
    store.close();
  }
});

test("External Objective refuses local task/checkpoint copies", () => {
  const store = new ObjectiveStore(":memory:");
  try {
    store.createObjective({
      id: "obj-external-1",
      ownership: "external",
      title: "Cached Luna Goal title",
      status: "active",
      externalRef: { connector: "luna-cloud", kind: "goal", id: "goal-123" },
      defaultMcpConnectionId: "mcp-luna-1",
      createdAt: "2026-08-26T00:00:00.000Z",
      updatedAt: "2026-08-26T00:00:00.000Z",
    });
    assert.throws(
      () =>
        store.createBrainTask({
          id: "task-invalid",
          objectiveId: "obj-external-1",
          title: "Do not duplicate me",
          status: "pending",
          createdAt: "2026-08-26T00:00:01.000Z",
          updatedAt: "2026-08-26T00:00:01.000Z",
        }),
      /authoritative in the external connector/,
    );
    assert.throws(
      () =>
        store.createBrainCheckpoint({
          id: "cp-invalid",
          objectiveId: "obj-external-1",
          summary: "Do not duplicate checkpoint",
          decisions: [],
          completed: [],
          nextSteps: [],
          createdAt: "2026-08-26T00:00:02.000Z",
        }),
      /authoritative in the external connector/,
    );
  } finally {
    store.close();
  }
});
