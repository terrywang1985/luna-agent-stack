import assert from "node:assert/strict";
import test from "node:test";
import { ChatStore } from "./store.js";

test("ChatStore persists long-lived session/message history independently from model context", () => {
  const store = new ChatStore(":memory:");
  try {
    const now = "2026-08-26T00:00:00.000Z";
    store.createSession({
      id: "chat-1",
      title: "Luna Brain",
      mcpConnectionId: "mcp-1",
      allowedTools: ["cloud.control"],
      providerConnectionId: "provider-1",
      model: "openrouter/auto",
      createdAt: now,
      updatedAt: now,
    });
    store.createMessage({
      id: "message-1",
      sessionId: "chat-1",
      role: "user",
      content: "Continue the Brain UI.",
      runId: "run-1",
      createdAt: now,
    });
    store.createMessage({
      id: "message-2",
      sessionId: "chat-1",
      role: "assistant",
      content: "Working on it.",
      runId: "run-1",
      createdAt: "2026-08-26T00:00:01.000Z",
    });

    assert.equal(store.getSession("chat-1")?.providerConnectionId, "provider-1");
    const migrated = store.updateSessionHarness("chat-1", "dsh-agentroom");
    assert.equal(migrated.harness, "dsh-agentroom");
    assert.deepEqual(store.messages("chat-1").map((message) => message.role), [
      "user",
      "assistant",
    ]);
    assert.equal(store.hasAssistantForRun("run-1"), true);
    assert.deepEqual(store.pendingRunIds("chat-1"), []);
  } finally {
    store.close();
  }
});
