import assert from "node:assert/strict";
import test from "node:test";
import { DshHarnessFactory } from "../harness/dsh/factory.js";
import { HarnessRegistry } from "../harness/registry.js";
import type { McpConnectionClient } from "../mcp/computer-client.js";
import type {
  ProviderClient,
  ProviderEvent,
  ProviderRequest,
} from "../provider/types.js";
import { AgentRunCoordinator } from "./coordinator.js";
import { AgentRunStore } from "./store.js";

class TwoTurnProvider implements ProviderClient {
  calls = 0;

  async *stream(_request: ProviderRequest): AsyncIterable<ProviderEvent> {
    this.calls += 1;
    if (this.calls === 1) {
      yield {
        type: "tool.delta",
        callIndex: 0,
        id: "call_echo_1",
        name: "echo",
        argumentsDelta: '{"text":"hello"}',
      };
      yield {
        type: "usage",
        usage: { inputTokens: 20, outputTokens: 5, costMicros: 10 },
      };
      yield { type: "finish", reason: "tool_calls" };
      return;
    }

    yield { type: "text.delta", text: "AGENTRUN_OK" };
    yield {
      type: "usage",
      usage: { inputTokens: 30, outputTokens: 7, cacheReadTokens: 4, costMicros: 12 },
    };
    yield { type: "finish", reason: "stop" };
  }
}

async function waitForTerminal(store: AgentRunStore, runId: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    const run = store.getRun(runId);
    if (run && ["completed", "failed", "cancelled"].includes(run.status)) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("AgentRun did not reach a terminal state");
}

test("AgentRunCoordinator works standalone with generic provider + fresh MCP client per turn", async () => {
  const calls: string[] = [];
  const freshMcpClient = (): McpConnectionClient =>
    ({
      async listTools() {
        return [
          {
            name: "echo",
            description: "Echo text",
            inputSchema: {
              type: "object",
              properties: { text: { type: "string" } },
              required: ["text"],
              additionalProperties: false,
            },
          },
        ];
      },
      async callTool(name: string, args: Record<string, unknown>) {
        calls.push(name);
        return {
          content: [{ type: "text", text: String(args.text ?? "") }],
          structuredContent: { echoed: args.text ?? "" },
        };
      },
      async close() {},
    }) as unknown as McpConnectionClient;

  const provider = new TwoTurnProvider();
  const store = new AgentRunStore(":memory:");
  const completedRuns: string[] = [];
  const harnesses = new HarnessRegistry().register(
    new DshHarnessFactory({ persistenceRoot: "/tmp/luna-brain-coordinator-test" }),
    { default: true },
  );
  const coordinator = new AgentRunCoordinator({
    store,
    harnesses,
    async onCompleted(run) {
      completedRuns.push(run.id);
    },
    async connectMcp() {
      return freshMcpClient();
    },
    createProvider() {
      return provider;
    },
  });

  try {
    coordinator.start({
      runId: "run-standalone-1",
      sessionId: "session-standalone-1",
      objectiveId: "objective-standalone-1",
      mcp: {
        id: "mcp-generic-1",
        endpoint: "https://mcp.example.test/mcp",
        accessToken: "opaque-mcp-token",
        allowedTools: ["echo"],
      },
      provider: {
        id: "provider-generic-1",
        provider: "test-provider",
        mode: "byok",
        model: "test-model",
        baseUrl: "https://provider.example.test/v1",
        accessToken: "opaque-provider-token",
      },
      sourceRef: { connector: "example", kind: "ticket", id: "T-42" },
      instruction: "Use the available tool and complete the test.",
      context: {
        objective: { kind: "ticket", title: "Complete standalone AgentRun" },
        continuity: { summary: "No Luna-specific control plane is involved." },
      },
      budget: {
        maxDurationMs: 30_000,
        maxToolCalls: 2,
        maxInputTokens: 1000,
        maxOutputTokens: 1000,
        maxCostMicros: 1000,
      },
    });

    await waitForTerminal(store, "run-standalone-1");
    const run = store.getRun("run-standalone-1");
    assert.equal(run?.status, "completed", run?.error);
    assert.equal(run?.finalText, "AGENTRUN_OK");
    assert.equal(run?.mcpConnectionId, "mcp-generic-1");
    assert.equal(run?.sourceRef?.kind, "ticket");
    assert.deepEqual(calls, ["echo"]);
    assert.equal(provider.calls, 2);
    assert.equal(run?.usage.toolCalls, 1);
    assert.equal(run?.usage.inputTokens, 50);
    assert.equal(run?.usage.outputTokens, 12);
    assert.equal(run?.usage.cacheReadTokens, 4);
    assert.equal(run?.usage.costMicros, 22);
    assert.deepEqual(completedRuns, ["run-standalone-1"]);
    assert.equal(run?.writeBackError, undefined);
    const liveEvents = coordinator.events("run-standalone-1");
    assert.ok(liveEvents.some((event) => event.type === "tool.started"));
    assert.ok(liveEvents.some((event) => event.type === "tool.finished"));
    assert.ok(liveEvents.some((event) => event.type === "model.delta"));
    assert.ok(liveEvents.some((event) => event.type === "run.finished"));
    assert.ok(liveEvents.every((event, index) => index === 0 || event.seq > liveEvents[index - 1]!.seq));

    const firstHarnessSessionId = store.getSession("session-standalone-1")?.harnessSessionId;
    assert.ok(firstHarnessSessionId);
    coordinator.start({
      runId: "run-standalone-2",
      sessionId: "session-standalone-1",
      objectiveId: "objective-standalone-1",
      mcp: {
        id: "mcp-generic-1",
        endpoint: "https://mcp.example.test/mcp",
        accessToken: "opaque-mcp-token",
        allowedTools: ["echo"],
      },
      provider: {
        id: "provider-generic-1",
        provider: "test-provider",
        mode: "byok",
        model: "test-model",
        baseUrl: "https://provider.example.test/v1",
        accessToken: "opaque-provider-token",
      },
      instruction: "Continue the same durable Brain session.",
      context: { continuity: { summary: "Second turn in the same session." } },
      budget: {
        maxDurationMs: 30_000,
        maxToolCalls: 2,
        maxInputTokens: 1000,
        maxOutputTokens: 1000,
        maxCostMicros: 1000,
      },
    });
    await waitForTerminal(store, "run-standalone-2");
    const secondRun = store.getRun("run-standalone-2");
    assert.equal(secondRun?.status, "completed", secondRun?.error);
    assert.equal(store.getSession("session-standalone-1")?.harnessSessionId, firstHarnessSessionId);
    assert.deepEqual(completedRuns, ["run-standalone-1", "run-standalone-2"]);
    assert.equal(provider.calls, 3);
  } finally {
    await coordinator.cancelAll();
    store.close();
  }
});
