import assert from "node:assert/strict";
import test from "node:test";
import { OpenAICompatibleProvider } from "./openai-compatible.js";
import type { ProviderEvent } from "./types.js";

function sse(...frames: string[]): Response {
  return new Response(frames.map((frame) => `data: ${frame}\n\n`).join(""), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

test("OpenAICompatibleProvider streams tool deltas, usage/cost, and terminal reason", async () => {
  let sentBody: Record<string, unknown> | undefined;
  let sentAuth = "";
  const provider = new OpenAICompatibleProvider({
    baseUrl: "https://provider.example/v1/",
    accessToken: "delegated-run-token",
    fetchImpl: async (_url, init) => {
      sentAuth = new Headers(init?.headers).get("authorization") ?? "";
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return sse(
        JSON.stringify({
          choices: [
            {
              delta: {
                reasoning_details: [
                  { type: "reasoning.text", text: "Checking the workspace first." },
                ],
              },
              finish_reason: null,
            },
          ],
        }),
        JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_1",
                    function: { name: "workspace_read", arguments: '{"path":' },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        }),
        JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, function: { arguments: '"README.md"}' } },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
        }),
        JSON.stringify({
          choices: [],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 12,
            prompt_tokens_details: { cached_tokens: 20 },
            completion_tokens_details: { reasoning_tokens: 3 },
            cost: 0.000123,
          },
        }),
        "[DONE]",
      );
    },
  });

  const events: ProviderEvent[] = [];
  for await (const event of provider.stream({
    model: "example/model",
    messages: [{ role: "user", content: "read it" }],
    tools: [
      {
        name: "workspace_read",
        description: "read",
        parameters: { type: "object", properties: { path: { type: "string" } } },
      },
    ],
    maxTokens: 128,
  })) {
    events.push(event);
  }

  assert.equal(sentAuth, "Bearer delegated-run-token");
  assert.equal(sentBody?.model, "example/model");
  assert.equal(sentBody?.stream, true);
  assert.deepEqual(events.find((event) => event.type === "reasoning.delta"), {
    type: "reasoning.delta",
    text: "Checking the workspace first.",
  });
  assert.deepEqual(
    events.filter((event) => event.type === "tool.delta"),
    [
      {
        type: "tool.delta",
        callIndex: 0,
        id: "call_1",
        name: "workspace_read",
        argumentsDelta: '{"path":',
      },
      {
        type: "tool.delta",
        callIndex: 0,
        argumentsDelta: '"README.md"}',
      },
    ],
  );
  assert.deepEqual(events.find((event) => event.type === "usage"), {
    type: "usage",
    usage: {
      inputTokens: 80,
      outputTokens: 12,
      cacheReadTokens: 20,
      reasoningTokens: 3,
      costMicros: 123,
    },
  });
  assert.deepEqual(events.at(-1), { type: "finish", reason: "tool_calls" });
});

test("OpenAICompatibleProvider retries one upstream idle timeout before any semantic output", async () => {
  let calls = 0;
  const provider = new OpenAICompatibleProvider({
    baseUrl: "https://provider.example/v1",
    accessToken: "delegated-run-token",
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return sse(JSON.stringify({ error: { message: "Upstream idle timeout exceeded" } }));
      }
      return sse(
        JSON.stringify({
          choices: [{ delta: { content: "recovered" }, finish_reason: "stop" }],
        }),
        "[DONE]",
      );
    },
  });

  const events: ProviderEvent[] = [];
  for await (const event of provider.stream({
    model: "example/model",
    messages: [{ role: "user", content: "continue" }],
  })) {
    events.push(event);
  }

  assert.equal(calls, 2);
  assert.deepEqual(events, [
    { type: "text.delta", text: "recovered" },
    { type: "finish", reason: "stop" },
  ]);
});

test("OpenAICompatibleProvider does not retry an idle timeout after emitting output", async () => {
  let calls = 0;
  const provider = new OpenAICompatibleProvider({
    baseUrl: "https://provider.example/v1",
    accessToken: "delegated-run-token",
    fetchImpl: async () => {
      calls += 1;
      return sse(
        JSON.stringify({
          choices: [{ delta: { content: "partial" }, finish_reason: null }],
        }),
        JSON.stringify({ error: { message: "Upstream idle timeout exceeded" } }),
      );
    },
  });

  const events: ProviderEvent[] = [];
  await assert.rejects(
    async () => {
      for await (const event of provider.stream({
        model: "example/model",
        messages: [{ role: "user", content: "continue" }],
      })) {
        events.push(event);
      }
    },
    /Upstream idle timeout exceeded/,
  );

  assert.equal(calls, 1);
  assert.deepEqual(events, [{ type: "text.delta", text: "partial" }]);
});

test("OpenAICompatibleProvider resolves model context metadata for DSH compaction", async () => {
  let calls = 0;
  const provider = new OpenAICompatibleProvider({
    baseUrl: "https://provider.example/v1",
    accessToken: "delegated-run-token",
    fetchImpl: async (url) => {
      calls += 1;
      assert.match(String(url), /\/models$/);
      return Response.json({
        data: [
          {
            id: "deepseek/deepseek-v4.1-flash",
            name: "DeepSeek V4.1 Flash",
            context_length: 1_048_576,
            top_provider: { max_completion_tokens: 65_536 },
          },
        ],
      });
    },
  });

  assert.deepEqual(await provider.resolveModelInfo("deepseek/deepseek-v4.1-flash"), {
    id: "deepseek/deepseek-v4.1-flash",
    name: "DeepSeek V4.1 Flash",
    contextWindow: 1_048_576,
    maxTokens: 65_536,
  });
  assert.equal(await provider.resolveModelInfo("missing/model"), undefined);
  assert.equal(calls, 1);
});
