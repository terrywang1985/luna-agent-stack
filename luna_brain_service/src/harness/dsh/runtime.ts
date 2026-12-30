import { Context } from "@deepseek-ai/cordis";
import AgentRegistry, {
  type AgentHandle,
  type AgentSetup,
} from "@deepseek-ai/dsh-agent";
import AgentLoop from "@deepseek-ai/dsh-agent-loop";
import BasicCompactionEngine from "@deepseek-ai/dsh-compaction-basic";
import ToolResultPruner from "@deepseek-ai/dsh-compaction-tool-result-pruner";
import {
  createUserMessage,
  type LlmAdapter,
} from "@deepseek-ai/dsh-llm";
import LlmRuntime from "@deepseek-ai/dsh-llm";
import SessionStore, {
  SessionId,
  type SessionEvent,
} from "@deepseek-ai/dsh-session";
import JsonlSessionPersistence from "@deepseek-ai/dsh-session-persistence-jsonl";
import SessionProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import TokenMeter from "@deepseek-ai/dsh-token-meter";
import ToolRuntime from "@deepseek-ai/dsh-tools";
import type {
  BrainEvent,
  BrainRunId,
  BrainRuntime,
  BrainSession,
  BrainSessionId,
  BrainSessionSpec,
  BrainTurnRequest,
} from "../../contracts/brain-runtime.js";

const NOT_READY =
  "DSH runtime has no LLM adapter. Configure a provider bridge before enabling agent execution.";

export interface DshBrainRuntimeOptions {
  adapter?: LlmAdapter;
  providerRoute?: string;
  defaultModel?: string;
  persistenceRoot?: string;
  sessionSetup?: AgentSetup;
}

interface LiveSession {
  session: BrainSession;
  handle: AgentHandle;
}

class AsyncEventQueue<T> implements AsyncIterable<T> {
  private readonly values: T[] = [];
  private readonly waiters: Array<(value: IteratorResult<T>) => void> = [];
  private closed = false;

  push(value: T): void {
    if (this.closed) return;
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value, done: false });
      return;
    }
    this.values.push(value);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    while (this.waiters.length > 0) {
      this.waiters.shift()?.({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        const value = this.values.shift();
        if (value !== undefined) {
          return Promise.resolve({ value, done: false });
        }
        if (this.closed) {
          return Promise.resolve({ value: undefined, done: true });
        }
        return new Promise<IteratorResult<T>>((resolve) => {
          this.waiters.push(resolve);
        });
      },
    };
  }
}

const SAFE_TOOL_DETAIL_KEYS = new Set([
  "operation",
  "path",
  "cwd",
  "program",
  "service",
  "query",
  "search_type",
  "destination",
  "source",
  "label",
  "format",
]);

