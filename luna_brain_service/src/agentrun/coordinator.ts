import type { BrainEvent, BrainRuntime } from "../contracts/brain-runtime.js";
import type { HarnessRegistry } from "../harness/registry.js";
import { McpConnectionClient } from "../mcp/computer-client.js";
import { McpToolSource } from "../mcp/tool-source.js";
import { OpenAICompatibleProvider } from "../provider/openai-compatible.js";
import type { ProviderClient, ProviderUsage } from "../provider/types.js";
import { compileAgentRunContext } from "./context-compiler.js";
import { AgentRunStore } from "./store.js";
import type {
  AgentRunLaunchSpec,
  AgentRunLiveEvent,
  AgentRunRecord,
  AgentRunUsage,
  BrainSessionRecord,
  McpRunConnection,
  ProviderRunConnection,
} from "./types.js";

function nowIso(): string {
  return new Date().toISOString();
}

function emptyUsage(): AgentRunUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    reasoningTokens: 0,
    costMicros: 0,
    toolCalls: 0,
  };
}

function assertLaunchSpec(spec: AgentRunLaunchSpec): void {
  if (!spec.runId.trim()) throw new Error("runId is required");
  if (!spec.instruction.trim()) throw new Error("instruction is required");
  if (!spec.provider.provider.trim() || !spec.provider.model.trim()) {
    throw new Error("provider and model are required");
  }
  if (!spec.provider.accessToken.trim()) throw new Error("provider accessToken is required");
  if (spec.provider.mode === "managed" && spec.provider.managedPolicy !== "external_fail_closed") {
    throw new Error("provider mode=managed requires an external fail-closed cost policy");
  }
  if (spec.mcp) {
    if (!spec.mcp.id.trim() || !spec.mcp.endpoint.trim()) {
      throw new Error("MCP connection id and endpoint are required");
    }
    if (spec.mcp.accessToken && spec.mcp.authProvider) {
      throw new Error("MCP connection cannot use accessToken and authProvider simultaneously");
    }
    if (!spec.mcp.allowedTools.length || spec.mcp.allowedTools.some((tool) => !tool.trim())) {
      throw new Error("MCP allowedTools must contain at least one non-empty tool name");
    }
  }
  const { budget } = spec;
  if (
    budget.maxDurationMs < 1000 ||
    budget.maxToolCalls < 1 ||
    budget.maxInputTokens < 1 ||
    budget.maxOutputTokens < 1 ||
    budget.maxCostMicros < 0
  ) {
    throw new Error("invalid AgentRun budget");
  }
}

export interface AgentRunCoordinatorOptions {
  store: AgentRunStore;
  harnesses: HarnessRegistry;
  defaultHarness?: string;
  connectMcp?: (connection: McpRunConnection) => Promise<McpConnectionClient>;
  createProvider?: (connection: ProviderRunConnection) => ProviderClient;
  onCompleted?: (run: AgentRunRecord) => Promise<void>;
}

interface LiveRun {
  runtime: BrainRuntime;
  mcp?: McpConnectionClient;
}

export class AgentRunCoordinator {
  private readonly live = new Map<string, LiveRun>();
  private readonly eventBuffers = new Map<string, AgentRunLiveEvent[]>();
  private readonly eventSeq = new Map<string, number>();

  constructor(private readonly options: AgentRunCoordinatorOptions) {}

  private publishEvent(runId: string, event: BrainEvent): void {
    const seq = (this.eventSeq.get(runId) ?? 0) + 1;
    this.eventSeq.set(runId, seq);
    const buffer = this.eventBuffers.get(runId) ?? [];
    buffer.push({ ...event, seq, createdAt: nowIso() } as AgentRunLiveEvent);
    if (buffer.length > 512) buffer.splice(0, buffer.length - 512);
    this.eventBuffers.set(runId, buffer);
  }

