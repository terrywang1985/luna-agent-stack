import assert from "node:assert/strict";
import test from "node:test";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { DshBrainRuntime } from "./runtime.js";
import {
  CancellationProbeAdapter,
  CompactionProbeAdapter,
  FailureProbeAdapter,
  SyntheticToolAdapter,
} from "./synthetic-adapter.js";

test("DshBrainRuntime projects a real DSH tool loop into BrainRuntime events", async () => {
  const adapter = new SyntheticToolAdapter();
  const runtime = new DshBrainRuntime({
    adapter,
    providerRoute: "luna-spike",
    defaultModel: "synthetic",
    sessionSetup(agentCtx) {
      agentCtx.tools.register(
        defineTool({
          name: "synthetic_echo",
          description: "Synthetic runtime contract tool.",
          parameters: { text: { type: "string", required: true } },
          output: {
            schema: { type: "string" },
            render: (_args, value) => [{ type: "text", text: value }],
          },
          async execute(args) {
            return args.text;
          },
        }),
      );
    },
  });

  try {
    const session = await runtime.createSession({ externalTargetId: "workspace-test" });
    const events = [];
    for await (const event of runtime.runTurn({
      sessionId: session.id,
      runId: "run-tool",
      input: "Use the synthetic tool.",
    })) {
      events.push(event);
    }

    assert.equal(events[0]?.type, "run.started");
    assert.ok(events.some((event) => event.type === "tool.started"));
    assert.ok(events.some((event) => event.type === "tool.finished"));
    assert.ok(events.some((event) => event.type === "model.delta" && event.text === "DSH_SYNTHETIC_OK"));
    assert.ok(events.some((event) => event.type === "usage"));
    assert.equal(events.at(-1)?.type, "run.finished");
  } finally {
    await runtime.dispose();
  }
});

test("DshBrainRuntime preserves provider failure detail from DSH turn/end", async () => {
  const runtime = new DshBrainRuntime({
    adapter: new FailureProbeAdapter(),
    providerRoute: "luna-failure",
    defaultModel: "synthetic-failure",
  });

  try {
    const session = await runtime.createSession({ externalTargetId: "workspace-test" });
    const events = [];
    for await (const event of runtime.runTurn({
      sessionId: session.id,
      runId: "run-provider-failure",
      input: "Trigger provider failure.",
    })) {
      events.push(event);
    }

    const failure = events.find((event) => event.type === "run.failed");
    assert.equal(failure?.type, "run.failed");
    if (failure?.type === "run.failed") {
      assert.match(failure.error, /not available in your region/i);
    }
  } finally {
    await runtime.dispose();
  }
});

test("DshBrainRuntime cancel(runId) reaches the DSH agent", async () => {
  const adapter = new CancellationProbeAdapter();
  const runtime = new DshBrainRuntime({
    adapter,
    providerRoute: "luna-spike",
    defaultModel: "synthetic",
  });

  try {
    const session = await runtime.createSession({ externalTargetId: "workspace-test" });
    const consume = (async () => {
      const events = [];
      for await (const event of runtime.runTurn({
        sessionId: session.id,
        runId: "run-cancel",
        input: "Wait until cancelled.",
        })) {
        events.push(event);
      }
      return events;
    })();

    await adapter.started;
    await runtime.cancel("run-cancel");
    const events = await consume;

    assert.equal(adapter.aborted, true);
    assert.ok(events.some((event) => event.type === "run.finished"));
  } finally {
    await runtime.dispose();
  }
});

test("DshBrainRuntime preserves max-duration cancellation reason", async () => {
  const adapter = new CancellationProbeAdapter();
  const runtime = new DshBrainRuntime({
    adapter,
    providerRoute: "luna-spike",
    defaultModel: "synthetic",
  });
  // Production has open sockets / requests keeping the event loop alive. The
  // runtime timeout itself is intentionally unref'd, so keep this isolated
  // test alive long enough for that timer to fire.
  const keepAlive = setInterval(() => {}, 1_000);

  try {
    const session = await runtime.createSession({ externalTargetId: "workspace-test" });
    const events = [];
    for await (const event of runtime.runTurn({
      sessionId: session.id,
      runId: "run-timeout",
      input: "Wait until the duration budget cancels this turn.",
      budget: { maxDurationMs: 25 },
    })) {
      events.push(event);
    }

    assert.equal(adapter.aborted, true);
    assert.ok(
      events.some(
        (event) => event.type === "run.finished" && event.reason === "max-duration",
      ),
    );
  } finally {
    clearInterval(keepAlive);
    await runtime.dispose();
  }
});

test("DshBrainRuntime automatically compacts long session history and exposes progress", async () => {
  const adapter = new CompactionProbeAdapter();
  const runtime = new DshBrainRuntime({
    adapter,
    providerRoute: "luna-compaction",
    defaultModel: "synthetic-small-context",
  });

  try {
    const session = await runtime.createSession({ externalTargetId: "workspace-test" });

    for await (const _event of runtime.runTurn({
      sessionId: session.id,
      runId: "run-compaction-seed",
      input: `Create enough durable history that the next turn needs compaction. ${"y".repeat(5_000)}`,
    })) {
      // Drain the seed turn.
    }

    const events = [];
    for await (const event of runtime.runTurn({
      sessionId: session.id,
      runId: "run-compaction-trigger",
      input: "Continue from the previous turn.",
    })) {
      events.push(event);
    }

    assert.ok(adapter.compactionCalls >= 1);
    assert.ok(
      events.some(
        (event) => event.type === "context.compaction" && event.phase === "summarized",
      ),
      JSON.stringify(events.filter((event) => event.type === "context.compaction")),
    );
    assert.ok(
      events.some(
        (event) => event.type === "context.compaction" && event.phase === "completed",
      ),
    );
    assert.ok(
      events.some(
        (event) => event.type === "model.delta" && event.text === "SECOND_TURN_OK",
      ),
    );
  } finally {
    await runtime.dispose();
  }
});
