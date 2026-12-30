import type { AgentRunBudget, AgentRunRecord } from "../agentrun/types.js";

export interface ChatSessionRecord {
  id: string;
  title: string;
  harness?: string;
  objectiveId?: string;
  mcpConnectionId?: string;
  allowedTools: string[];
  providerConnectionId: string;
  model?: string;
  createdAt: string;
  updatedAt: string;
}

export type ChatMessageRole = "user" | "assistant" | "system";

export interface ChatMessageRecord {
  id: string;
  sessionId: string;
  role: ChatMessageRole;
  content: string;
  runId?: string;
  createdAt: string;
}

export interface CreateChatSessionInput {
  title?: string;
  harness?: string;
  objectiveId?: string;
  mcpConnectionId?: string;
  allowedTools?: string[];
  providerConnectionId: string;
  model?: string;
}

export interface ChatTurnInput {
  message: string;
  providerConnectionId?: string;
  model?: string;
  policy?: string;
  budget?: Partial<AgentRunBudget>;
}

export interface ChatTurnStarted {
  session: ChatSessionRecord;
  userMessage: ChatMessageRecord;
  run: AgentRunRecord;
}
