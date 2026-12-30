import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  ToolCallId,
  LlmAdapter,
  type GenerateOptions,
  type StreamChunk,
} from "@deepseek-ai/dsh-llm";
import { DshBrainRuntime } from "../harness/dsh/runtime.js";
import { registerAgentTools } from "../harness/dsh/tool-adapter.js";
import { McpConnectionClient } from "./computer-client.js";
import { McpToolSource } from "./tool-source.js";

async function createTestComputer(): Promise<{
  client: McpConnectionClient;
  close: () => Promise<void>;
  calls: string[];
}> {
  const calls: string[] = [];
  const server = new Server(
    { name: "test-computer", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "workspace_read",
        description: "Read one safe Workspace value.",
        inputSchema: {
          type: "object" as const,
          properties: { path: { type: "string" } },
          required: ["path"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
      },
      {
        name: "dangerous_host",
        description: "A tool the run policy must not expose.",
        inputSchema: {
          type: "object" as const,
          properties: {},
          additionalProperties: false,
        },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    calls.push(request.params.name);
    if (request.params.name === "workspace_read") {
      return {
        content: [
          {
            type: "text" as const,
            text: `READ_OK:${String(request.params.arguments?.path ?? "")}`,
          },
        ],
      };
    }
    return {
      content: [{ type: "text" as const, text: "DENIED_IN_TEST_SERVER" }],
      isError: true,
    };
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = await McpConnectionClient.connectTransport(clientTransport);

  return {
    client,
    calls,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

class WorkspaceReadAdapter extends LlmAdapter {
  calls = 0;

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls += 1;
    const hasResult = options.messages.some((message) =>
      message.content.some((block) => block.type === "tool-result"),
    );

    if (!hasResult) {
      const id = ToolCallId("mcp-workspace-read-1");
      const args = JSON.stringify({ path: "README.md" });
      yield { type: "block-start", index: 0, blockType: "tool-call" };
      yield {
        type: "tool-call-delta",
        index: 0,
        id,
        name: "workspace_read",
        argumentsDelta: args,
      };
      yield {
        type: "block-end",
        index: 0,
        block: {
          type: "tool-call",
          id,
          name: "workspace_read",
          arguments: args,
        },
      };
      yield { type: "finish", reason: { kind: "tool-calls" } };
      return;
    }

    const text = "MCP_BRIDGE_OK";
    yield { type: "block-start", index: 0, blockType: "text" };
    yield { type: "text-delta", index: 0, text };
    yield { type: "block-end", index: 0, block: { type: "text", text } };
    yield { type: "finish", reason: { kind: "stop" } };
  }
}

test("McpConnectionClient lists and calls tools over an MCP transport", async () => {
  const computer = await createTestComputer();
  try {
    const tools = await computer.client.listTools();
    assert.deepEqual(
      tools.map((tool) => tool.name),
      ["workspace_read", "dangerous_host"],
    );

    const result = (await computer.client.callTool("workspace_read", {
      path: "README.md",
    })) as { content?: Array<{ type: string; text?: string }> };
    assert.equal(result.content?.[0]?.text, "READ_OK:README.md");
    assert.deepEqual(computer.calls, ["workspace_read"]);
  } finally {
    await computer.close();
  }
});

test("DSH sees only allowlisted MCP tools and executes through MCP", async () => {
  const computer = await createTestComputer();
  const adapter = new WorkspaceReadAdapter();
  let registered: string[] = [];
  const runtime = new DshBrainRuntime({
    adapter,
    providerRoute: "luna-test",
    defaultModel: "synthetic",
    async sessionSetup(agentCtx) {
      const tools = await new McpToolSource(
        computer.client,
        new Set(["workspace_read"]),
      ).listTools();
      registered = registerAgentTools(agentCtx, tools);
    },
  });

  try {
    const session = await runtime.createSession({
      externalTargetId: "workspace-test",
    });
    assert.deepEqual(registered, ["workspace_read"]);

    const events = [];
    for await (const event of runtime.runTurn({
      sessionId: session.id,
      runId: "run-mcp",
      input: "Read the workspace through MCP.",
    })) {
      events.push(event);
    }

    assert.equal(adapter.calls, 2);
    assert.deepEqual(computer.calls, ["workspace_read"]);
    assert.ok(
      events.some(
        (event) => event.type === "model.delta" && event.text === "MCP_BRIDGE_OK",
      ),
    );
    assert.ok(
      !events.some(
        (event) => event.type === "tool.started" && event.name === "dangerous_host",
      ),
    );
  } finally {
    await runtime.dispose();
    await computer.close();
  }
});

test("MCP bridge hook can fail closed before a real tools/call dispatch", async () => {
  const computer = await createTestComputer();
  const adapter = new WorkspaceReadAdapter();
  const runtime = new DshBrainRuntime({
    adapter,
    providerRoute: "mcp-test",
    defaultModel: "synthetic",
    async sessionSetup(agentCtx) {
      const tools = await new McpToolSource(
        computer.client,
        new Set(["workspace_read"]),
        {
          beforeCall() {
            throw new Error("tool budget exhausted");
          },
        },
      ).listTools();
      registerAgentTools(agentCtx, tools);
    },
  });

  try {
    const session = await runtime.createSession({ externalTargetId: "generic-mcp" });
    for await (const _event of runtime.runTurn({
      sessionId: session.id,
      runId: "run-pre-dispatch-deny",
      input: "Attempt the tool once.",
    })) {
      // Drain the real DSH loop; the synthetic adapter completes after the tool error.
    }
    assert.deepEqual(computer.calls, []);
    assert.equal(adapter.calls, 2);
  } finally {
    await runtime.dispose();
    await computer.close();
  }
});
