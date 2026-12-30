import { AGENT_EVENT_KINDS } from "./types.js";
import type {
  AgentEventAttributeValue,
  AgentEventIngestResult,
  AgentEventKind,
  AgentEventPolicyRecord,
  AgentEventRecord,
  AgentEventSeverity,
  AgentEventStatus,
  IngestAgentEventInput,
  PutAgentEventPolicyInput,
} from "./types.js";
import { AgentEventStore } from "./store.js";

const kinds = new Set<string>(AGENT_EVENT_KINDS);
const severities = new Set<AgentEventSeverity>(["info", "attention", "critical"]);
const severityRank: Record<AgentEventSeverity, number> = { info: 0, attention: 1, critical: 2 };
const sourcePattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const attributeKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

function nowIso(): string {
  return new Date().toISOString();
}

function cleanRequired(value: string, label: string, max: number): string {
  const clean = value.trim();
  if (!clean || clean.length > max || /[\x00-\x1f]/.test(clean)) {
    throw new Error(`${label} is invalid`);
  }
  return clean;
}

function cleanOptional(value: string | undefined, label: string, max: number): string | undefined {
  if (value === undefined) return undefined;
  const clean = value.trim();
  if (!clean) return undefined;
  if (clean.length > max || /[\x00-\x1f]/.test(clean)) throw new Error(`${label} is invalid`);
  return clean;
}

function defaultSeverity(kind: AgentEventKind): AgentEventSeverity {
  if (kind.endsWith(".failed")) return "attention";
  if (kind === "process.exited" || kind === "timer.due" || kind === "webhook.received") {
    return "attention";
  }
  return "info";
}

function higherSeverity(a: AgentEventSeverity, b: AgentEventSeverity): AgentEventSeverity {
  return severityRank[a] >= severityRank[b] ? a : b;
}

function normalizeAttributes(
  value: Record<string, AgentEventAttributeValue> | undefined,
): Record<string, AgentEventAttributeValue> {
  if (!value) return {};
  const entries = Object.entries(value);
  if (entries.length > 32) throw new Error("Agent event attributes exceed 32 entries");
  const result: Record<string, AgentEventAttributeValue> = {};
  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.trim();
    if (!attributeKeyPattern.test(key)) throw new Error("Agent event attribute key is invalid");
    if (
      rawValue !== null &&
      typeof rawValue !== "string" &&
      typeof rawValue !== "number" &&
      typeof rawValue !== "boolean"
    ) {
      throw new Error(`Agent event attribute ${key} must be a scalar`);
    }
    if (typeof rawValue === "string" && rawValue.length > 512) {
      throw new Error(`Agent event attribute ${key} is too long`);
    }
    if (typeof rawValue === "number" && !Number.isFinite(rawValue)) {
      throw new Error(`Agent event attribute ${key} must be finite`);
    }
    result[key] = rawValue;
  }
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > 8192) {
    throw new Error("Agent event attributes exceed 8 KiB");
  }
  return result;
}

function normalizeOccurredAt(value: string | undefined, receivedAt: string): string {
  if (!value?.trim()) return receivedAt;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error("Agent event occurredAt must be an ISO date-time");
  if (time > Date.now() + 5 * 60_000) throw new Error("Agent event occurredAt is too far in the future");
  return new Date(time).toISOString();
}

function duration(value: number | undefined, fallback: number, label: string, max: number): number {
  const next = value ?? fallback;
  if (!Number.isInteger(next) || next < 0 || next > max) throw new Error(`${label} is invalid`);
  return next;
}

function defaultPolicy(kind: AgentEventKind): AgentEventPolicyRecord {
  return {
    kind,
    enabled: false,
    minSeverity: "critical",
    disposition: "record_only",
    aggregateWindowMs: 0,
    debounceMs: 0,
    updatedAt: "built-in",
  };
}

export class AgentEventManager {
  constructor(private readonly store: AgentEventStore) {}

