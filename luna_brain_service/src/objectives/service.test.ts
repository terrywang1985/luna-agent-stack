import assert from "node:assert/strict";
import test from "node:test";
import { ObjectiveConnectorRegistry, ObjectiveService } from "./service.js";
import { ObjectiveStore } from "./store.js";
import type { ObjectiveConnector } from "./types.js";

test("ObjectiveService resolves brain-owned context locally and external context through connector", async () => {
  const store = new ObjectiveStore(":memory:");
  const registry = new ObjectiveConnectorRegistry();
  const calls: string[] = [];
  const connector: ObjectiveConnector = {
    connector: "example-system",
    async loadContext(objective) {
      calls.push(`load:${objective.externalRef?.id}`);
      return {
        display: { title: "Authoritative external title", status: "active" },
        context: {
          objective: {
            id: objective.externalRef!.id,
            kind: "external-project",
            title: "Authoritative external title",
            status: "active",
          },
          continuity: { summary: "Loaded live from external system" },
        },
      };
    },
    async writeBackRunResult(objective, result) {
      calls.push(`write:${objective.externalRef?.id}:${result.runId}`);
    },
  };
  registry.register(connector);
  const service = new ObjectiveService(store, registry);

  try {
    store.createObjective({
      id: "obj-brain",
      ownership: "brain",
      title: "Brain goal",
      status: "active",
      createdAt: "2026-08-26T00:00:00.000Z",
      updatedAt: "2026-08-26T00:00:00.000Z",
    });
    store.createBrainTask({
      id: "brain-task",
      objectiveId: "obj-brain",
      title: "Do local work",
      status: "active",
      createdAt: "2026-08-26T00:00:01.000Z",
      updatedAt: "2026-08-26T00:00:01.000Z",
    });
    const local = await service.loadRunContext("obj-brain");
    assert.equal(local.objective?.title, "Brain goal");
    assert.equal(local.tasks?.[0]?.id, "brain-task");

    store.createObjective({
      id: "obj-external",
      ownership: "external",
      title: "Stale cached title",
      status: "paused",
      externalRef: { connector: "example-system", kind: "project", id: "P-42" },
      createdAt: "2026-08-26T00:00:00.000Z",
      updatedAt: "2026-08-26T00:00:00.000Z",
    });
    const external = await service.loadRunContext("obj-external");
    assert.equal(external.objective?.title, "Authoritative external title");
    assert.equal(store.getObjective("obj-external")?.title, "Authoritative external title");
    assert.ok(store.getObjective("obj-external")?.externalCacheUpdatedAt);
    await service.writeBackRunResult("obj-external", { summary: "done", runId: "run-9" });
    assert.deepEqual(calls, ["load:P-42", "write:P-42:run-9"]);
  } finally {
    store.close();
  }
});