  events(runId: string, afterSeq = 0, limit = 200): AgentRunLiveEvent[] {
    if (!this.options.store.getRun(runId)) throw new Error(`Unknown AgentRun: ${runId}`);
    const safeLimit = Math.max(1, Math.min(512, limit));
    return (this.eventBuffers.get(runId) ?? []).filter((event) => event.seq > afterSeq).slice(0, safeLimit);
  }

  private expireEventsLater(runId: string): void {
    const timer = setTimeout(() => {
      if (this.live.has(runId)) return;
      this.eventBuffers.delete(runId);
      this.eventSeq.delete(runId);
    }, 15 * 60_000);
    timer.unref?.();
  }

  private connectMcp(connection: McpRunConnection): Promise<McpConnectionClient> {
    if (this.options.connectMcp) return this.options.connectMcp(connection);
    return McpConnectionClient.connectHttp({
      endpoint: connection.endpoint,
      ...(connection.accessToken ? { accessToken: connection.accessToken } : {}),
      ...(connection.authProvider ? { authProvider: connection.authProvider } : {}),
      clientName: "luna-brain-agentrun",
      clientVersion: "0.1.0",
    });
  }

  private createProvider(connection: ProviderRunConnection): ProviderClient {
    if (this.options.createProvider) return this.options.createProvider(connection);
    return new OpenAICompatibleProvider({
      baseUrl: connection.baseUrl,
      accessToken: connection.accessToken,
    });
  }

  start(spec: AgentRunLaunchSpec): AgentRunRecord {
    assertLaunchSpec(spec);
    if (this.options.store.getRun(spec.runId)) throw new Error(`AgentRun already exists: ${spec.runId}`);

    const compiled = compileAgentRunContext(spec.context);
    const createdAt = nowIso();
    const sessionId = spec.sessionId?.trim() || `session-${crypto.randomUUID()}`;
    let session = this.options.store.getSession(sessionId);
    if (!session) {
      const harness = spec.harness?.trim() || this.options.defaultHarness?.trim() || this.options.harnesses.defaultId;
      this.options.harnesses.get(harness);
      session = {
        id: sessionId,
        ...(spec.mcp ? { mcpConnectionId: spec.mcp.id } : {}),
        ...(spec.provider.id ? { providerConnectionId: spec.provider.id } : {}),
        provider: spec.provider.provider,
        providerMode: spec.provider.mode,
        model: spec.provider.model,
        harness,
        createdAt,
        updatedAt: createdAt,
      } satisfies BrainSessionRecord;
      this.options.store.createSession(session);
    } else {
      if (spec.mcp && session.mcpConnectionId && session.mcpConnectionId !== spec.mcp.id) {
        throw new Error("BrainSession belongs to a different MCP connection");
      }
      if (spec.harness?.trim() && spec.harness.trim() !== session.harness) {
        throw new Error(`BrainSession already uses harness ${session.harness}`);
      }
      this.options.harnesses.get(session.harness);
    }

    const record: AgentRunRecord = {
      id: spec.runId,
      sessionId,
      ...(spec.objectiveId ? { objectiveId: spec.objectiveId } : {}),
      ...(spec.mcp ? { mcpConnectionId: spec.mcp.id } : {}),
      ...(spec.sourceRef ? { sourceRef: spec.sourceRef } : {}),
      status: "queued",
      provider: spec.provider.provider,
      providerMode: spec.provider.mode,
      model: spec.provider.model,
      allowedTools: spec.mcp ? [...new Set(spec.mcp.allowedTools)].sort() : [],
      budget: spec.budget,
      usage: emptyUsage(),
      instruction: spec.instruction,
      compiledContext: compiled.text,
      createdAt,
      updatedAt: createdAt,
    };
    this.options.store.createRun(record);

    void this.execute(spec, record).catch((error) => {
      const current = this.options.store.getRun(record.id);
      if (!current || ["completed", "failed", "cancelled"].includes(current.status)) return;
      this.options.store.updateStatus(record.id, "failed", {
        finishedAt: nowIso(),
        stopReason: "coordinator-error",
        error: error instanceof Error ? error.message : String(error),
      });
    });
    return this.options.store.getRun(record.id) ?? record;
  }

