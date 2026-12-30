import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRunRequest, AgentRunStarter } from "../agentrun/launcher.js";
import type { AgentRunRecord } from "../agentrun/types.js";
import { ObjectiveManager } from "./manager.js";
import { ObjectiveConnectorRegistry, ObjectiveService } from "./service.js";
import { ObjectiveStore } from "./store.js";

function fakeRun(request: AgentRunRequest): AgentRunRecord {
  const now = "2026-08-26T00:00:03.000Z";
  return {
    id: request.runId ?? "run-test",
    sessionId: request.sessionId ?? "session-test",
    ...(request.objectiveId ? { objectiveId: request.objectiveId } : {}),
    ...(request.mcp ? { mcpConnectionId: request.mcp.connectionId } : {}),
    ...(request.sourceRef ? { sourceRef: request.sourceRef } : {}),
    status: "queued",
    provider: "resolved-provider",
    providerMode: "byok",
    model: request.provider.model ?? "resolved-model",
    allowedTools: request.mcp?.allowedTools ?? [],
    budget: request.budget,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      reasoningTokens: 0,
      costMicros: 0,
      toolCalls: 0,
    },
    instruction: request.instruction,
    createdAt: now,
    updatedAt: now,
  };
}

test("ObjectiveManager starts AgentRuns from brain-owned and external authoritative context using connection ids only", async () => {
  const store = new ObjectiveStore(":memory:");
  const registry = new ObjectiveConnectorRegistry();
  registry.register({
    connector: "external-system",
    async loadContext(objective) {
      return {
        context: {
          objective: {
            id: objective.externalRef!.id,
            kind: objective.externalRef!.kind,
            title: "Live external objective",
          },
          continuity: { summary: "Loaded from connector" },
        },
      };
    },
  });
  const service = new ObjectiveService(store, registry);
  const captured: AgentRunRequest[] = [];
  const starter: AgentRunStarter = {
    async start(request) {
      captured.push(request);
      return fakeRun(request);
    },
  };
  const manager = new ObjectiveManager(store, service, starter);

  try {
    const brainObjective = manager.create({ ownership: "brain", title: "Brain-native goal" });
    manager.createTask(brainObjective.id, { title: "Local task", status: "active" });
    manager.checkpoint(brainObjective.id, {
      summary: "Local checkpoint",
      nextSteps: ["continue"],
    });
    const brainRun = await manager.startRun(brainObjective.id, {
      runId: "run-brain-objective",
      provider: { connectionId: "provider-1", model: "test-model" },
      instruction: "Continue the goal",
      budget: {
        maxDurationMs: 10_000,
        maxToolCalls: 4,
        maxInputTokens: 1000,
        maxOutputTokens: 500,
        maxCostMicros: 1000,
      },
    });
    assert.equal(brainRun.objectiveId, brainObjective.id);
    assert.equal(captured[0]?.provider.connectionId, "provider-1");
    assert.equal(captured[0]?.context.objective?.title, "Brain-native goal");
    assert.equal(captured[0]?.context.tasks?.[0]?.title, "Local task");
    assert.equal(captured[0]?.context.continuity?.summary, "Local checkpoint");
    assert.equal(JSON.stringify(captured[0]).includes("accessToken"), false);
    assert.equal(JSON.stringify(captured[0]).includes("apiKey"), false);

    const externalObjective = manager.create({
      ownership: "external",
      title: "Cached external title",
      externalRef: { connector: "external-system", kind: "project", id: "P-99" },
      defaultMcpConnectionId: "mcp-external-1",
    });
    const externalRun = await manager.startRun(externalObjective.id, {
      runId: "run-external-objective",
      mcp: {
        connectionId: "mcp-external-1",
        allowedTools: ["project.read"],
      },
      provider: { connectionId: "provider-1" },
      instruction: "Continue external project",
      budget: {
        maxDurationMs: 10_000,
        maxToolCalls: 4,
        maxInputTokens: 1000,
        maxOutputTokens: 500,
        maxCostMicros: 1000,
      },
    });
    assert.equal(externalRun.objectiveId, externalObjective.id);
    assert.equal(externalRun.sourceRef?.id, "P-99");
    assert.equal(captured[1]?.mcp?.connectionId, "mcp-external-1");
    assert.equal(captured[1]?.context.objective?.title, "Live external objective");
    assert.equal(captured[1]?.context.continuity?.summary, "Loaded from connector");
  } finally {
    store.close();
  }
});
