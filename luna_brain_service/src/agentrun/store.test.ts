import assert from "node:assert/strict";
import test from "node:test";
import { AgentRunStore } from "./store.js";

test("AgentRunStore persists connector-neutral BrainSession and AgentRun lifecycle", () => {
  const store = new AgentRunStore(":memory:");
  try {
    const createdAt = "2026-08-26T00:00:00.000Z";
    store.createSession({
      id: "session-1",
      mcpConnectionId: "mcp-connection-1",
      providerConnectionId: "provider-connection-1",
      provider: "openrouter",
      providerMode: "byok",
      model: "openrouter/auto",
      harness: "dsh",
      createdAt,
      updatedAt: createdAt,
    });
    store.setHarnessSessionId("session-1", "brain-dsh-1");

    store.createRun({
      id: "run-1",
      sessionId: "session-1",
      mcpConnectionId: "mcp-connection-1",
      sourceRef: { connector: "example-connector", kind: "goal", id: "goal-1" },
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
      instruction: "Do the work.",
      compiledContext: "context",
      createdAt,
      updatedAt: createdAt,
    });

    store.updateStatus("run-1", "running", { startedAt: "2026-08-26T00:00:01.000Z" });
    store.updateUsage("run-1", {
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 10,
      reasoningTokens: 5,
      costMicros: 12,
      toolCalls: 2,
    });
    store.updateStatus("run-1", "completed", {
      finishedAt: "2026-08-26T00:00:02.000Z",
      stopReason: "stop",
      finalText: "done",
    });

    const session = store.getSession("session-1");
    assert.equal(session?.mcpConnectionId, "mcp-connection-1");
    assert.equal(session?.harnessSessionId, "brain-dsh-1");
    const run = store.getRun("run-1");
    assert.equal(run?.status, "completed");
    assert.equal(run?.sourceRef?.connector, "example-connector");
    assert.equal(run?.usage.toolCalls, 2);
    assert.equal(run?.usage.costMicros, 12);
    assert.equal(run?.finalText, "done");
    assert.equal(store.listRuns(20, "mcp-connection-1").length, 1);
  } finally {
    store.close();
  }
});