  private async execute(spec: AgentRunLaunchSpec, record: AgentRunRecord): Promise<void> {
    const mcp = spec.mcp ? await this.connectMcp(spec.mcp) : undefined;
    const store = this.options.store;
    const persistedSession = store.getSession(record.sessionId);
    if (!persistedSession) throw new Error(`Unknown Brain session: ${record.sessionId}`);
    let usage = { ...record.usage };

    const addProviderUsage = async (item: ProviderUsage): Promise<void> => {
      usage = {
        ...usage,
        inputTokens: usage.inputTokens + item.inputTokens,
        outputTokens: usage.outputTokens + item.outputTokens,
        cacheReadTokens: usage.cacheReadTokens + (item.cacheReadTokens ?? 0),
        reasoningTokens: usage.reasoningTokens + (item.reasoningTokens ?? 0),
        costMicros: usage.costMicros + (item.costMicros ?? 0),
      };
      this.options.store.updateUsage(record.id, usage);
      if (usage.inputTokens > spec.budget.maxInputTokens) throw new Error("AgentRun input-token budget exceeded");
      if (usage.outputTokens > spec.budget.maxOutputTokens) throw new Error("AgentRun output-token budget exceeded");
      if (spec.budget.maxCostMicros > 0 && usage.costMicros > spec.budget.maxCostMicros) {
        throw new Error("AgentRun provider-cost budget exceeded");
      }
    };

    const provider = this.createProvider(spec.provider);
    const tools = mcp && spec.mcp
      ? await new McpToolSource(mcp, new Set(spec.mcp.allowedTools), {
          beforeCall() {
            if (usage.toolCalls >= spec.budget.maxToolCalls) {
              throw new Error("AgentRun tool-call budget exceeded before MCP dispatch");
            }
            usage = { ...usage, toolCalls: usage.toolCalls + 1 };
            store.updateUsage(record.id, usage);
          },
        }).listTools()
      : [];
    if (mcp && spec.mcp && !tools.length) {
      throw new Error("AgentRun has no usable MCP tools after discovery/allowlist intersection");
    }
    const harness = this.options.harnesses.get(persistedSession.harness);
    const runtime = harness.create({
      provider,
      providerId: spec.provider.provider,
      model: spec.provider.model,
      tools,
      onUsage: addProviderUsage,
      onActivity: (event) => this.publishEvent(record.id, event),
      remainingOutputTokens: () => Math.max(0, spec.budget.maxOutputTokens - usage.outputTokens),
    });

    this.live.set(record.id, { runtime, ...(mcp ? { mcp } : {}) });
    this.options.store.updateStatus(record.id, "running", { startedAt: nowIso() });

    let finalText = "";
    let terminalReason = "idle";
    try {
      const runtimeSessionSpec = {
        externalTargetId: spec.mcp?.id ?? "no-mcp",
        provider: `brain-${spec.provider.provider}`,
        model: spec.provider.model,
      };
      const harnessSession = persistedSession.harnessSessionId
        ? await runtime.resumeSession(persistedSession.harnessSessionId, runtimeSessionSpec)
        : await runtime.createSession(runtimeSessionSpec);
      if (!persistedSession.harnessSessionId) {
        this.options.store.setHarnessSessionId(record.sessionId, harnessSession.id);
      }

      const input = [
        record.compiledContext ?? "",
        ...(spec.policy?.trim() ? ["# Product Policy", spec.policy.trim(), ""] : []),
        "# Run Instruction",
        spec.instruction.trim(),
        "",
        "# Execution Policy",
        "Work autonomously within the available tools and budgets, but treat budgets as hard ceilings rather than targets.",
        "For read-only exploration, status, review, or workspace-orientation requests, inspect a representative set of evidence and normally stop after about 8-12 tool calls unless the user explicitly asks for exhaustive research.",
        "Once you have enough evidence to answer, stop calling tools and synthesize the result. Reserve execution capacity for producing the final answer.",
        "Do not narrate internal plans or intermediate steps in the final response. Start directly with the useful answer and finish with a concise result summary.",
      ].join("\n\n");

      for await (const event of runtime.runTurn({
        sessionId: harnessSession.id,
        runId: record.id,
        input,
        budget: spec.budget,
      })) {
        this.publishEvent(record.id, event);
        if (event.type === "model.delta") finalText += event.text;
        // Text emitted before a tool call is working narration, not the final
        // answer. Reset it when tool execution starts so persisted Chat output
        // contains the final post-tool response instead of every "let me..."
        // preamble from intermediate model turns.
        if (event.type === "tool.started") finalText = "";
        if (event.type === "run.finished") terminalReason = event.reason;
        if (event.type === "run.failed") throw new Error(event.error);
      }

      // Terminal status is observable by Chat/AgentRun callers. Make the
      // harness trajectory durable before publishing that status so an
      // immediate next turn can cold-resume the same product session.
      await runtime.disposeSession(harnessSession.id);
      await runtime.dispose();

      const current = this.options.store.getRun(record.id);
      if (current?.status === "stopping") {
        this.options.store.updateStatus(record.id, "cancelled", {
          finishedAt: nowIso(),
          stopReason: "cancelled",
          finalText: finalText.trim(),
        });
      } else if (terminalReason !== "completed" && terminalReason !== "idle") {
        this.options.store.updateStatus(record.id, "failed", {
          finishedAt: nowIso(),
          stopReason: terminalReason,
          error: `AgentRun ended without successful completion: ${terminalReason}`,
          finalText: finalText.trim(),
        });
      } else {
        this.options.store.updateStatus(record.id, "completed", {
          finishedAt: nowIso(),
          stopReason: terminalReason,
          finalText: finalText.trim(),
        });
        if (this.options.onCompleted) {
          const completed = this.options.store.getRun(record.id);
          if (completed) {
            try {
              await this.options.onCompleted(completed);
              this.options.store.setWriteBackError(record.id);
            } catch (writeBackError) {
              this.options.store.setWriteBackError(
                record.id,
                writeBackError instanceof Error ? writeBackError.message : String(writeBackError),
              );
            }
          }
        }
      }
    } catch (error) {
      const current = this.options.store.getRun(record.id);
      const cancelled = current?.status === "stopping";
      this.options.store.updateStatus(record.id, cancelled ? "cancelled" : "failed", {
        finishedAt: nowIso(),
        stopReason: cancelled ? "cancelled" : "runtime-error",
        ...(!cancelled ? { error: error instanceof Error ? error.message : String(error) } : {}),
        finalText: finalText.trim(),
      });
    } finally {
      this.live.delete(record.id);
      this.expireEventsLater(record.id);
      await runtime.dispose();
      await mcp?.close();
    }
  }

  get(runId: string): AgentRunRecord | undefined {
    return this.options.store.getRun(runId);
  }

  list(limit = 20, mcpConnectionId?: string): AgentRunRecord[] {
    return this.options.store.listRuns(limit, mcpConnectionId);
  }

  async cancel(runId: string): Promise<AgentRunRecord> {
    const record = this.options.store.getRun(runId);
    if (!record) throw new Error(`Unknown AgentRun: ${runId}`);
    if (["completed", "failed", "cancelled"].includes(record.status)) return record;
    this.options.store.updateStatus(runId, "stopping", { stopReason: "user-cancel" });
    const live = this.live.get(runId);
    if (live) await live.runtime.cancel(runId);
    return this.options.store.getRun(runId) ?? record;
  }

  async cancelAll(): Promise<void> {
    await Promise.all(
      [...this.live.keys()].map(async (runId) => {
        try {
          await this.cancel(runId);
        } catch {
          // Best-effort process shutdown; each run keeps durable state.
        }
      }),
    );
  }
}
