import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { SecretBox } from "./crypto.js";
import { BrainPortalStore } from "./store.js";

test("BrainPortalStore isolates provider/chat/session state by integration user", () => {
  const store = new BrainPortalStore(":memory:", new SecretBox(randomBytes(32)));
  try {
    store.upsertUser({
      userRef: "user-1",
      tenantRef: "tenant-1",
      displayName: "One",
      mcp: { name: "Luna Cloud", endpoint: "https://workspace.example/mcp" },
      providers: [],
    });
    store.upsertUser({
      userRef: "user-2",
      tenantRef: "tenant-2",
      displayName: "Two",
      mcp: { name: "Luna Cloud", endpoint: "https://workspace.example/mcp" },
      providers: [],
    });
    store.setMcpConnection("user-1", "mcp-1");
    store.putProviderBinding({
      userRef: "user-1",
      provider: "openrouter",
      name: "OpenRouter",
      brainConnectionId: "provider-1",
      baseUrl: "https://workspace.example/api/openrouter/v1",
      defaultModel: "openrouter/auto",
      proxyToken: "luna1.secret-scoped-token",
      expiresAt: "2099-01-01T00:00:00.000Z",
      updatedAt: "2026-08-26T00:00:00.000Z",
    });
    assert.equal(store.getProviderBinding("user-1", "openrouter")?.proxyToken, "luna1.secret-scoped-token");
    assert.equal(store.getProviderBinding("user-2", "openrouter"), undefined);

    store.putObjectiveBinding({
      userRef: "user-1",
      goalId: "goal-1",
      brainObjectiveId: "objective-1",
      title: "Goal One",
      updatedAt: "2026-08-26T00:00:00.000Z",
    });
    assert.equal(store.getObjectiveBinding("user-1", "goal-1")?.brainObjectiveId, "objective-1");
    assert.equal(store.getObjectiveBinding("user-2", "goal-1"), undefined);

    store.putChat({
      userRef: "user-1",
      brainSessionId: "chat-1",
      title: "My chat",
      provider: "openrouter",
      model: "openrouter/auto",
      goalId: "goal-1",
      objectiveId: "objective-1",
      createdAt: "2026-08-26T00:00:00.000Z",
      updatedAt: "2026-08-26T00:00:00.000Z",
    });
    assert.equal(store.getChat("user-1", "chat-1")?.title, "My chat");
    assert.equal(store.getChat("user-1", "chat-1")?.goalId, "goal-1");
    assert.equal(store.getChat("user-1", "chat-1")?.objectiveId, "objective-1");
    assert.equal(store.getChat("user-2", "chat-1"), undefined);

    store.createLaunch("launch-secret", "user-1", "2099-01-01T00:00:00.000Z");
    assert.equal(store.consumeLaunch("launch-secret"), "user-1");
    assert.equal(store.consumeLaunch("launch-secret"), undefined);

    store.createWebSession("browser-secret", "user-1", "csrf-1", "2099-01-01T00:00:00.000Z");
    assert.equal(store.getWebSession("browser-secret")?.csrf, "csrf-1");
  } finally {
    store.close();
  }
});
