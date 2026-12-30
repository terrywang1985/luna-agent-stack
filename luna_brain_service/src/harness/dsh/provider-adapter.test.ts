import assert from "node:assert/strict";
import test from "node:test";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import type { ProviderClient, ProviderRequest, ProviderUsage } from "../../provider/types.js";
import { DshProviderAdapter } from "./provider-adapter.js";

class ProbeProvider implements ProviderClient {
  request?: ProviderRequest;

  async *stream(request: ProviderRequest) {
    this.request = request;
    yield { type: "reasoning.delta" as const, text: "Inspecting available context." };
    yield {
      type: "tool.delta" as const,
      callIndex: 0,
      id: "call_probe",
      name: "workspace_read",
      argumentsDelta: '{"request":',
    };
    yield {
      type: "tool.delta" as const,
      callIndex: 0,
      argumentsDelta: '{"operation":"text","path":"README.md"}}',
    };
    yield {
      type: "usage" as const,
      usage: { inputTokens: 10, outputTokens: 5, costMicros: 7 },
    };
    yield { type: "finish" as const, reason: "tool_calls" as const };
  }
}

class AliasProbeProvider implements ProviderClient {
  request?: ProviderRequest;

  async *stream(request: ProviderRequest) {
    this.request = request;
    const name = request.tools?.[0]?.name;
    assert.ok(name);
    yield {
      type: "tool.delta" as const,
      callIndex: 0,
      id: "call_alias",
      name,
      argumentsDelta: '{}',
    };
    yield { type: "finish" as const, reason: "tool_calls" as const };
  }
}


class ModelInfoProvider implements ProviderClient {
  async resolveModelInfo(model: string) {
    return { id: model, name: "Huge Context Model", contextWindow: 1_048_576, maxTokens: 32_768 };
  }

  async *stream(_request: ProviderRequest) {
    yield { type: "finish" as const, reason: "stop" as const };
  }
}

test("DshProviderAdapter can cap discovered context window for product cost control", async () => {
  const adapter = new DshProviderAdapter({
    client: new ModelInfoProvider(),
    fallbackContextWindow: 20_000,
    maxContextWindow: 20_000,
  });
  const resolved = await adapter.resolveModel("brain-openrouter", "z-ai/glm-5.3-flash");
  assert.equal(resolved.context?.contextWindow, 20_000);
  assert.equal(resolved.defaultMaxTokens, 32_768);
});

test("DshProviderAdapter assembles provider tool deltas into DSH chunks", async () => {
  const provider = new ProbeProvider();
  const usages: ProviderUsage[] = [];
  const activities: Array<{ type: string; name?: string }> = [];
  const adapter = new DshProviderAdapter({
    client: provider,
    remainingOutputTokens: () => 321,
    maxOutputTokensPerStep: 128,
    onActivity(event) {
      activities.push(event);
    },
    onUsage(usage) {
      usages.push(usage);
    },
  });

  const chunks = [];
  for await (const chunk of adapter.stream({
    provider: "luna-provider",
    model: "example/model",
    system: "system prompt",
    messages: [
      createUserMessage({
        content: [{ type: "text", text: "read README" }],
        source: { kind: "user" },
      }),
    ],
    tools: [
      {
        name: "workspace_read",
        description: "read",
        parameters: { type: "object", properties: {} },
      },
    ],
  })) {
    chunks.push(chunk);
  }

  assert.equal(provider.request?.messages[0]?.role, "system");
  assert.equal(provider.request?.messages[1]?.role, "user");
  assert.equal(provider.request?.maxTokens, 128);
  assert.deepEqual(activities, [
    { type: "provider.waiting" },
    { type: "model.tool_building", name: "workspace_read" },
  ]);
  const reasoning = chunks.find(
    (chunk) => chunk.type === "block-end" && chunk.block.type === "reasoning",
  );
  assert.ok(reasoning && reasoning.type === "block-end" && reasoning.block.type === "reasoning");
  assert.equal(reasoning.block.text, "Inspecting available context.");
  assert.deepEqual(usages, [{ inputTokens: 10, outputTokens: 5, costMicros: 7 }]);
  const finalTool = chunks.find(
    (chunk) => chunk.type === "block-end" && chunk.block.type === "tool-call",
  );
  assert.ok(finalTool && finalTool.type === "block-end" && finalTool.block.type === "tool-call");
  assert.equal(finalTool.block.name, "workspace_read");
  assert.equal(
    finalTool.block.arguments,
    '{"request":{"operation":"text","path":"README.md"}}',
  );
  assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "tool-calls" } });
});

test("DshProviderAdapter aliases MCP tool names for OpenAI-compatible providers and restores them", async () => {
  const provider = new AliasProbeProvider();
  const adapter = new DshProviderAdapter({ client: provider });
  const chunks = [];
  for await (const chunk of adapter.stream({
    provider: "brain-deepseek",
    model: "deepseek-chat",
    messages: [
      createUserMessage({
        content: [{ type: "text", text: "read the workspace" }],
        source: { kind: "user" },
      }),
    ],
    tools: [
      {
        name: "workspace.read",
        description: "read workspace",
        parameters: { type: "object", properties: {} },
      },
    ],
  })) {
    chunks.push(chunk);
  }

  assert.equal(provider.request?.tools?.[0]?.name, "workspace_read");
  const finalTool = chunks.find(
    (chunk) => chunk.type === "block-end" && chunk.block.type === "tool-call",
  );
  assert.ok(finalTool && finalTool.type === "block-end" && finalTool.block.type === "tool-call");
  assert.equal(finalTool.block.name, "workspace.read");
});
