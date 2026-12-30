import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRunRequest, AgentRunStarter } from "../agentrun/launcher.js";
import type { AgentRunRecord } from "../agentrun/types.js";
import type { AgentRunService } from "../agentrun/service.js";
import { BrainMemoryManager } from "../memory/manager.js";
import { BrainMemoryStore } from "../memory/store.js";
import type { ObjectiveManager } from "../objectives/manager.js";
import { ObjectiveStore } from "../objectives/store.js";
import { ChatManager } from "./manager.js";
import { ChatStore } from "./store.js";

function queued(request: AgentRunRequest): AgentRunRecord {
  const now = "2026-08-26T00:00:00.000Z";
  return {
    id: request.runId ?? "run-test",
    sessionId: request.sessionId ?? "session-test",
    status: "queued",
    provider: "resolved",
    providerMode: "byok",
    model: request.provider.model ?? "default-model",
    allowedTools: request.mcp?.allowedTools ?? [],
    budget: request.budget,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      reasoningTokens: 0,
      costMicros: 0,
      toolCalls: 0,
    },
    instruction: request.instruction,
    createdAt: now,
    updatedAt: now,
  };
}

test("ChatManager keeps durable history while model turns use session summary/memory and one shared Brain session", async () => {
  const chats = new ChatStore(":memory:");
  const objectives = new ObjectiveStore(":memory:");
  const memoryStore = new BrainMemoryStore(":memory:");
  const memory = new BrainMemoryManager(memoryStore, objectives);
  const captured: AgentRunRequest[] = [];
  const runRecords = new Map<string, AgentRunRecord>();
  const starter: AgentRunStarter = {
    async start(request) {
      captured.push(request);
      const run = queued(request);
      runRecords.set(run.id, run);
      return run;
    },
  };
  const runs = {
    get(runId: string) {
      return runRecords.get(runId);
    },
  } as unknown as AgentRunService;
  const objectiveManager = {
    async startRun() {
      throw new Error("objective path should not be used in this test");
    },
  } as unknown as ObjectiveManager;
  const manager = new ChatManager(chats, runs, starter, objectiveManager, memory);

  try {
    const session = manager.createSession({
      providerConnectionId: "provider-1",
      model: "openrouter/auto",
    });
    memory.saveSessionSummary({
      sessionId: session.id,
      summary: "Connection Layer and Objective dogfood are complete.",
      decisions: ["Keep Brain independent"],
      openLoops: ["Build Chat UI"],
      updatedAt: "2026-08-26T00:00:00.000Z",
    });
    await memory.remember({
      scope: "session",
      ownerId: session.id,
      kind: "decision",
      title: "Memory architecture",
      content: "Keep Brain Memory separate and federate external memory.",
      importance: 0.95,
    });

    const first = await manager.turn(session.id, {
      message: "Continue the memory architecture and Chat UI.",
    });
    assert.equal(first.session.title, "Continue the memory architecture and Chat UI.");
    assert.equal(chats.getSession(session.id)?.title, "Continue the memory architecture and Chat UI.");
    assert.equal(first.run.sessionId, session.id);
    assert.equal(captured[0]?.sessionId, session.id);
    assert.equal(
      captured[0]?.context.continuity?.summary,
      "Connection Layer and Objective dogfood are complete.",
    );
    assert.equal(captured[0]?.context.memories?.[0]?.title, "Memory architecture");

    const completed = {
      ...first.run,
      status: "completed" as const,
      finalText: "Chat foundation complete.",
      stopReason: "completed",
      finishedAt: "2026-08-26T00:00:01.000Z",
    };
    runRecords.set(first.run.id, completed);
    const messages = await manager.messages(session.id);
    assert.deepEqual(messages.map((message) => message.role), ["user", "assistant"]);
    assert.equal(messages[1]?.content, "Chat foundation complete.");
    const continuity = memory.getSessionSummary(session.id);
    assert.match(continuity?.summary ?? "", /User: Continue the memory architecture and Chat UI\./);
    assert.match(continuity?.summary ?? "", /Assistant: Chat foundation complete\./);
    assert.deepEqual(continuity?.decisions, ["Keep Brain independent"]);
    assert.deepEqual(continuity?.openLoops, ["Build Chat UI"]);

    const second = await manager.turn(session.id, {
      message: "Continue.",
      providerConnectionId: "provider-2",
      model: "z-ai/glm-5.3-flash",
    });
    assert.equal(second.run.sessionId, session.id);
    assert.equal(captured[1]?.sessionId, session.id);
    assert.equal(captured[1]?.provider.connectionId, "provider-2");
    assert.equal(captured[1]?.provider.model, "z-ai/glm-5.3-flash");
    assert.equal(chats.getSession(session.id)?.providerConnectionId, "provider-2");
    assert.equal(chats.getSession(session.id)?.model, "z-ai/glm-5.3-flash");
    assert.equal(captured[1]?.context.continuity?.summary, continuity?.summary);

    await manager.turn(session.id, { message: "Continue again without a model override." });
    assert.equal(captured[2]?.provider.connectionId, "provider-2");
    assert.equal(captured[2]?.provider.model, "z-ai/glm-5.3-flash");
    assert.equal(chats.messages(session.id).filter((message) => message.role === "user").length, 3);
  } finally {
    memoryStore.close();
    objectives.close();
    chats.close();
  }
});

