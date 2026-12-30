import assert from "node:assert/strict";
import test from "node:test";
import { ConnectionSecretBox } from "./crypto.js";
import { ConnectionStore } from "./store.js";

test("ConnectionStore keeps secrets out of public connection records", () => {
  const store = new ConnectionStore(":memory:", new ConnectionSecretBox(Buffer.alloc(32, 3)));
  try {
    const now = "2026-08-26T00:00:00.000Z";
    store.createMcp(
      {
        id: "mcp-1",
        kind: "mcp",
        name: "My MCP",
        status: "ready",
        endpoint: "https://mcp.example.test/mcp",
        authType: "bearer",
        createdAt: now,
        updatedAt: now,
      },
      { bearerToken: "mcp-secret-token" },
    );
    store.createProvider(
      {
        id: "provider-1",
        kind: "provider",
        name: "My Provider",
        status: "ready",
        provider: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        authType: "api_key",
        defaultModel: "openrouter/auto",
        createdAt: now,
        updatedAt: now,
      },
      { apiKey: "provider-secret-key" },
    );

    const publicMcp = store.get("mcp-1");
    const publicProvider = store.get("provider-1");
    assert.equal(JSON.stringify(publicMcp).includes("mcp-secret-token"), false);
    assert.equal(JSON.stringify(publicProvider).includes("provider-secret-key"), false);
    assert.equal(store.getMcpSecret("mcp-1").bearerToken, "mcp-secret-token");
    assert.equal(store.getProviderSecret("provider-1").apiKey, "provider-secret-key");
  } finally {
    store.close();
  }
});

test("OAuth state lookup uses only a hash in the public table path", () => {
  const store = new ConnectionStore(":memory:", new ConnectionSecretBox(Buffer.alloc(32, 4)));
  try {
    const now = "2026-08-26T00:00:00.000Z";
    store.createMcp(
      {
        id: "mcp-oauth",
        kind: "mcp",
        name: "OAuth MCP",
        status: "authorizing",
        endpoint: "https://mcp.example.test/mcp",
        authType: "oauth",
        createdAt: now,
        updatedAt: now,
      },
      { oauth: { state: "state-secret" } },
    );
    store.setOAuthState("mcp-oauth", "state-secret");
    assert.equal(store.findMcpByOAuthState("state-secret")?.id, "mcp-oauth");
    assert.equal(store.findMcpByOAuthState("wrong-state"), undefined);
  } finally {
    store.close();
  }
});
