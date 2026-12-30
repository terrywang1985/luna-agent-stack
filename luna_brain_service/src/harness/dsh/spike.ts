import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import AgentRegistry from "@deepseek-ai/dsh-agent";
import AgentLoop from "@deepseek-ai/dsh-agent-loop";
import {
  createUserMessage,
  type LlmAdapter,
  type Message,
} from "@deepseek-ai/dsh-llm";
import LlmRuntime from "@deepseek-ai/dsh-llm";
import SessionStore, { SessionId } from "@deepseek-ai/dsh-session";
import JsonlSessionPersistence from "@deepseek-ai/dsh-session-persistence-jsonl";
import SessionProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import ToolRuntime, { defineTool } from "@deepseek-ai/dsh-tools";
import {
  CancellationProbeAdapter,
  SyntheticToolAdapter,
} from "./synthetic-adapter.js";

const PROVIDER = "luna-spike";
const MODEL = "synthetic";

async function createCoreContext(
  adapter: LlmAdapter,
  persistenceRoot?: string,
): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(LlmRuntime);
  await ctx.plugin(SessionStore);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(SystemPrompt, { persona: "" });
  await ctx.plugin(ToolRuntime);
  await ctx.plugin(AgentRegistry);
  await ctx.plugin(AgentLoop, { agents: [] });
  if (persistenceRoot) {
    await ctx.plugin(JsonlSessionPersistence, {
      root: persistenceRoot,
      compression: "none",
      writeBatchMaxDelayMs: 1,
    });
  }
  ctx.llm.registerAdapter([PROVIDER], adapter);
  return ctx;
}

function textFromLastAssistant(messages: Message[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message?.role !== "assistant") continue;
    return message.content
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join("");
  }
  return "";
}

export interface SyntheticSpikeResult {
  sessionId: string;
  assistantText: string;
  toolCalls: number;
  modelCalls: number;
  eventCount: number;
}

/**
 * Proves the published DSH core packages can execute a real multi-step agent
 * loop without any provider key or filesystem/bash capability.
 */
export async function runSyntheticToolSpike(): Promise<SyntheticSpikeResult> {
  const adapter = new SyntheticToolAdapter();
  const ctx = await createCoreContext(adapter);
  const sessionId = SessionId(`luna-spike-${crypto.randomUUID()}`);
  let toolCalls = 0;

  const handle = await ctx.agents.create({
    sessionId,
    agentOptions: { provider: PROVIDER, model: MODEL, maxTokens: 128 },
    setup(agentCtx) {
      agentCtx.tools.register(
        defineTool({
          name: "synthetic_echo",
          description: "Echo a deterministic string for Luna DSH integration testing.",
          parameters: {
            text: { type: "string", required: true },
          },
          output: {
            schema: { type: "string" },
            render: (_args, value) => [{ type: "text", text: value }],
          },
          async execute(args) {
            toolCalls += 1;
            return args.text;
          },
        }),
      );
    },
  });

  try {
    handle.agent.followup(
      createUserMessage({
        content: [{ type: "text", text: "Run the synthetic tool once." }],
        source: { kind: "user" },
      }),
    );
    await handle.agent.whenIdle();

    const messages = handle.agent.session.deriveMessages();
    return {
      sessionId,
      assistantText: textFromLastAssistant(messages),
      toolCalls,
      modelCalls: adapter.calls,
      eventCount: handle.agent.session.snapshotEvents().length,
    };
  } finally {
    await handle.dispose();
    await ctx.fiber.dispose();
  }
}

export interface ResumeSpikeResult {
  sessionId: string;
  firstEventCount: number;
  resumedEventCount: number;
  resumedAssistantText: string;
  resumedModelCalls: number;
}

/** Proves a DSH session survives runtime teardown and can be resumed. */
export async function runResumeSpike(): Promise<ResumeSpikeResult> {
  const root = await mkdtemp(join(tmpdir(), "luna-dsh-resume-"));
  const sessionId = SessionId(`luna-resume-${crypto.randomUUID()}`);
  let firstEventCount = 0;

  try {
    const firstAdapter = new SyntheticToolAdapter();
    const firstCtx = await createCoreContext(firstAdapter, root);
    const firstHandle = await firstCtx.agents.create({
      sessionId,
      meta: { cwd: "/workspace" },
      agentOptions: { provider: PROVIDER, model: MODEL, maxTokens: 128 },
      setup(agentCtx) {
        agentCtx.tools.register(
          defineTool({
            name: "synthetic_echo",
            description: "Echo a deterministic string for Luna DSH integration testing.",
            parameters: {
              text: { type: "string", required: true },
            },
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

    firstHandle.agent.followup(
      createUserMessage({
        content: [{ type: "text", text: "Persist this synthetic turn." }],
        source: { kind: "user" },
      }),
    );
    await firstHandle.agent.whenIdle();
    firstEventCount = firstHandle.agent.session.snapshotEvents().length;
    await firstHandle.dispose();
    await firstCtx.fiber.dispose();

    const resumedAdapter = new SyntheticToolAdapter();
    const resumedCtx = await createCoreContext(resumedAdapter, root);
    const resumedHandle = await resumedCtx.agents.resume({
      resumeSessionId: sessionId,
      agentOptions: { provider: PROVIDER, model: MODEL, maxTokens: 128 },
    });

    try {
      resumedHandle.agent.followup(
        createUserMessage({
          content: [{ type: "text", text: "Continue after restart." }],
          source: { kind: "user" },
        }),
      );
      await resumedHandle.agent.whenIdle();
      const messages = resumedHandle.agent.session.deriveMessages();
      return {
        sessionId,
        firstEventCount,
        resumedEventCount: resumedHandle.agent.session.snapshotEvents().length,
        resumedAssistantText: textFromLastAssistant(messages),
        resumedModelCalls: resumedAdapter.calls,
      };
    } finally {
      await resumedHandle.dispose();
      await resumedCtx.fiber.dispose();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export interface CancellationSpikeResult {
  adapterSawAbort: boolean;
  finalStatus: string;
  eventCount: number;
}

/** Proves agent.cancel() reaches the active LLM adapter AbortSignal and drains. */
export async function runCancellationSpike(): Promise<CancellationSpikeResult> {
  const adapter = new CancellationProbeAdapter();
  const ctx = await createCoreContext(adapter);
  const sessionId = SessionId(`luna-cancel-${crypto.randomUUID()}`);
  const handle = await ctx.agents.create({
    sessionId,
    agentOptions: { provider: PROVIDER, model: MODEL, maxTokens: 128 },
  });

  try {
    handle.agent.followup(
      createUserMessage({
        content: [{ type: "text", text: "Remain active until cancelled." }],
        source: { kind: "user" },
      }),
    );
    await adapter.started;
    handle.agent.cancel({ kind: "user" });
    await handle.agent.whenIdle();

    return {
      adapterSawAbort: adapter.aborted,
      finalStatus: handle.agent.status,
      eventCount: handle.agent.session.snapshotEvents().length,
    };
  } finally {
    await handle.dispose();
    await ctx.fiber.dispose();
  }
}
