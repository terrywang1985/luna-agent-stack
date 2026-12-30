import type { AgentRunContextSnapshot, AgentRunRecord } from "../agentrun/types.js";
import type { AgentRunStarter } from "../agentrun/launcher.js";
import type { AgentRunService } from "../agentrun/service.js";
import type { BrainMemoryManager } from "../memory/manager.js";
import { enrichContextWithMemory } from "../memory/context.js";
import type { ObjectiveManager } from "../objectives/manager.js";
import { ChatStore } from "./store.js";
import type {
  ChatMessageRecord,
  ChatSessionRecord,
  ChatTurnInput,
  ChatTurnStarted,
  CreateChatSessionInput,
} from "./types.js";

function nowIso(): string {
  return new Date().toISOString();
}

function defaultBudget() {
  return {
    // Product chat is user-stoppable, so these are emergency runaway guards,
    // not normal task limits. Long coding/setup runs should finish naturally.
    maxDurationMs: 86_400_000,
    maxToolCalls: 10_000,
    maxInputTokens: 50_000_000,
    maxOutputTokens: 5_000_000,
    // 0 means no Brain-side BYOK cost ceiling. Managed-provider accounting
    // remains fail-closed at the provider/credit boundary.
    maxCostMicros: 0,
  };
}

function titleFromMessage(message: string): string {
  const clean = message.trim().replace(/\s+/g, " ");
  return clean.length > 48 ? `${clean.slice(0, 45)}...` : clean || "New chat";
}

function friendlyRunFailure(run: AgentRunRecord): string {
  const detail = (run.error ?? run.stopReason ?? "unknown error").trim();
  const lower = detail.toLowerCase();
  if (lower.includes("not available in your region")) {
    return `当前模型 ${run.model} 在 Luna 服务器所在区域不可用。请切换模型后重试。`;
  }
  if (lower.includes("rate limit") || lower.includes("http 429")) {
    return `模型服务暂时限流（${run.model}）。请稍后重试，或切换模型。`;
  }
  if (lower.includes("insufficient") && lower.includes("credit") || lower.includes("http 402")) {
    return `模型服务余额不足（${run.model}）。请检查 Provider 余额，或切换模型。`;
  }
  if (lower.includes("unauthorized") || lower.includes("invalid api key") || lower.includes("http 401")) {
    return `模型服务鉴权失败（${run.model}）。请检查对应 Provider 的 API Key。`;
  }
  if (lower.includes("output-token budget")) {
    return "这轮任务生成量超过了当前运行预算，Luna 已安全停止。你可以直接继续，Luna 会基于已有上下文接着完成。";
  }
  if (lower.includes("max-duration") || lower.includes("duration budget")) {
    return "这轮任务达到最长运行时间，Luna 已安全停止。你可以直接继续，Luna 会基于已有上下文接着完成。";
  }
  if (lower.includes("max-tool-calls") || lower.includes("tool-call budget")) {
    return "这轮任务达到工具调用上限，Luna 已安全停止。你可以直接继续，Luna 会基于已有上下文接着完成。";
  }
  if (lower.includes("max-input-tokens") || lower.includes("input-token budget")) {
    return "这轮任务达到输入上下文预算，Luna 已安全停止。建议继续当前对话，让 Luna 从已有结果接着完成。";
  }
  const concise = detail.length > 600 ? `${detail.slice(0, 597)}...` : detail;
  return `本轮运行失败：${concise}`;
}

function continuitySummary(messages: ChatMessageRecord[]): string {
  const recent = messages.slice(-12);
  const lines = recent.map((message) => {
    const role = message.role === "assistant" ? "Assistant" : message.role === "user" ? "User" : "System";
    const content = message.content.trim().replace(/\s+/g, " ");
    return `${role}: ${content.length > 1600 ? `${content.slice(0, 1597)}...` : content}`;
  });
  while (lines.join("\n").length > 8000 && lines.length > 2) lines.shift();
  return lines.join("\n");
}

export class ChatManager {
  constructor(
    private readonly store: ChatStore,
    private readonly runs: AgentRunService,
    private readonly runStarter: AgentRunStarter,
    private readonly objectives: ObjectiveManager,
    private readonly memory: BrainMemoryManager,
  ) {}

  createSession(input: CreateChatSessionInput): ChatSessionRecord {
    const providerConnectionId = input.providerConnectionId.trim();
    if (!providerConnectionId) throw new Error("Chat providerConnectionId is required");
    const createdAt = nowIso();
    const record: ChatSessionRecord = {
      id: `chat-${crypto.randomUUID()}`,
      title: input.title?.trim() || "New chat",
      ...(input.harness?.trim() ? { harness: input.harness.trim() } : {}),
      ...(input.objectiveId?.trim() ? { objectiveId: input.objectiveId.trim() } : {}),
      ...(input.mcpConnectionId?.trim()
        ? { mcpConnectionId: input.mcpConnectionId.trim() }
        : {}),
      allowedTools: [...new Set(input.allowedTools ?? [])].filter(Boolean).sort(),
      providerConnectionId,
      ...(input.model?.trim() ? { model: input.model.trim() } : {}),
      createdAt,
      updatedAt: createdAt,
    };
    if (record.mcpConnectionId && !record.allowedTools.length) {
      throw new Error("Chat with MCP requires an explicit allowedTools list");
    }
    this.store.createSession(record);
    return record;
  }

  getSession(id: string): ChatSessionRecord | undefined {
    return this.store.getSession(id);
  }

  listSessions(limit?: number): ChatSessionRecord[] {
    return this.store.listSessions(limit);
  }

