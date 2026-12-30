import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRunLaunchSpec, AgentRunRecord } from "./types.js";
import type { AgentRunCoordinator } from "./coordinator.js";
import { AgentRunLauncher } from "./launcher.js";
import { ConnectionSecretBox } from "../connections/crypto.js";
import { ConnectionManager } from "../connections/manager.js";
import { ConnectionStore } from "../connections/store.js";

function fakeRecord(spec: AgentRunLaunchSpec): AgentRunRecord {
  const now = "2026-08-26T00:00:00.000Z";
  return {
    id: spec.runId,
    sessionId: spec.sessionId ?? "session-1",
    ...(spec.objectiveId ? { objectiveId: spec.objectiveId } : {}),
    ...(spec.mcp ? { mcpConnectionId: spec.mcp.id } : {}),
    status: "queued",
    provider: spec.provider.provider,
    providerMode: spec.provider.mode,
    model: spec.provider.model,
    allowedTools: spec.mcp?.allowedTools ?? [],
    budget: spec.budget,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      reasoningTokens: 0,
      costMicros: 0,
      toolCalls: 0,
    },
    instruction: spec.instruction,
    createdAt: now,
    updatedAt: now,
  };
}

test("AgentRunLauncher resolves connection ids to runtime credentials only inside the execution boundary", async () => {
  const store = new ConnectionStore(":memory:", new ConnectionSecretBox(Buffer.alloc(32, 13)));
  const connections = new ConnectionManager(store);
  const mcp = connections.createMcp({
    name: "MCP",
    endpoint: "https://mcp.example.test/mcp",
    authType: "bearer",
    bearerToken: "mcp-runtime-secret",
  });
  const provider = connections.createProvider({
    name: "Provider",
    provider: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    authType: "api_key",
    defaultModel: "openrouter/auto",
    apiKey: "provider-runtime-secret",
  });

  let captured: AgentRunLaunchSpec | undefined;
  const coordinator = {
    start(spec: AgentRunLaunchSpec) {
      captured = spec;
      return fakeRecord(spec);
    },
  } as unknown as AgentRunCoordinator;
  const launcher = new AgentRunLauncher(coordinator, connections);

  try {
    const publicRequest = {
      runId: "run-connection-boundary",
      mcp: { connectionId: mcp.id, allowedTools: ["workspace.read"] },
      provider: { connectionId: provider.id, model: "custom/model" },
      instruction: "Read through MCP.",
      context: { objective: { title: "Connection boundary test" } },
      budget: {
        maxDurationMs: 10_000,
        maxToolCalls: 4,
        maxInputTokens: 1000,
        maxOutputTokens: 500,
        maxCostMicros: 1000,
      },
    };
    assert.equal(JSON.stringify(publicRequest).includes("secret"), false);

    const run = await launcher.start(publicRequest);
    assert.equal(captured?.mcp?.accessToken, "mcp-runtime-secret");
    assert.equal(captured?.provider.accessToken, "provider-runtime-secret");
    assert.equal(captured?.provider.model, "custom/model");
    assert.equal(run.mcpConnectionId, mcp.id);
    assert.equal(JSON.stringify(run).includes("mcp-runtime-secret"), false);
    assert.equal(JSON.stringify(run).includes("provider-runtime-secret"), false);
  } finally {
    store.close();
  }
});
