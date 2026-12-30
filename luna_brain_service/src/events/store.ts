import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AgentEventAttributeValue,
  AgentEventKind,
  AgentEventPolicyRecord,
  AgentEventRecord,
  AgentEventSeverity,
  AgentEventStatus,
} from "./types.js";

function optional(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

export class AgentEventStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_event_policies (
        kind TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL,
        min_severity TEXT NOT NULL,
        disposition TEXT NOT NULL,
        aggregate_window_ms INTEGER NOT NULL,
        debounce_ms INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_events (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        source TEXT NOT NULL,
        dedupe_key TEXT NOT NULL,
        aggregate_key TEXT,
        objective_id TEXT,
        severity TEXT NOT NULL,
        summary TEXT NOT NULL,
        attributes_json TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        first_received_at TEXT NOT NULL,
        last_received_at TEXT NOT NULL,
        occurrence_count INTEGER NOT NULL,
        delivery_count INTEGER NOT NULL,
        trigger_candidate INTEGER NOT NULL,
        suppressed_reason TEXT,
        status TEXT NOT NULL,
        UNIQUE(source, dedupe_key)
      );
      CREATE INDEX IF NOT EXISTS idx_agent_events_status_received
        ON agent_events(status, last_received_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_events_aggregate
        ON agent_events(source, kind, aggregate_key, objective_id, last_received_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_events_candidate
        ON agent_events(trigger_candidate, status, last_received_at DESC);
    `);
  }

  createEvent(record: AgentEventRecord): void {
    this.db
      .prepare(`
        INSERT INTO agent_events (
          id,kind,source,dedupe_key,aggregate_key,objective_id,severity,summary,
          attributes_json,occurred_at,first_received_at,last_received_at,
          occurrence_count,delivery_count,trigger_candidate,suppressed_reason,status
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `)
      .run(
        record.id,
        record.kind,
        record.source,
        record.dedupeKey,
        record.aggregateKey ?? null,
        record.objectiveId ?? null,
        record.severity,
        record.summary,
        JSON.stringify(record.attributes),
        record.occurredAt,
        record.firstReceivedAt,
        record.lastReceivedAt,
        record.occurrenceCount,
        record.deliveryCount,
        record.triggerCandidate ? 1 : 0,
        record.suppressedReason ?? null,
        record.status,
      );
  }

  getEvent(id: string): AgentEventRecord | undefined {
    const row = this.db.prepare("SELECT * FROM agent_events WHERE id=?").get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.eventRow(row) : undefined;
  }

  getByDedupe(source: string, dedupeKey: string): AgentEventRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM agent_events WHERE source=? AND dedupe_key=? LIMIT 1")
      .get(source, dedupeKey) as Record<string, unknown> | undefined;
    return row ? this.eventRow(row) : undefined;
  }

  listEvents(limit = 100, status?: AgentEventStatus): AgentEventRecord[] {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const rows = status
      ? (this.db
          .prepare("SELECT * FROM agent_events WHERE status=? ORDER BY last_received_at DESC LIMIT ?")
          .all(status, safeLimit) as Record<string, unknown>[])
      : (this.db
          .prepare("SELECT * FROM agent_events ORDER BY last_received_at DESC LIMIT ?")
          .all(safeLimit) as Record<string, unknown>[]);
    return rows.map((row) => this.eventRow(row));
  }

  touchDuplicate(id: string, receivedAt: string): AgentEventRecord {
    const result = this.db
      .prepare(`
        UPDATE agent_events
        SET delivery_count=delivery_count+1,last_received_at=?
        WHERE id=?
      `)
      .run(receivedAt, id);
    if (Number(result.changes) !== 1) throw new Error(`Unknown Agent event: ${id}`);
    return this.getEvent(id)!;
  }

  findAggregate(
    source: string,
    kind: AgentEventKind,
    objectiveId: string | undefined,
    aggregateKey: string,
    since: string,
  ): AgentEventRecord | undefined {
    const row = this.db
      .prepare(`
        SELECT * FROM agent_events
        WHERE source=? AND kind=? AND COALESCE(objective_id,'')=? AND aggregate_key=?
          AND status='pending' AND last_received_at>=?
        ORDER BY last_received_at DESC LIMIT 1
      `)
      .get(source, kind, objectiveId ?? "", aggregateKey, since) as Record<string, unknown> | undefined;
    return row ? this.eventRow(row) : undefined;
  }

  aggregateEvent(
    id: string,
    patch: {
      severity: AgentEventSeverity;
      summary: string;
      attributes: Record<string, AgentEventAttributeValue>;
      occurredAt: string;
      receivedAt: string;
      triggerCandidate: boolean;
    },
  ): AgentEventRecord {
    const current = this.getEvent(id);
    if (!current) throw new Error(`Unknown Agent event: ${id}`);
    const result = this.db
      .prepare(`
        UPDATE agent_events SET
          severity=?, summary=?, attributes_json=?, occurred_at=?, last_received_at=?,
          occurrence_count=occurrence_count+1, delivery_count=delivery_count+1,
          trigger_candidate=?
        WHERE id=?
      `)
      .run(
        patch.severity,
        patch.summary,
        JSON.stringify(patch.attributes),
        patch.occurredAt,
        patch.receivedAt,
        current.triggerCandidate || patch.triggerCandidate ? 1 : 0,
        id,
      );
    if (Number(result.changes) !== 1) throw new Error(`Unknown Agent event: ${id}`);
    return this.getEvent(id)!;
  }

  findRecentTriggerCandidate(
    source: string,
    kind: AgentEventKind,
    objectiveId: string | undefined,
    aggregateKey: string | undefined,
    since: string,
  ): AgentEventRecord | undefined {
    const row = this.db
      .prepare(`
        SELECT * FROM agent_events
        WHERE source=? AND kind=? AND COALESCE(objective_id,'')=? AND COALESCE(aggregate_key,'')=?
          AND status='pending' AND trigger_candidate=1 AND last_received_at>=?
        ORDER BY last_received_at DESC LIMIT 1
      `)
      .get(source, kind, objectiveId ?? "", aggregateKey ?? "", since) as
      | Record<string, unknown>
      | undefined;
    return row ? this.eventRow(row) : undefined;
  }

  resolveEvent(id: string, status: "consumed" | "ignored"): AgentEventRecord {
    const result = this.db.prepare("UPDATE agent_events SET status=? WHERE id=?").run(status, id);
    if (Number(result.changes) !== 1) throw new Error(`Unknown Agent event: ${id}`);
    return this.getEvent(id)!;
  }

  getPolicy(kind: AgentEventKind): AgentEventPolicyRecord | undefined {
    const row = this.db.prepare("SELECT * FROM agent_event_policies WHERE kind=?").get(kind) as
      | Record<string, unknown>
      | undefined;
    return row ? this.policyRow(row) : undefined;
  }

  listPolicies(): AgentEventPolicyRecord[] {
    return (
      this.db.prepare("SELECT * FROM agent_event_policies ORDER BY kind").all() as Record<string, unknown>[]
    ).map((row) => this.policyRow(row));
  }

  putPolicy(record: AgentEventPolicyRecord): void {
    this.db
      .prepare(`
        INSERT INTO agent_event_policies (
          kind,enabled,min_severity,disposition,aggregate_window_ms,debounce_ms,updated_at
        ) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(kind) DO UPDATE SET
          enabled=excluded.enabled,
          min_severity=excluded.min_severity,
          disposition=excluded.disposition,
          aggregate_window_ms=excluded.aggregate_window_ms,
          debounce_ms=excluded.debounce_ms,
          updated_at=excluded.updated_at
      `)
      .run(
        record.kind,
        record.enabled ? 1 : 0,
        record.minSeverity,
        record.disposition,
        record.aggregateWindowMs,
        record.debounceMs,
        record.updatedAt,
      );
  }

  private eventRow(row: Record<string, unknown>): AgentEventRecord {
    return {
      id: String(row.id),
      kind: String(row.kind) as AgentEventKind,
      source: String(row.source),
      dedupeKey: String(row.dedupe_key),
      ...(optional(row.aggregate_key) ? { aggregateKey: String(row.aggregate_key) } : {}),
      ...(optional(row.objective_id) ? { objectiveId: String(row.objective_id) } : {}),
      severity: String(row.severity) as AgentEventSeverity,
      summary: String(row.summary),
      attributes: JSON.parse(String(row.attributes_json)) as Record<string, AgentEventAttributeValue>,
      occurredAt: String(row.occurred_at),
      firstReceivedAt: String(row.first_received_at),
      lastReceivedAt: String(row.last_received_at),
      occurrenceCount: Number(row.occurrence_count),
      deliveryCount: Number(row.delivery_count),
      triggerCandidate: Number(row.trigger_candidate) === 1,
      ...(optional(row.suppressed_reason) ? { suppressedReason: String(row.suppressed_reason) } : {}),
      status: String(row.status) as AgentEventStatus,
    };
  }

  private policyRow(row: Record<string, unknown>): AgentEventPolicyRecord {
    return {
      kind: String(row.kind) as AgentEventKind,
      enabled: Number(row.enabled) === 1,
      minSeverity: String(row.min_severity) as AgentEventSeverity,
      disposition: String(row.disposition) as AgentEventPolicyRecord["disposition"],
      aggregateWindowMs: Number(row.aggregate_window_ms),
      debounceMs: Number(row.debounce_ms),
      updatedAt: String(row.updated_at),
    };
  }

  close(): void {
    this.db.close();
  }
}
