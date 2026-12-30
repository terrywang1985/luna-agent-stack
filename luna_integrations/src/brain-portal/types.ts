export interface PortalProviderGrant {
  id: string;
  name: string;
  baseUrl: string;
  proxyToken: string;
  defaultModel: string;
  expiresAt: string;
}

export type BrainPortalUiMode = "workbench" | "embedded";

export interface BrainPortalProductProfile {
  id: string;
  name: string;
  agentLabel: string;
  uiMode: BrainPortalUiMode;
  mcpLabel: string;
  returnUrl: string;
  authLaunchUrl: string;
  providerSettingsUrl: string;
  providerQuickUrl: string;
  harness?: string;
  features: {
    goals: boolean;
    files: boolean;
  };
  allowedTools: string[];
  welcomeTitle: string;
  welcomeText: string;
  suggestions: string[];
}

export interface PortalBrainLaunchInput {
  userRef: string;
  tenantRef: string;
  displayName?: string;
  email?: string;
  mcp: {
    name: string;
    endpoint: string;
    bearerToken?: string;
    oauthClientId?: string;
  };
  providers: PortalProviderGrant[];
}

export interface IntegrationUser {
  userRef: string;
  tenantRef: string;
  displayName?: string;
  email?: string;
  mcpConnectionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderBinding {
  userRef: string;
  provider: string;
  name: string;
  brainConnectionId: string;
  baseUrl: string;
  defaultModel: string;
  proxyToken: string;
  expiresAt: string;
  updatedAt: string;
}

export interface WebSession {
  userRef: string;
  csrf: string;
  expiresAt: string;
}

export interface ChatBinding {
  userRef: string;
  brainSessionId: string;
  title: string;
  provider: string;
  model: string;
  goalId?: string;
  objectiveId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ObjectiveBinding {
  userRef: string;
  goalId: string;
  brainObjectiveId: string;
  title: string;
  updatedAt: string;
}

export interface WorkspaceGoalOption {
  id: string;
  title: string;
  status: string;
  priority?: string;
}

export interface BrainObjective {
  id: string;
  ownership: "brain" | "external";
  title: string;
  status: string;
  externalRef?: { connector: string; kind: string; id: string };
  defaultMcpConnectionId?: string;
}

export interface BrainConnection {
  id: string;
  kind: "mcp" | "provider";
  name: string;
  status: "ready" | "authorizing" | "error" | "disabled";
  lastError?: string;
  endpoint?: string;
  authType?: string;
  provider?: string;
  baseUrl?: string;
  defaultModel?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BrainChatSession {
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

export interface BrainChatMessage {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system";
  content: string;
  runId?: string;
  createdAt: string;
}

export interface BrainRun {
  id: string;
  sessionId: string;
  status: "queued" | "running" | "stopping" | "completed" | "failed" | "cancelled";
  model: string;
  finalText?: string;
  stopReason?: string;
  error?: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    reasoningTokens?: number;
    cacheReadTokens?: number;
    costMicros?: number;
    toolCalls?: number;
  };
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface BrainRunEvent {
  seq: number;
  createdAt: string;
  type: "run.started" | "provider.waiting" | "model.reasoning" | "model.tool_building" | "model.delta" | "tool.started" | "tool.finished" | "usage" | "run.finished" | "run.failed";
  text?: string;
  name?: string;
  callId?: string;
  ok?: boolean;
  reason?: string;
  error?: string;
  inputTokens?: number;
  outputTokens?: number;
  costMicros?: number;
}

export interface ModelOption {
  id: string;
  name: string;
  free?: boolean;
  contextLength?: number;
}
