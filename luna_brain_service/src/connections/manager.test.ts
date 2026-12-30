import assert from "node:assert/strict";
import test from "node:test";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { ConnectionSecretBox } from "./crypto.js";
import { ConnectionManager, type McpAuthFunction } from "./manager.js";
import { ConnectionStore } from "./store.js";

function fakeOAuth(): McpAuthFunction {
  return (async (provider: OAuthClientProvider, options: { authorizationCode?: string }) => {
    if (options.authorizationCode) {
      assert.equal(options.authorizationCode, "oauth-code");
      await provider.saveTokens({
        access_token: "oauth-access-token",
        token_type: "Bearer",
        refresh_token: "oauth-refresh-token",
        expires_in: 3600,
      });
      return "AUTHORIZED" as const;
    }
    const existing = await provider.tokens();
    if (existing?.access_token) return "AUTHORIZED" as const;
    await provider.saveClientInformation?.({ client_id: "dynamic-client-1" });
    await provider.saveCodeVerifier("pkce-verifier");
    const state = await provider.state?.();
    await provider.redirectToAuthorization(
      new URL(`https://auth.example.test/authorize?state=${encodeURIComponent(String(state))}`),
    );
    return "REDIRECT" as const;
  }) as McpAuthFunction;
}

test("ConnectionManager completes standard OAuth state lifecycle and resolves reusable MCP auth", async () => {
  const store = new ConnectionStore(":memory:", new ConnectionSecretBox(Buffer.alloc(32, 9)));
  const manager = new ConnectionManager(store, "https://brain.example.test", fakeOAuth());
  try {
    const connection = manager.createMcp({
      name: "External MCP",
      endpoint: "https://mcp.example.test/mcp",
      authType: "oauth",
      scope: "mcp:tools",
    });
    const start = await manager.beginMcpOAuth(connection.id);
    assert.equal(start.authorized, false);
    assert.ok(start.authorizationUrl?.startsWith("https://auth.example.test/authorize"));
    const state = new URL(start.authorizationUrl!).searchParams.get("state");
    assert.ok(state);

    const completed = await manager.completeMcpOAuth(state!, "oauth-code");
    assert.equal(completed.status, "ready");
    const saved = store.getMcpSecret(connection.id).oauth;
    assert.equal(saved?.tokens?.access_token, "oauth-access-token");
    assert.equal(saved?.tokens?.refresh_token, "oauth-refresh-token");
    assert.equal(saved?.state, undefined);
    assert.equal(saved?.codeVerifier, undefined);

    const runtime = await manager.resolveMcpRunConnection(connection.id, ["workspace.read"]);
    assert.equal(runtime.id, connection.id);
    assert.ok(runtime.authProvider);
    assert.equal(runtime.accessToken, undefined);
  } finally {
    store.close();
  }
});

test("ConnectionManager resolves encrypted provider BYOK without exposing key in record", () => {
  const store = new ConnectionStore(":memory:", new ConnectionSecretBox(Buffer.alloc(32, 10)));
  const manager = new ConnectionManager(store, "https://brain.example.test", fakeOAuth());
  try {
    const record = manager.createProvider({
      name: "OpenRouter",
      provider: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      authType: "api_key",
      defaultModel: "openrouter/auto",
      apiKey: "sk-test-secret",
    });
    assert.equal(JSON.stringify(record).includes("sk-test-secret"), false);
    const runtime = manager.resolveProviderRunConnection(record.id, "anthropic/claude-sonnet");
    assert.equal(runtime.accessToken, "sk-test-secret");
    assert.equal(runtime.model, "anthropic/claude-sonnet");
  } finally {
    store.close();
  }
});

test("ConnectionManager resolves scoped managed provider grants as managed mode", () => {
  const store = new ConnectionStore(":memory:", new ConnectionSecretBox(Buffer.alloc(32, 11)));
  const manager = new ConnectionManager(store, "https://brain.example.test", fakeOAuth());
  try {
    const record = manager.createProvider({
      name: "Luna Free",
      provider: "luna-free",
      baseUrl: "https://workspace.example.test/api/openrouter/v1",
      authType: "managed",
      defaultModel: "free/model",
      apiKey: "fixture",
    });
    assert.equal(JSON.stringify(record).includes("fixture"), false);
    const runtime = manager.resolveProviderRunConnection(record.id);
    assert.equal(runtime.mode, "managed");
    assert.equal(runtime.managedPolicy, "external_fail_closed");
    assert.equal(runtime.accessToken, "fixture");
    assert.equal(runtime.model, "free/model");
  } finally {
    store.close();
  }
});