test("ChatManager turns provider region failures into actionable assistant text", async () => {
  const chats = new ChatStore(":memory:");
  const objectives = new ObjectiveStore(":memory:");
  const memoryStore = new BrainMemoryStore(":memory:");
  const memory = new BrainMemoryManager(memoryStore, objectives);
  const runRecords = new Map<string, AgentRunRecord>();
  const starter: AgentRunStarter = {
    async start(request) {
      const run = queued(request);
      runRecords.set(run.id, run);
      return run;
    },
  };
  const runs = { get(runId: string) { return runRecords.get(runId); } } as unknown as AgentRunService;
  const objectiveManager = { async startRun() { throw new Error("unexpected objective path"); } } as unknown as ObjectiveManager;
  const manager = new ChatManager(chats, runs, starter, objectiveManager, memory);

  try {
    const session = manager.createSession({
      providerConnectionId: "provider-openrouter",
      model: "anthropic/claude-opus-5",
    });
    const started = await manager.turn(session.id, { message: "Continue." });
    runRecords.set(started.run.id, {
      ...started.run,
      status: "failed",
      error: 'provider HTTP 403: {"error":{"message":"This model is not available in your region.","code":403}}',
      stopReason: "runtime-error",
      finishedAt: "2026-08-27T02:52:00.000Z",
    });
    const messages = await manager.messages(session.id);
    assert.match(messages.at(-1)?.content ?? "", /当前模型 anthropic\/claude-opus-5 在 Luna 服务器所在区域不可用/);
    assert.match(messages.at(-1)?.content ?? "", /切换模型后重试/);
  } finally {
    memoryStore.close();
    objectives.close();
    chats.close();
  }
});

test("ChatManager renames and deletes durable Chat data after active runs finish", async () => {
  const chats = new ChatStore(":memory:");
  const objectives = new ObjectiveStore(":memory:");
  const memoryStore = new BrainMemoryStore(":memory:");
  const memory = new BrainMemoryManager(memoryStore, objectives);
  const runRecords = new Map<string, AgentRunRecord>();
  const starter: AgentRunStarter = {
    async start(request) {
      const run = queued(request);
      runRecords.set(run.id, run);
      return run;
    },
  };
  const runs = { get(runId: string) { return runRecords.get(runId); } } as unknown as AgentRunService;
  const objectiveManager = { async startRun() { throw new Error("unexpected objective path"); } } as unknown as ObjectiveManager;
  const manager = new ChatManager(chats, runs, starter, objectiveManager, memory);

  try {
    const session = manager.createSession({ providerConnectionId: "provider-1", model: "model-1" });
    assert.equal(manager.renameSession(session.id, "Renamed chat").title, "Renamed chat");
    memory.saveSessionSummary({
      sessionId: session.id,
      summary: "Temporary continuity",
      decisions: [],
      openLoops: [],
      updatedAt: "2026-08-27T00:00:00.000Z",
    });
    await memory.remember({
      scope: "session",
      ownerId: session.id,
      kind: "fact",
      title: "Temporary memory",
      content: "Delete this with the Chat.",
    });
    const started = await manager.turn(session.id, { message: "One turn." });
    await assert.rejects(() => manager.deleteSession(session.id), /Stop the active Chat run/);
    runRecords.set(started.run.id, {
      ...started.run,
      status: "completed",
      finalText: "Done.",
      finishedAt: "2026-08-27T00:00:01.000Z",
    });
    await manager.messages(session.id);
    await manager.deleteSession(session.id);
    assert.equal(manager.getSession(session.id), undefined);
    assert.equal(memory.getSessionSummary(session.id), undefined);
    assert.equal((await memory.recall({ subjects: [{ scope: "session", ownerId: session.id }], query: "Delete" })).length, 0);
  } finally {
    memoryStore.close();
    objectives.close();
    chats.close();
  }
});