function safeToolDetail(raw: string): string | undefined {
  try {
    const parsed = JSON.parse(raw) as unknown;
    const parts: string[] = [];
    const visit = (value: unknown, depth = 0): void => {
      if (depth > 4 || parts.length >= 8 || !value || typeof value !== "object") return;
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (parts.length >= 8) return;
        if (SAFE_TOOL_DETAIL_KEYS.has(key) && (typeof child === "string" || typeof child === "number")) {
          const clean = String(child).replace(/\s+/g, " ").trim();
          if (clean) parts.push(`${key}=${clean.slice(0, 180)}`);
          continue;
        }
        if (typeof child === "object" && child !== null) visit(child, depth + 1);
      }
    };
    visit(parsed);
    const detail = [...new Set(parts)].join(" · ");
    return detail ? detail.slice(0, 700) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * First real DSH-backed implementation of the harness-neutral BrainRuntime.
 *
 * The server keeps this unready until a Luna/provider LLM adapter is supplied.
 * DSH types stay private to this module; callers only see BrainRuntime values.
 */
export class DshBrainRuntime implements BrainRuntime {
  readonly implementation = "dsh";
  readonly ready: boolean;

  private readonly providerRoute: string;
  private readonly defaultModel: string;
  private readonly persistenceRoot: string | undefined;
  private readonly sessionSetup: AgentSetup | undefined;
  private readonly adapter: LlmAdapter | undefined;
  private contextPromise: Promise<Context> | undefined;
  private readonly sessions = new Map<BrainSessionId, LiveSession>();
  private readonly runAgents = new Map<BrainRunId, AgentHandle["agent"]>();

  constructor(options: DshBrainRuntimeOptions = {}) {
    this.adapter = options.adapter;
    this.providerRoute = options.providerRoute ?? "luna-provider";
    this.defaultModel = options.defaultModel ?? "default";
    this.persistenceRoot = options.persistenceRoot;
    this.sessionSetup = options.sessionSetup;
    this.ready = Boolean(this.adapter);
  }

  private async context(): Promise<Context> {
    if (!this.adapter) throw new Error(NOT_READY);
    this.contextPromise ??= this.createContext(this.adapter);
    return this.contextPromise;
  }

  private async createContext(adapter: LlmAdapter): Promise<Context> {
    const ctx = new Context();
    await ctx.plugin(LlmRuntime);
    await ctx.plugin(SessionStore);
    await ctx.plugin(SessionProjectionRegistry);
    await ctx.plugin(TokenMeter);
    await ctx.plugin(SystemPrompt, { persona: "" });
    await ctx.plugin(ToolRuntime);
    await ctx.plugin(AgentRegistry);
    await ctx.plugin(AgentLoop, { agents: [] });
    await ctx.plugin(ToolResultPruner);
    await ctx.plugin(BasicCompactionEngine, {
      auto: true,
      thresholdRatio: 0.8,
      retainRatio: 0.16,
      maxTokens: 8_192,
      compactionRetries: 1,
      maxOverflowRetries: 1,
    });
    if (this.persistenceRoot) {
      await ctx.plugin(JsonlSessionPersistence, {
        root: this.persistenceRoot,
        compression: "none",
      });
    }
    ctx.llm.registerAdapter([this.providerRoute], adapter);
    return ctx;
  }

  async createSession(spec: BrainSessionSpec): Promise<BrainSession> {
    const ctx = await this.context();
    const id = SessionId(`brain-${crypto.randomUUID()}`);
    const session: BrainSession = {
      id,
      externalTargetId: spec.externalTargetId,
      harness: this.implementation,
      createdAt: new Date().toISOString(),
    };
    const handle = await ctx.agents.create({
      sessionId: id,
      agentOptions: {
        provider: spec.provider ?? this.providerRoute,
        model: spec.model ?? this.defaultModel,
      },
      ...(this.sessionSetup ? { setup: this.sessionSetup } : {}),
    });
    this.sessions.set(id, { session, handle });
    return session;
  }

  async resumeSession(
    sessionId: BrainSessionId,
    spec?: BrainSessionSpec,
  ): Promise<BrainSession> {
    const live = this.sessions.get(sessionId);
    if (live) return live.session;

    const ctx = await this.context();
    const handle = await ctx.agents.resume({
      resumeSessionId: SessionId(sessionId),
      agentOptions: {
        provider: spec?.provider ?? this.providerRoute,
        model: spec?.model ?? this.defaultModel,
      },
      ...(this.sessionSetup ? { setup: this.sessionSetup } : {}),
    });
    const session: BrainSession = {
      id: sessionId,
      externalTargetId: spec?.externalTargetId ?? "resumed-session",
      harness: this.implementation,
      createdAt: new Date().toISOString(),
    };
    this.sessions.set(sessionId, { session, handle });
    return session;
  }

  async *runTurn(request: BrainTurnRequest): AsyncIterable<BrainEvent> {
    const live = this.sessions.get(request.sessionId);
    if (!live) {
      throw new Error(`Unknown Brain session: ${request.sessionId}`);
    }
    const runId = request.runId ?? `run-${crypto.randomUUID()}`;
    const queue = new AsyncEventQueue<BrainEvent>();
    const toolNames = new Map<string, string>();
    let finished = false;
    let toolCalls = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let reasoningPulseAt = 0;

    const stop = live.handle.agent.ctx.on(
      "session/event",
      (session, event: SessionEvent) => {
        if (session.id !== live.handle.agent.id) return;
        if (event.type === "tool/call") {
          toolCalls += 1;
          const maxToolCalls = request.budget?.maxToolCalls;
          if (maxToolCalls && toolCalls > maxToolCalls) {
            live.handle.agent.cancel({ kind: "hook", reason: "max-tool-calls" });
          }
        }
        if (event.type === "assistant/chunk" && event.data.chunk.type === "usage") {
          inputTokens += event.data.chunk.usage.inputTokens;
          outputTokens += event.data.chunk.usage.outputTokens;
          const maxInputTokens = request.budget?.maxInputTokens;
          const maxOutputTokens = request.budget?.maxOutputTokens;
          if (maxInputTokens && inputTokens > maxInputTokens) {
            live.handle.agent.cancel({ kind: "hook", reason: "max-input-tokens" });
          }
          if (maxOutputTokens && outputTokens > maxOutputTokens) {
            live.handle.agent.cancel({ kind: "hook", reason: "max-output-tokens" });
          }
        }
        if (event.type === "assistant/chunk" && event.data.chunk.type === "reasoning-delta") {
          const now = Date.now();
          if (reasoningPulseAt === 0 || now - reasoningPulseAt >= 3_000) {
            reasoningPulseAt = now;
            queue.push({ type: "model.reasoning" });
          }
        }
        this.projectEvent(runId, event, queue, toolNames);
        if (event.type === "turn/end") {
          finished = true;
          queue.close();
        }
      },
    );

    this.runAgents.set(runId, live.handle.agent);
    queue.push({ type: "run.started", runId, sessionId: request.sessionId });

    let timeout: ReturnType<typeof setTimeout> | undefined;
    const maxDurationMs = request.budget?.maxDurationMs;
    if (maxDurationMs && maxDurationMs > 0) {
      timeout = setTimeout(() => {
        live.handle.agent.cancel({ kind: "hook", reason: "max-duration" });
      }, maxDurationMs);
      timeout.unref?.();
    }

    try {
      live.handle.agent.followup(
        createUserMessage({
          content: [{ type: "text", text: request.input }],
          source: { kind: "user" },
        }),
      );

      for await (const event of queue) {
        yield event;
      }

      // If a listener path closed unexpectedly, still wait for DSH's owned
      // quiescence boundary before the run is forgotten.
      await live.handle.agent.whenIdle();
      if (!finished) {
        yield { type: "run.finished", runId, reason: "idle" };
      }
    } catch (error) {
      yield {
        type: "run.failed",
        runId,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      if (timeout) clearTimeout(timeout);
      stop();
      this.runAgents.delete(runId);
    }
  }

  private projectEvent(
    runId: BrainRunId,
    event: SessionEvent,
    queue: AsyncEventQueue<BrainEvent>,
    toolNames: Map<string, string>,
  ): void {
    switch (event.type) {
      case "assistant/chunk": {
        const chunk = event.data.chunk;
        if (chunk.type === "text-delta") {
          queue.push({ type: "model.delta", text: chunk.text });
        } else if (chunk.type === "usage") {
          queue.push({
            type: "usage",
            inputTokens: chunk.usage.inputTokens,
            outputTokens: chunk.usage.outputTokens,
          });
        }
        return;
      }
      case "tool/call": {
        const callId = String(event.data.callId);
        toolNames.set(callId, event.data.name);
        const detail = safeToolDetail(event.data.arguments);
        queue.push({
          type: "tool.started",
          name: event.data.name,
          callId,
          ...(detail ? { detail } : {}),
        });
        return;
      }
      case "tool/result": {
        const callId = String(event.data.message.source.callId);
        const result = event.data.message.content.find((item) => item.type === "tool-result");
        const ok = !result?.isError;
        const error = result?.isError
          ? result.content
              .filter((item) => item.type === "text")
              .map((item) => (item.type === "text" ? item.text : ""))
              .join("\n")
              .trim()
              .slice(0, 1200)
          : "";
        queue.push({
          type: "tool.finished",
          name: toolNames.get(callId) ?? "unknown",
          callId,
          ok,
          ...(error ? { error } : {}),
        });
        return;
      }
      case "compaction/start": {
        queue.push({
          type: "context.compaction",
          compactionId: String(event.data.compactionId),
          phase: "started",
          detail: "上下文接近模型窗口上限，正在压缩较早历史。",
        });
        return;
      }
      case "compaction/prune": {
        queue.push({
          type: "context.compaction",
          phase: "pruned",
          shadowedTokens: event.data.shadowedTokenCount,
          detail: `已先修剪过大的工具输出，释放约 ${event.data.shadowedTokenCount} tokens。`,
        });
        return;
      }
      case "compaction/summary": {
        queue.push({
          type: "context.compaction",
          compactionId: String(event.data.compactionId),
          phase: "summarized",
          shadowedTokens: event.data.shadowedTokenCount,
          model: event.data.model,
          detail: `已将较早历史摘要为检查点，替换约 ${event.data.shadowedTokenCount} tokens。`,
        });
        return;
      }
      case "compaction/end": {
        queue.push({
          type: "context.compaction",
          compactionId: String(event.data.compactionId),
          phase: event.data.error ? "failed" : "completed",
          ...(event.data.error
            ? { detail: `上下文压缩失败：${event.data.error}` }
            : { detail: "上下文压缩完成，继续当前任务。" }),
        });
        return;
      }
      case "turn/end": {
        const reason = event.data.reason;
        if (reason.kind === "error") {
          const detail = [
            reason.error.message,
            reason.error.status ? `HTTP ${reason.error.status}` : "",
            reason.error.code && reason.error.code !== "UNKNOWN" ? reason.error.code : "",
          ]
            .filter(Boolean)
            .join(" · ");
          queue.push({
            type: "run.failed",
            runId,
            error: detail || "model provider request failed",
          });
          return;
        }
        if (reason.kind === "aborted") {
          const cancelReason = reason.reason;
          const projectedReason =
            cancelReason.kind === "hook" ? cancelReason.reason : cancelReason.kind;
          queue.push({
            type: "run.finished",
            runId,
            reason: projectedReason,
          });
          return;
        }
        queue.push({
          type: "run.finished",
          runId,
          reason: reason.kind,
        });
        return;
      }
      default:
        return;
    }
  }

  async cancel(runId: BrainRunId): Promise<void> {
    const agent = this.runAgents.get(runId);
    if (!agent) return;
    agent.cancel({ kind: "user" });
    await agent.whenIdle();
  }

  async disposeSession(sessionId: BrainSessionId): Promise<void> {
    const live = this.sessions.get(sessionId);
    if (!live) return;
    this.sessions.delete(sessionId);
    await live.handle.dispose();
  }

  async dispose(): Promise<void> {
    const sessions = [...this.sessions.keys()];
    for (const id of sessions) {
      await this.disposeSession(id);
    }
    if (this.contextPromise) {
      const ctx = await this.contextPromise;
      await ctx.fiber.dispose();
      this.contextPromise = undefined;
    }
  }
}
