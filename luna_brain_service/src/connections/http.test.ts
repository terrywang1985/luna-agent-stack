import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import type { AddressInfo } from "node:net";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { AgentRunRequest } from "../agentrun/launcher.js";
import type { AgentRunRecord } from "../agentrun/types.js";
import { createBrainServer, type RunController } from "../server.js";
import { ConnectionSecretBox } from "./crypto.js";
import { ConnectionManager, type McpAuthFunction } from "./manager.js";
import { ConnectionStore } from "./store.js";

const runRecord: AgentRunRecord = {
  id: "run-unused",
  sessionId: "session-unused",
  status: "queued",
  provider: "unused",
  providerMode: "byok",
  model: "unused",
  allowedTools: [],
  budget: {
    maxDurationMs: 1000,
    maxToolCalls: 1,
    maxInputTokens: 1,
    maxOutputTokens: 1,
    maxCostMicros: 0,
  },
  usage: {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    reasoningTokens: 0,
    costMicros: 0,
    toolCalls: 0,
  },
  instruction: "unused",
  createdAt: "2026-08-26T00:00:00.000Z",
  updatedAt: "2026-08-26T00:00:00.000Z",
};

const runs: RunController = {
  async start(_request: AgentRunRequest) {
    return runRecord;
  },
  get() {
    return undefined;
  },
  list() {
    return [];
  },
  async cancel() {
    return runRecord;
  },
};

function fakeOAuth(): McpAuthFunction {
  return (async (provider: OAuthClientProvider, options: { authorizationCode?: string }) => {
    if (options.authorizationCode) {
      await provider.saveTokens({
        access_token: "oauth-api-access-secret",
        token_type: "Bearer",
        refresh_token: "oauth-api-refresh-secret",
      });
      return "AUTHORIZED" as const;
    }
    if ((await provider.tokens())?.access_token) return "AUTHORIZED" as const;
    await provider.saveCodeVerifier("api-pkce-secret");
    const state = await provider.state?.();
    await provider.redirectToAuthorization(
      new URL(`https://auth.example.test/authorize?state=${encodeURIComponent(String(state))}`),
    );
    return "REDIRECT" as const;
  }) as McpAuthFunction;
}

test("Connection HTTP API never returns secrets and OAuth callback is state-protected rather than control-token protected", async () => {
  const store = new ConnectionStore(":memory:", new ConnectionSecretBox(Buffer.alloc(32, 17)));
  const manager = new ConnectionManager(store, "https://brain.example.test", fakeOAuth());
  const server = createBrainServer({
    config: {
      host: "127.0.0.1",
      port: 0,
      brainControlToken: "brain-secret",
      publicBaseUrl: "https://brain.example.test",
      connectionEncryptionKey: Buffer.alloc(32, 17).toString("base64url"),
      objectiveConnectorModules: [],
      dataDir: "/tmp/test",
      dbPath: ":memory:",
      dshPersistenceRoot: "/tmp/test/dsh",
    },
    runs,
    connections: manager,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${address.port}`;
  const headers = {
    authorization: "Bearer brain-secret",
    "content-type": "application/json",
  };

  try {
    const providerResponse = await fetch(`${origin}/v1/connections/provider`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Provider",
        provider: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        authType: "api_key",
        defaultModel: "openrouter/auto",
        apiKey: "provider-http-secret",
      }),
    });
    assert.equal(providerResponse.status, 201);
    const providerText = await providerResponse.text();
    assert.equal(providerText.includes("provider-http-secret"), false);

    const mcpResponse = await fetch(`${origin}/v1/connections/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "OAuth MCP",
        endpoint: "https://mcp.example.test/mcp",
        authType: "oauth",
      }),
    });
    assert.equal(mcpResponse.status, 201);
    const mcpBody = JSON.parse(await mcpResponse.text()) as { connection: { id: string } };

    const startResponse = await fetch(
      `${origin}/v1/connections/${encodeURIComponent(mcpBody.connection.id)}/oauth/start`,
      { method: "POST", headers },
    );
    assert.equal(startResponse.status, 200);
    const startText = await startResponse.text();
    assert.equal(startText.includes("api-pkce-secret"), false);
    const start = JSON.parse(startText) as { authorizationUrl: string };
    const state = new URL(start.authorizationUrl).searchParams.get("state");
    assert.ok(state);

    // Browser callback deliberately has no Brain control Authorization header.
    const callback = await fetch(
      `${origin}/v1/oauth/mcp/callback?code=oauth-code&state=${encodeURIComponent(state!)}`,
    );
    assert.equal(callback.status, 200);
    const callbackText = await callback.text();
    assert.equal(callbackText.includes("oauth-api-access-secret"), false);
    assert.equal(callbackText.includes("oauth-api-refresh-secret"), false);

    const replay = await fetch(
      `${origin}/v1/oauth/mcp/callback?code=oauth-code&state=${encodeURIComponent(state!)}`,
    );
    assert.equal(replay.status, 400);
  } finally {
    server.close();
    await once(server, "close");
    store.close();
  }
});