  renameSession(sessionId: string, title: string): ChatSessionRecord {
    this.requireSession(sessionId);
    return this.store.updateSessionTitle(sessionId, title);
  }

  setSessionHarness(sessionId: string, harness: string): ChatSessionRecord {
    this.requireSession(sessionId);
    return this.store.updateSessionHarness(sessionId, harness);
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.requireSession(sessionId);
    await this.syncTerminalRuns(sessionId);
    for (const runId of this.store.pendingRunIds(sessionId)) {
      const run = this.runs.get(runId);
      if (run && !["completed", "failed", "cancelled"].includes(run.status)) {
        throw new Error("Stop the active Chat run before deleting this conversation");
      }
    }
    this.memory.deleteSessionData(sessionId);
    if (!this.store.deleteSession(sessionId)) throw new Error(`Unknown Chat session: ${sessionId}`);
  }

  async messages(sessionId: string): Promise<ChatMessageRecord[]> {
    this.requireSession(sessionId);
    await this.syncTerminalRuns(sessionId);
    return this.store.messages(sessionId);
  }

  async turn(sessionId: string, input: ChatTurnInput): Promise<ChatTurnStarted> {
    await this.syncTerminalRuns(sessionId);
    let session = this.requireSession(sessionId);
    const message = input.message.trim();
    if (!message) throw new Error("Chat message is required");
    const requestedProviderConnectionId = input.providerConnectionId?.trim();
    const requestedModel = input.model?.trim();
    if (requestedProviderConnectionId) {
      if (
        requestedProviderConnectionId !== session.providerConnectionId ||
        (requestedModel ?? session.model) !== session.model
      ) {
        session = this.store.updateSessionProvider(
          sessionId,
          requestedProviderConnectionId,
          requestedModel ?? session.model,
        );
      }
    } else if (requestedModel && requestedModel !== session.model) {
      session = this.store.updateSessionModel(sessionId, requestedModel);
    }
    const budget = { ...defaultBudget(), ...(input.budget ?? {}) };
    const runId = `chat-run-${crypto.randomUUID()}`;
    const userMessage: ChatMessageRecord = {
      id: `chat-message-${crypto.randomUUID()}`,
      sessionId,
      role: "user",
      content: message,
      runId,
      createdAt: nowIso(),
    };
    this.store.createMessage(userMessage);
    if (session.title === "New chat") {
      session = this.store.updateSessionTitle(sessionId, titleFromMessage(message), userMessage.createdAt);
    }

    let run: AgentRunRecord;
    if (session.objectiveId) {
      run = await this.objectives.startRun(session.objectiveId, {
        runId,
        sessionId,
        ...(session.harness ? { harness: session.harness } : {}),
        ...(session.mcpConnectionId
          ? {
              mcp: {
                connectionId: session.mcpConnectionId,
                allowedTools: session.allowedTools,
              },
            }
          : {}),
        provider: {
          connectionId: session.providerConnectionId,
          ...(session.model ? { model: session.model } : {}),
        },
        instruction: message,
        ...(input.policy?.trim() ? { policy: input.policy.trim() } : {}),
        budget,
      });
    } else {
      const summary = this.memory.getSessionSummary(sessionId);
      let context: AgentRunContextSnapshot = summary
        ? {
            continuity: {
              summary: summary.summary,
              decisions: summary.decisions,
              nextSteps: summary.openLoops,
            },
          }
        : {};
      context = await enrichContextWithMemory(context, this.memory.provider, {
        query: message,
        subjects: [{ scope: "session", ownerId: sessionId }],
        limit: 8,
      });
      run = await this.runStarter.start({
        runId,
        sessionId,
        ...(session.harness ? { harness: session.harness } : {}),
        ...(session.mcpConnectionId
          ? {
              mcp: {
                connectionId: session.mcpConnectionId,
                allowedTools: session.allowedTools,
              },
            }
          : {}),
        provider: {
          connectionId: session.providerConnectionId,
          ...(session.model ? { model: session.model } : {}),
        },
        instruction: message,
        ...(input.policy?.trim() ? { policy: input.policy.trim() } : {}),
        context,
        budget,
      });
    }

    return { session, userMessage, run };
  }

  private async syncTerminalRuns(sessionId: string): Promise<void> {
    let changed = false;
    for (const runId of this.store.pendingRunIds(sessionId)) {
      if (this.store.hasAssistantForRun(runId)) continue;
      const run = this.runs.get(runId);
      if (!run || !["completed", "failed", "cancelled"].includes(run.status)) continue;
      const content =
        run.status === "failed"
          ? friendlyRunFailure(run)
          : run.status === "cancelled"
            ? "Run cancelled."
            : run.finalText?.trim() || "Run completed.";
      this.store.createMessage({
        id: `chat-message-${crypto.randomUUID()}`,
        sessionId,
        role: "assistant",
        content,
        runId,
        createdAt: run.finishedAt ?? nowIso(),
      });
      changed = true;
    }
    if (changed) this.refreshSessionContinuity(sessionId);
  }

  private refreshSessionContinuity(sessionId: string): void {
    const summary = continuitySummary(this.store.messages(sessionId, 24));
    if (!summary) return;
    const previous = this.memory.getSessionSummary(sessionId);
    this.memory.saveSessionSummary({
      sessionId,
      summary,
      decisions: previous?.decisions ?? [],
      openLoops: previous?.openLoops ?? [],
      updatedAt: nowIso(),
    });
  }

  private requireSession(id: string): ChatSessionRecord {
    const session = this.store.getSession(id);
    if (!session) throw new Error(`Unknown Chat session: ${id}`);
    return session;
  }
}
