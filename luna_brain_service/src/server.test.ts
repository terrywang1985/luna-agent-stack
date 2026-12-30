import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import type { AddressInfo } from "node:net";
import type { AgentRunRecord } from "./agentrun/types.js";
import type { AgentRunRequest } from "./agentrun/launcher.js";
import type { CreateObjectiveInput } from "./objectives/manager.js";
import type { ObjectiveRecord } from "./objectives/types.js";
import { AgentEventManager } from "./events/manager.js";
import { AgentEventStore } from "./events/store.js";
import {
  createBrainServer,
  type ObjectiveController,
  type RunController,
} from "./server.js";

const runRecord: AgentRunRecord = {
  id: "run-test",
  sessionId: "session-test",
  mcpConnectionId: "mcp-test",
  sourceRef: { connector: "example", kind: "goal", id: "goal-test" },
  status: "queued",
  provider: "openrouter",
  providerMode: "byok",
  model: "openrouter/auto",
  allowedTools: ["workspace.read"],
  budget: {
    maxDurationMs: 60_000,
    maxToolCalls: 8,
    maxInputTokens: 10_000,
    maxOutputTokens: 2_000,
    maxCostMicros: 100_000,
  },
  usage: {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    reasoningTokens: 0,
    costMicros: 0,
    toolCalls: 0,
  },
  instruction: "test",
  createdAt: "2026-08-26T00:00:00.000Z",
  updatedAt: "2026-08-26T00:00:00.000Z",
};

const runs: RunController = {
  async start(_request: AgentRunRequest) {
    return runRecord;
  },
  get(runId: string) {
    return runId === runRecord.id ? runRecord : undefined;
  },
  list(_limit: number, mcpConnectionId?: string) {
    return !mcpConnectionId || mcpConnectionId === runRecord.mcpConnectionId ? [runRecord] : [];
  },
  async cancel() {
    return { ...runRecord, status: "stopping" };
  },
};

function createObjectiveController(): ObjectiveController {
  const records = new Map<string, ObjectiveRecord>();
  return {
    create(input: CreateObjectiveInput) {
      const now = "2026-08-26T00:00:00.000Z";
      const objective: ObjectiveRecord = {
        id: `objective-test-${records.size + 1}`,
        ownership: input.ownership,
        title: input.title,
        status: "active",
        ...(input.description ? { description: input.description } : {}),
        ...(input.externalRef ? { externalRef: input.externalRef } : {}),
        createdAt: now,
        updatedAt: now,
      };
      records.set(objective.id, objective);
      return objective;
    },
    get(id) {
      return records.get(id);
    },
    list() {
      return [...records.values()];
    },
    update(id, patch) {
      const current = records.get(id);
      if (!current) throw new Error(`Unknown Objective: ${id}`);
      const updated: ObjectiveRecord = {
        ...current,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      };
      records.set(id, updated);
      return updated;
    },
    createTask() {
      throw new Error("not used by this server test");
    },
    listTasks() {
      return [];
    },
    updateTask() {
      throw new Error("not used by this server test");
    },
    checkpoint() {
      throw new Error("not used by this server test");
    },
    latestCheckpoint() {
      return undefined;
    },
    async loadContext() {
      return {};
    },
    async startRun() {
      return runRecord;
    },
  };
}

