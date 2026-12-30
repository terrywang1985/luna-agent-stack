import type { AgentRunContextSnapshot, ExternalContextRef } from "../agentrun/types.js";

export type ObjectiveOwnership = "brain" | "external";
export type ObjectiveStatus = "active" | "paused" | "completed" | "closed";
export type ObjectiveTaskStatus = "pending" | "active" | "blocked" | "completed" | "cancelled";

export interface ObjectiveRecord {
  id: string;
  ownership: ObjectiveOwnership;
  title: string;
  description?: string;
  status: ObjectiveStatus;
  priority?: string;
  externalRef?: ExternalContextRef;
  defaultMcpConnectionId?: string;
  /** Last time display/cache fields were refreshed from an external source. */
  externalCacheUpdatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ObjectiveTaskRecord {
  id: string;
  objectiveId: string;
  title: string;
  status: ObjectiveTaskStatus;
  result?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ObjectiveCheckpointRecord {
  id: string;
  objectiveId: string;
  summary: string;
  decisions: string[];
  completed: string[];
  nextSteps: string[];
  createdAt: string;
}

export interface ExternalObjectiveContext {
  /** Current authoritative external data transformed into Brain-generic context. */
  context: AgentRunContextSnapshot;
  /** Optional display cache refresh; never treated as external source of truth. */
  display?: {
    title?: string;
    description?: string;
    status?: ObjectiveStatus;
    priority?: string;
  };
}

/**
 * Optional integration contract. Implementations belong in Brain connectors or
 * Glue packages, not in the external system's core repository.
 */
export interface ObjectiveConnector {
  readonly connector: string;
  loadContext(objective: ObjectiveRecord): Promise<ExternalObjectiveContext>;
  writeBackRunResult?(
    objective: ObjectiveRecord,
    result: { summary: string; runId: string },
  ): Promise<void>;
}
