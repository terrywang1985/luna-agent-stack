import assert from "node:assert/strict";
import test from "node:test";
import type {
  BrainEvent,
  BrainRuntime,
  BrainSession,
  BrainSessionSpec,
  BrainTurnRequest,
} from "../contracts/brain-runtime.js";
import { HarnessRegistry } from "../harness/registry.js";
import type { HarnessCreateOptions, HarnessFactory } from "../harness/types.js";
import type { ProviderClient, ProviderEvent, ProviderRequest } from "../provider/types.js";
import { AgentRunCoordinator } from "./coordinator.js";
import { AgentRunStore } from "./store.js";

class NoopProvider implements ProviderClient {
  async *stream(_request: ProviderRequest): AsyncIterable<ProviderEvent> {
    throw new Error("fake harness should not call the provider directly in this test");
  }
}

class FakeRuntime implements BrainRuntime {
  readonly implementation = "fake";
  readonly ready = true;
  private readonly sessions = new Map<string, BrainSession>();

  async createSession(spec: BrainSessionSpec): Promise<BrainSession> {
    const session = {
      id: `fake-session-${crypto.randomUUID()}`,
      externalTargetId: spec.externalTargetId,
      harness: this.implementation,
      createdAt: new Date().toISOString(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  async resumeSession(sessionId: string, spec?: BrainSessionSpec): Promise<BrainSession> {
    const existing = this.sessions.get(sessionId);
    if (existing) return existing;
    const session = {
      id: sessionId,
      externalTargetId: spec?.externalTargetId ?? "resumed",
      harness: this.implementation,
      createdAt: new Date().toISOString(),
    };
    this.sessions.set(sessionId, session);
    return session;
  }

  async *runTurn(request: BrainTurnRequest): AsyncIterable<BrainEvent> {
    const runId = request.runId ?? `fake-run-${crypto.randomUUID()}`;
    yield { type: "run.started", runId, sessionId: request.sessionId };
    yield { type: "model.delta", text: "FAKE_HARNESS_OK" };
    yield { type: "run.finished", runId, reason: "completed" };
  }

  async cancel(_runId: string): Promise<void> {}

  async disposeSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  async dispose(): Promise<void> {}
}

class FakeHarnessFactory implements HarnessFactory {
  readonly id = "fake";
  readonly capabilities = {
    persistentSession: true,
    toolCalling: false,
    cancellation: true,
    compaction: false,
    backgroundRun: true,
    reasoningEvents: false,
  } as const;

  creates = 0;

  create(options: HarnessCreateOptions): BrainRuntime {
    this.creates += 1;
    assert.equal(options.providerId, "fake-provider");
    assert.equal(options.model, "fake-model");
    assert.deepEqual(options.tools, []);
    return new FakeRuntime();
  }
}

async function waitForTerminal(store: AgentRunStore, runId: string): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    const run = store.getRun(runId);
    if (run && ["completed", "failed", "cancelled"].includes(run.status)) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("AgentRun did not reach a terminal state");
}

test("AgentRunCoordinator executes through a non-DSH HarnessFactory", async () => {
  const store = new AgentRunStore(":memory:");
  const factory = new FakeHarnessFactory();
  const harnesses = new HarnessRegistry().register(factory, { default: true });
  const coordinator = new AgentRunCoordinator({
    store,
    harnesses,
    createProvider() {
      return new NoopProvider();
    },
  });

  try {
    coordinator.start({
      runId: "run-fake-harness",
      sessionId: "session-fake-harness",
      provider: {
        provider: "fake-provider",
        mode: "byok",
        model: "fake-model",
        baseUrl: "https://provider.invalid/v1",
        accessToken: "opaque",
      },
      instruction: "Return the deterministic fake harness result.",
      context: {},
      budget: {
        maxDurationMs: 30_000,
        maxToolCalls: 2,
        maxInputTokens: 1_000,
        maxOutputTokens: 1_000,
        maxCostMicros: 1_000,
      },
    });

    await waitForTerminal(store, "run-fake-harness");
    const run = store.getRun("run-fake-harness");
    const session = store.getSession("session-fake-harness");
    assert.equal(run?.status, "completed", run?.error);
    assert.equal(run?.finalText, "FAKE_HARNESS_OK");
    assert.equal(session?.harness, "fake");
    assert.ok(session?.harnessSessionId?.startsWith("fake-session-"));
    assert.equal(factory.creates, 1);
  } finally {
    await coordinator.cancelAll();
    store.close();
  }
});
