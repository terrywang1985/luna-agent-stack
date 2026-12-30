export type BrainSessionId = string;
export type BrainRunId = string;

export interface BrainSessionSpec {
  externalTargetId: string;
  provider?: string;
  model?: string;
  metadata?: Record<string, string>;
}

export interface BrainSession {
  id: BrainSessionId;
  externalTargetId: string;
  harness: string;
  createdAt: string;
}

export interface BrainTurnRequest {
  sessionId: BrainSessionId;
  runId?: BrainRunId;
  input: string;
  budget?: {
    maxDurationMs?: number;
    maxToolCalls?: number;
    maxInputTokens?: number;
    maxOutputTokens?: number;
    maxCostMicros?: number;
  };
}

export type BrainEvent =
  | { type: "run.started"; runId: BrainRunId; sessionId: BrainSessionId }
  | { type: "provider.waiting" }
  | { type: "model.reasoning" }
  | { type: "model.tool_building"; name?: string }
  | { type: "model.delta"; text: string }
  | {
      type: "context.compaction";
      compactionId?: string;
      phase: "started" | "pruned" | "summarized" | "completed" | "failed";
      detail?: string;
      shadowedTokens?: number;
      model?: string;
    }
  | { type: "tool.started"; name: string; callId: string; detail?: string }
  | { type: "tool.finished"; name: string; callId: string; ok: boolean; error?: string }
  | { type: "usage"; inputTokens: number; outputTokens: number; costMicros?: number }
  | { type: "run.finished"; runId: BrainRunId; reason: string }
  | { type: "run.failed"; runId: BrainRunId; error: string };

/**
 * Product-level contract. Harness-specific types must not escape this interface.
 */
export interface BrainRuntime {
  readonly implementation: string;
  readonly ready: boolean;

  createSession(spec: BrainSessionSpec): Promise<BrainSession>;
  resumeSession(sessionId: BrainSessionId, spec?: BrainSessionSpec): Promise<BrainSession>;
  runTurn(request: BrainTurnRequest): AsyncIterable<BrainEvent>;
  cancel(runId: BrainRunId): Promise<void>;
  disposeSession(sessionId: BrainSessionId): Promise<void>;
  dispose(): Promise<void>;
}
