import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { BrainEvent } from "../contracts/brain-runtime.js";

export type AgentRunStatus =
  | "queued"
  | "running"
  | "stopping"
  | "completed"
  | "failed"
  | "cancelled";

export interface BrainSessionRecord {
  id: string;
  mcpConnectionId?: string;
  providerConnectionId?: string;
  provider: string;
  providerMode: "byok" | "managed";
  model: string;
  harness: string;
  harnessSessionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentRunBudget {
  maxDurationMs: number;
  maxToolCalls: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  maxCostMicros: number;
}

export interface AgentRunUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  reasoningTokens: number;
  costMicros: number;
  toolCalls: number;
}

export interface ExternalContextRef {
  connector: string;
  kind: string;
  id: string;
}

export interface AgentRunRecord {
  id: string;
  sessionId: string;
  objectiveId?: string;
  mcpConnectionId?: string;
  sourceRef?: ExternalContextRef;
  status: AgentRunStatus;
  provider: string;
  providerMode: "byok" | "managed";
  model: string;
  allowedTools: string[];
  budget: AgentRunBudget;
  usage: AgentRunUsage;
  instruction: string;
  compiledContext?: string;
  finalText?: string;
  stopReason?: string;
  error?: string;
  writeBackError?: string;
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ObjectiveContextSnapshot {
  id?: string;
  kind?: string;
  title: string;
  description?: string;
  status?: string;
  priority?: string;
}

export interface TaskContextSnapshot {
  id?: string;
  title: string;
  status?: string;
  result?: string;
}

export interface ContinuityContextSnapshot {
  summary: string;
  decisions?: string[];
  completed?: string[];
  nextSteps?: string[];
}

export interface DocumentContextSnapshot {
  path: string;
  title: string;
  summary?: string;
  content?: string;
  revision?: string;
}

export interface MemoryContextSnapshot {
  title: string;
  content: string;
}

/** Connector-neutral snapshot compiled into one isolated AgentRun context. */
export interface AgentRunContextSnapshot {
  objective?: ObjectiveContextSnapshot;
  continuity?: ContinuityContextSnapshot;
  tasks?: TaskContextSnapshot[];
  documents?: DocumentContextSnapshot[];
  memories?: MemoryContextSnapshot[];
  notes?: string[];
}

export interface McpRunConnection {
  id: string;
  endpoint: string;
  accessToken?: string;
  authProvider?: OAuthClientProvider;
  allowedTools: string[];
}

export interface ProviderRunConnection {
  id?: string;
  provider: string;
  mode: "byok" | "managed";
  managedPolicy?: "external_fail_closed";
  model: string;
  baseUrl: string;
  accessToken: string;
}

export type AgentRunLiveEvent = BrainEvent & {
  seq: number;
  createdAt: string;
};

/**
 * Internal execution spec. Credentials are opaque runtime inputs and are never
 * persisted in AgentRunStore. A future account/connection layer resolves saved
 * OAuth/BYOK connections into this structure.
 */
export interface AgentRunLaunchSpec {
  runId: string;
  sessionId?: string;
  harness?: string;
  objectiveId?: string;
  mcp?: McpRunConnection;
  provider: ProviderRunConnection;
  sourceRef?: ExternalContextRef;
  instruction: string;
  policy?: string;
  context: AgentRunContextSnapshot;
  budget: AgentRunBudget;
}