  ingest(input: IngestAgentEventInput): AgentEventIngestResult {
    if (!kinds.has(input.kind)) throw new Error(`Unsupported Agent event kind: ${String(input.kind)}`);
    const kind = input.kind;
    const source = cleanRequired(input.source, "Agent event source", 64);
    if (!sourcePattern.test(source)) throw new Error("Agent event source is invalid");
    const dedupeKey = cleanRequired(input.dedupeKey, "Agent event dedupeKey", 200);
    const aggregateKey = cleanOptional(input.aggregateKey, "Agent event aggregateKey", 200);
    const objectiveId = cleanOptional(input.objectiveId, "Agent event objectiveId", 200);
    const summary = cleanRequired(input.summary, "Agent event summary", 2000);
    const severity = input.severity ?? defaultSeverity(kind);
    if (!severities.has(severity)) throw new Error("Agent event severity is invalid");
    const attributes = normalizeAttributes(input.attributes);
    const receivedAt = nowIso();
    const occurredAt = normalizeOccurredAt(input.occurredAt, receivedAt);

    const duplicate = this.store.getByDedupe(source, dedupeKey);
    if (duplicate) {
      return { outcome: "duplicate", event: this.store.touchDuplicate(duplicate.id, receivedAt) };
    }

    const policy = this.getPolicy(kind);
    const eligibleCandidate =
      policy.enabled &&
      policy.disposition === "candidate" &&
      severityRank[severity] >= severityRank[policy.minSeverity];

    if (aggregateKey && policy.aggregateWindowMs > 0) {
      const since = new Date(Date.parse(receivedAt) - policy.aggregateWindowMs).toISOString();
      const aggregate = this.store.findAggregate(source, kind, objectiveId, aggregateKey, since);
      if (aggregate) {
        return {
          outcome: "aggregated",
          event: this.store.aggregateEvent(aggregate.id, {
            severity: higherSeverity(aggregate.severity, severity),
            summary,
            attributes,
            occurredAt,
            receivedAt,
            triggerCandidate: eligibleCandidate,
          }),
        };
      }
    }

    let triggerCandidate = eligibleCandidate;
    let suppressedReason: string | undefined;
    if (triggerCandidate && policy.debounceMs > 0) {
      const since = new Date(Date.parse(receivedAt) - policy.debounceMs).toISOString();
      const recent = this.store.findRecentTriggerCandidate(
        source,
        kind,
        objectiveId,
        aggregateKey,
        since,
      );
      if (recent) {
        triggerCandidate = false;
        suppressedReason = `debounced:${recent.id}`;
      }
    }

    const record: AgentEventRecord = {
      id: `event-${crypto.randomUUID()}`,
      kind,
      source,
      dedupeKey,
      ...(aggregateKey ? { aggregateKey } : {}),
      ...(objectiveId ? { objectiveId } : {}),
      severity,
      summary,
      attributes,
      occurredAt,
      firstReceivedAt: receivedAt,
      lastReceivedAt: receivedAt,
      occurrenceCount: 1,
      deliveryCount: 1,
      triggerCandidate,
      ...(suppressedReason ? { suppressedReason } : {}),
      status: "pending",
    };
    this.store.createEvent(record);
    return { outcome: "created", event: record };
  }

  get(id: string): AgentEventRecord | undefined {
    return this.store.getEvent(id);
  }

  list(limit?: number, status?: AgentEventStatus): AgentEventRecord[] {
    return this.store.listEvents(limit, status);
  }

  resolve(id: string, status: "consumed" | "ignored"): AgentEventRecord {
    return this.store.resolveEvent(id, status);
  }

  getPolicy(kind: AgentEventKind): AgentEventPolicyRecord {
    return this.store.getPolicy(kind) ?? defaultPolicy(kind);
  }

  listPolicies(): AgentEventPolicyRecord[] {
    const persisted = new Map(this.store.listPolicies().map((policy) => [policy.kind, policy]));
    return AGENT_EVENT_KINDS.map((kind) => persisted.get(kind) ?? defaultPolicy(kind));
  }

  putPolicy(kind: AgentEventKind, input: PutAgentEventPolicyInput): AgentEventPolicyRecord {
    if (!kinds.has(kind)) throw new Error(`Unsupported Agent event kind: ${String(kind)}`);
    const current = this.getPolicy(kind);
    const minSeverity = input.minSeverity ?? current.minSeverity;
    if (!severities.has(minSeverity)) throw new Error("Agent event policy minSeverity is invalid");
    const disposition = input.disposition ?? current.disposition;
    if (disposition !== "record_only" && disposition !== "candidate") {
      throw new Error("Agent event policy disposition is invalid");
    }
    const record: AgentEventPolicyRecord = {
      kind,
      enabled: input.enabled ?? current.enabled,
      minSeverity,
      disposition,
      aggregateWindowMs: duration(
        input.aggregateWindowMs,
        current.aggregateWindowMs,
        "Agent event aggregateWindowMs",
        60 * 60_000,
      ),
      debounceMs: duration(
        input.debounceMs,
        current.debounceMs,
        "Agent event debounceMs",
        24 * 60 * 60_000,
      ),
      updatedAt: nowIso(),
    };
    this.store.putPolicy(record);
    return record;
  }
}