async function withServer(
  controlToken: string | undefined,
  fn: (origin: string) => Promise<void>,
): Promise<void> {
  const eventStore = new AgentEventStore(":memory:");
  const eventManager = new AgentEventManager(eventStore);
  const server = createBrainServer({
    config: {
      host: "127.0.0.1",
      port: 0,
      dataDir: "/tmp/test",
      dbPath: ":memory:",
      dshPersistenceRoot: "/tmp/test/dsh",
      objectiveConnectorModules: [],
      ...(controlToken ? { brainControlToken: controlToken } : {}),
    },
    runs,
    objectives: createObjectiveController(),
    events: eventManager,
    harness: "test-harness",
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    server.close();
    await once(server, "close");
    eventStore.close();
  }
}

test("health remains available while readiness requires private control auth", async () => {
  await withServer(undefined, async (origin) => {
    const health = await fetch(`${origin}/healthz`);
    assert.equal(health.status, 200);
    assert.equal((await health.json() as { ok: boolean }).ok, true);

    const ready = await fetch(`${origin}/readyz`);
    assert.equal(ready.status, 503);
    const readyBody = await ready.json() as { ready: boolean; harness: string };
    assert.equal(readyBody.ready, false);
    assert.equal(readyBody.harness, "test-harness");
  });
});

test("AgentRun API is private and exposes connector-neutral durable run status", async () => {
  await withServer("brain-secret", async (origin) => {
    const denied = await fetch(`${origin}/v1/runs/run-test`);
    assert.equal(denied.status, 401);

    const response = await fetch(`${origin}/v1/runs/run-test`, {
      headers: { authorization: "Bearer brain-secret" },
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { run: AgentRunRecord };
    assert.equal(body.run.id, "run-test");
    assert.equal(body.run.mcpConnectionId, "mcp-test");
  });
});

test("Event inbox API is private and candidate policy cannot automatically wake a model", async () => {
  await withServer("brain-secret", async (origin) => {
    const denied = await fetch(`${origin}/v1/events`);
    assert.equal(denied.status, 401);

    const headers = {
      authorization: "Bearer brain-secret",
      "content-type": "application/json",
    };
    const policyResponse = await fetch(`${origin}/v1/event-policies/test.failed`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        enabled: true,
        disposition: "candidate",
        minSeverity: "attention",
        aggregateWindowMs: 30_000,
        debounceMs: 60_000,
      }),
    });
    assert.equal(policyResponse.status, 200);
    const policyBody = await policyResponse.json() as { automaticWakeEnabled: boolean };
    assert.equal(policyBody.automaticWakeEnabled, false);

    const eventResponse = await fetch(`${origin}/v1/events`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        kind: "test.failed",
        source: "runner.test",
        dedupeKey: "server-test-delivery-1",
        aggregateKey: "suite:server",
        summary: "Server test failed",
      }),
    });
    assert.equal(eventResponse.status, 201);
    const eventBody = await eventResponse.json() as {
      outcome: string;
      event: { id: string; triggerCandidate: boolean };
    };
    assert.equal(eventBody.outcome, "created");
    assert.equal(eventBody.event.triggerCandidate, true);

    const listResponse = await fetch(`${origin}/v1/events?status=pending`, { headers });
    assert.equal(listResponse.status, 200);
    const listBody = await listResponse.json() as { events: Array<{ id: string }> };
    assert.equal(listBody.events[0]?.id, eventBody.event.id);
  });
});

test("Objective API creates brain-owned and external-owned goals without platform-specific schema", async () => {
  await withServer("brain-secret", async (origin) => {
    const headers = {
      authorization: "Bearer brain-secret",
      "content-type": "application/json",
    };
    const brainResponse = await fetch(`${origin}/v1/objectives`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ownership: "brain", title: "My Brain Goal" }),
    });
    assert.equal(brainResponse.status, 201);

    const externalResponse = await fetch(`${origin}/v1/objectives`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ownership: "external",
        title: "External Goal Cache",
        externalRef: { connector: "example", kind: "project", id: "P-42" },
      }),
    });
    assert.equal(externalResponse.status, 201);

    const listResponse = await fetch(`${origin}/v1/objectives`, { headers });
    assert.equal(listResponse.status, 200);
    const body = await listResponse.json() as { objectives: ObjectiveRecord[] };
    assert.deepEqual(
      body.objectives.map((objective) => [objective.ownership, objective.title]),
      [
        ["brain", "My Brain Goal"],
        ["external", "External Goal Cache"],
      ],
    );
    assert.equal(body.objectives[1]?.externalRef?.kind, "project");
  });
});
