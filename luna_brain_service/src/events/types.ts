export const AGENT_EVENT_KINDS = [
  "build.completed",
  "build.failed",
  "test.completed",
  "test.failed",
  "process.exited",
  "timer.due",
  "webhook.received",
  "manual.requested",
] as const;

export type AgentEventKind = (typeof AGENT_EVENT_KINDS)[number];
export type AgentEventSeverity = "info" | "attention" | "critical";
export type AgentEventStatus = "pending" | "consumed" | "ignored";
export type AgentEventDisposition = "record_only" | "candidate";
export type AgentEventIngestOutcome = "created" | "duplicate" | "aggregated";

export type AgentEventAttributeValue = string | number | boolean | null;

export interface AgentEventRecord {
  id: string;
  kind: AgentEventKind;
  source: string;
  dedupeKey: string;
  aggregateKey?: string;
  objectiveId?: string;
  severity: AgentEventSeverity;
  summary: string;
  attributes: Record<string, AgentEventAttributeValue>;
  occurredAt: string;
  firstReceivedAt: string;
  lastReceivedAt: string;
  occurrenceCount: number;
  deliveryCount: number;
  triggerCandidate: boolean;
  suppressedReason?: string;
  status: AgentEventStatus;
}

export interface IngestAgentEventInput {
  kind: AgentEventKind;
  source: string;
  dedupeKey: string;
  aggregateKey?: string;
  objectiveId?: string;
  severity?: AgentEventSeverity;
  summary: string;
  attributes?: Record<string, AgentEventAttributeValue>;
  occurredAt?: string;
}

export interface AgentEventIngestResult {
  outcome: AgentEventIngestOutcome;
  event: AgentEventRecord;
}

export interface AgentEventPolicyRecord {
  kind: AgentEventKind;
  enabled: boolean;
  minSeverity: AgentEventSeverity;
  disposition: AgentEventDisposition;
  aggregateWindowMs: number;
  debounceMs: number;
  updatedAt: string;
}

export interface PutAgentEventPolicyInput {
  enabled?: boolean;
  minSeverity?: AgentEventSeverity;
  disposition?: AgentEventDisposition;
  aggregateWindowMs?: number;
  debounceMs?: number;
}
