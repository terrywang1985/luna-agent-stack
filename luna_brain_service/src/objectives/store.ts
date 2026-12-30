import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ObjectiveCheckpointRecord,
  ObjectiveOwnership,
  ObjectiveRecord,
  ObjectiveStatus,
  ObjectiveTaskRecord,
  ObjectiveTaskStatus,
} from "./types.js";
import type { ExternalContextRef } from "../agentrun/types.js";

function nowIso(): string {
  return new Date().toISOString();
}

function optional(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function parseExternalRef(value: unknown): ExternalContextRef | undefined {
  const raw = optional(value);
  if (!raw) return undefined;
  return JSON.parse(raw) as ExternalContextRef;
}

function assertObjectiveShape(record: ObjectiveRecord): void {
  if (!record.id.trim() || !record.title.trim()) throw new Error("Objective id and title are required");
  if (record.ownership === "external" && !record.externalRef) {
    throw new Error("external Objective requires externalRef");
  }
  if (record.ownership === "brain" && record.externalRef) {
    throw new Error("brain-owned Objective cannot declare externalRef");
  }
}

export class ObjectiveStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS objectives (
        id TEXT PRIMARY KEY,
        ownership TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL,
        priority TEXT,
        external_ref_json TEXT,
        default_mcp_connection_id TEXT,
        external_cache_updated_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_objectives_status ON objectives(status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_objectives_ownership ON objectives(ownership, updated_at DESC);

      CREATE TABLE IF NOT EXISTS objective_tasks (
        id TEXT PRIMARY KEY,
        objective_id TEXT NOT NULL REFERENCES objectives(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        result TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_objective_tasks_objective ON objective_tasks(objective_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS objective_checkpoints (
        id TEXT PRIMARY KEY,
        objective_id TEXT NOT NULL REFERENCES objectives(id) ON DELETE CASCADE,
        summary TEXT NOT NULL,
        decisions_json TEXT NOT NULL,
        completed_json TEXT NOT NULL,
        next_steps_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_objective_checkpoints_objective ON objective_checkpoints(objective_id, created_at DESC);
    `);
  }

  createObjective(record: ObjectiveRecord): void {
    assertObjectiveShape(record);
    this.db
      .prepare(`
        INSERT INTO objectives (
          id, ownership, title, description, status, priority, external_ref_json,
          default_mcp_connection_id, external_cache_updated_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        record.id,
        record.ownership,
        record.title,
        record.description ?? null,
        record.status,
        record.priority ?? null,
        record.externalRef ? JSON.stringify(record.externalRef) : null,
        record.defaultMcpConnectionId ?? null,
        record.externalCacheUpdatedAt ?? null,
        record.createdAt,
        record.updatedAt,
      );
  }

  getObjective(id: string): ObjectiveRecord | undefined {
    const row = this.db.prepare("SELECT * FROM objectives WHERE id=?").get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToObjective(row) : undefined;
  }

  listObjectives(limit = 100, status?: ObjectiveStatus): ObjectiveRecord[] {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const rows = status
      ? (this.db
          .prepare("SELECT * FROM objectives WHERE status=? ORDER BY updated_at DESC LIMIT ?")
          .all(status, safeLimit) as Record<string, unknown>[])
      : (this.db
          .prepare("SELECT * FROM objectives ORDER BY updated_at DESC LIMIT ?")
          .all(safeLimit) as Record<string, unknown>[]);
    return rows.map((row) => this.rowToObjective(row));
  }

  updateObjective(
    id: string,
    patch: {
      title?: string;
      description?: string;
      status?: ObjectiveStatus;
      priority?: string;
      defaultMcpConnectionId?: string;
      externalCacheUpdatedAt?: string;
    },
  ): ObjectiveRecord {
    const current = this.requireObjective(id);
    const updated: ObjectiveRecord = {
      ...current,
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority.trim() } : {}),
      ...(patch.defaultMcpConnectionId !== undefined
        ? { defaultMcpConnectionId: patch.defaultMcpConnectionId.trim() }
        : {}),
      ...(patch.externalCacheUpdatedAt !== undefined
        ? { externalCacheUpdatedAt: patch.externalCacheUpdatedAt }
        : {}),
      updatedAt: nowIso(),
    };
    assertObjectiveShape(updated);
    this.db
      .prepare(`
        UPDATE objectives SET
          title=?, description=?, status=?, priority=?, default_mcp_connection_id=?,
          external_cache_updated_at=?, updated_at=?
        WHERE id=?
      `)
      .run(
        updated.title,
        updated.description ?? null,
        updated.status,
        updated.priority ?? null,
        updated.defaultMcpConnectionId ?? null,
        updated.externalCacheUpdatedAt ?? null,
        updated.updatedAt,
        id,
      );
    return updated;
  }

  createBrainTask(record: ObjectiveTaskRecord): void {
    const objective = this.requireObjective(record.objectiveId);
    if (objective.ownership !== "brain") {
      throw new Error("External Objective tasks are authoritative in the external connector; Brain cannot create a local task copy");
    }
    if (!record.id.trim() || !record.title.trim()) throw new Error("Objective task id and title are required");
    this.db
      .prepare(`
        INSERT INTO objective_tasks (id, objective_id, title, status, result, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        record.id,
        record.objectiveId,
        record.title,
        record.status,
        record.result ?? null,
        record.createdAt,
        record.updatedAt,
      );
  }

  listBrainTasks(objectiveId: string): ObjectiveTaskRecord[] {
    const objective = this.requireObjective(objectiveId);
    if (objective.ownership !== "brain") return [];
    const rows = this.db
      .prepare("SELECT * FROM objective_tasks WHERE objective_id=? ORDER BY created_at ASC")
      .all(objectiveId) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: String(row.id),
      objectiveId: String(row.objective_id),
      title: String(row.title),
      status: String(row.status) as ObjectiveTaskStatus,
      ...(optional(row.result) ? { result: String(row.result) } : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  updateBrainTask(
    taskId: string,
    patch: { title?: string; status?: ObjectiveTaskStatus; result?: string },
  ): ObjectiveTaskRecord {
    const row = this.db.prepare("SELECT * FROM objective_tasks WHERE id=?").get(taskId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new Error(`Unknown Objective task: ${taskId}`);
    const objective = this.requireObjective(String(row.objective_id));
    if (objective.ownership !== "brain") {
      throw new Error("External Objective tasks cannot be mutated in Brain storage");
    }
    const updatedAt = nowIso();
    const title = patch.title?.trim() ?? String(row.title);
    const status = patch.status ?? (String(row.status) as ObjectiveTaskStatus);
    const result = patch.result !== undefined ? patch.result.trim() : optional(row.result);
    this.db
      .prepare("UPDATE objective_tasks SET title=?, status=?, result=?, updated_at=? WHERE id=?")
      .run(title, status, result ?? null, updatedAt, taskId);
    return {
      id: taskId,
      objectiveId: String(row.objective_id),
      title,
      status,
      ...(result ? { result } : {}),
      createdAt: String(row.created_at),
      updatedAt,
    };
  }

  createBrainCheckpoint(record: ObjectiveCheckpointRecord): void {
    const objective = this.requireObjective(record.objectiveId);
    if (objective.ownership !== "brain") {
      throw new Error("External Objective checkpoints are authoritative in the external connector; Brain cannot create a local checkpoint copy");
    }
    if (!record.id.trim() || !record.summary.trim()) throw new Error("Objective checkpoint id and summary are required");
    this.db
      .prepare(`
        INSERT INTO objective_checkpoints (
          id, objective_id, summary, decisions_json, completed_json, next_steps_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        record.id,
        record.objectiveId,
        record.summary,
        JSON.stringify(record.decisions),
        JSON.stringify(record.completed),
        JSON.stringify(record.nextSteps),
        record.createdAt,
      );
  }

  latestBrainCheckpoint(objectiveId: string): ObjectiveCheckpointRecord | undefined {
    const objective = this.requireObjective(objectiveId);
    if (objective.ownership !== "brain") return undefined;
    const row = this.db
      .prepare("SELECT * FROM objective_checkpoints WHERE objective_id=? ORDER BY created_at DESC LIMIT 1")
      .get(objectiveId) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      id: String(row.id),
      objectiveId: String(row.objective_id),
      summary: String(row.summary),
      decisions: JSON.parse(String(row.decisions_json)) as string[],
      completed: JSON.parse(String(row.completed_json)) as string[],
      nextSteps: JSON.parse(String(row.next_steps_json)) as string[],
      createdAt: String(row.created_at),
    };
  }

  private requireObjective(id: string): ObjectiveRecord {
    const objective = this.getObjective(id);
    if (!objective) throw new Error(`Unknown Objective: ${id}`);
    return objective;
  }

  private rowToObjective(row: Record<string, unknown>): ObjectiveRecord {
    const ownership = String(row.ownership) as ObjectiveOwnership;
    const externalRef = parseExternalRef(row.external_ref_json);
    return {
      id: String(row.id),
      ownership,
      title: String(row.title),
      ...(optional(row.description) ? { description: String(row.description) } : {}),
      status: String(row.status) as ObjectiveStatus,
      ...(optional(row.priority) ? { priority: String(row.priority) } : {}),
      ...(externalRef ? { externalRef } : {}),
      ...(optional(row.default_mcp_connection_id)
        ? { defaultMcpConnectionId: String(row.default_mcp_connection_id) }
        : {}),
      ...(optional(row.external_cache_updated_at)
        ? { externalCacheUpdatedAt: String(row.external_cache_updated_at) }
        : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  close(): void {
    this.db.close();
  }
}
