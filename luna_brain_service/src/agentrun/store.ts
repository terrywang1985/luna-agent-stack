import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AgentRunRecord,
  AgentRunStatus,
  AgentRunUsage,
  BrainSessionRecord,
  ExternalContextRef,
} from "./types.js";

function json<T>(value: string): T {
  return JSON.parse(value) as T;
}

function optional(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function nowIso(): string {
  return new Date().toISOString();
}

export class AgentRunStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS brain_sessions (
        id TEXT PRIMARY KEY,
        mcp_connection_id TEXT,
        provider_connection_id TEXT,
        provider TEXT NOT NULL,
        provider_mode TEXT NOT NULL,
        model TEXT NOT NULL,
        harness TEXT NOT NULL,
        harness_session_id TEXT,
        dsh_session_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_brain_sessions_mcp ON brain_sessions(mcp_connection_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES brain_sessions(id),
        objective_id TEXT,
        mcp_connection_id TEXT,
        source_ref_json TEXT,
        status TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_mode TEXT NOT NULL,
        model TEXT NOT NULL,
        allowed_tools_json TEXT NOT NULL,
        budget_json TEXT NOT NULL,
        usage_json TEXT NOT NULL,
        instruction TEXT NOT NULL,
        compiled_context TEXT,
        final_text TEXT,
        stop_reason TEXT,
        error TEXT,
        write_back_error TEXT,
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_runs_mcp ON agent_runs(mcp_connection_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_runs_status ON agent_runs(status, updated_at DESC);
    `);
    const columns = this.db.prepare("PRAGMA table_info(agent_runs)").all() as Array<Record<string, unknown>>;
    if (!columns.some((column) => String(column.name) === "objective_id")) {
      this.db.exec("ALTER TABLE agent_runs ADD COLUMN objective_id TEXT");
    }
    if (!columns.some((column) => String(column.name) === "write_back_error")) {
      this.db.exec("ALTER TABLE agent_runs ADD COLUMN write_back_error TEXT");
    }
    const sessionColumns = this.db.prepare("PRAGMA table_info(brain_sessions)").all() as Array<
      Record<string, unknown>
    >;
    if (!sessionColumns.some((column) => String(column.name) === "harness_session_id")) {
      this.db.exec("ALTER TABLE brain_sessions ADD COLUMN harness_session_id TEXT");
    }
    if (sessionColumns.some((column) => String(column.name) === "dsh_session_id")) {
      this.db.exec(
        "UPDATE brain_sessions SET harness_session_id=dsh_session_id WHERE harness_session_id IS NULL AND dsh_session_id IS NOT NULL",
      );
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_agent_runs_objective ON agent_runs(objective_id, created_at DESC)");
  }

  createSession(record: BrainSessionRecord): void {
    this.db
      .prepare(`
        INSERT INTO brain_sessions (
          id, mcp_connection_id, provider_connection_id, provider, provider_mode,
          model, harness, harness_session_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        record.id,
        record.mcpConnectionId ?? null,
        record.providerConnectionId ?? null,
        record.provider,
        record.providerMode,
        record.model,
        record.harness,
        record.harnessSessionId ?? null,
        record.createdAt,
        record.updatedAt,
      );
  }

  setHarnessSessionId(sessionId: string, harnessSessionId: string): void {
    const result = this.db
      .prepare("UPDATE brain_sessions SET harness_session_id=?, updated_at=? WHERE id=?")
      .run(harnessSessionId, nowIso(), sessionId);
    if (Number(result.changes) !== 1) throw new Error(`Unknown Brain session: ${sessionId}`);
  }

  getSession(sessionId: string): BrainSessionRecord | undefined {
    const row = this.db.prepare("SELECT * FROM brain_sessions WHERE id=?").get(sessionId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return undefined;
    return {
      id: String(row.id),
      ...(optional(row.mcp_connection_id) ? { mcpConnectionId: String(row.mcp_connection_id) } : {}),
      ...(optional(row.provider_connection_id)
        ? { providerConnectionId: String(row.provider_connection_id) }
        : {}),
      provider: String(row.provider),
      providerMode: String(row.provider_mode) as "byok" | "managed",
      model: String(row.model),
      harness: String(row.harness),
      ...(optional(row.harness_session_id) || optional(row.dsh_session_id)
        ? { harnessSessionId: String(row.harness_session_id ?? row.dsh_session_id) }
        : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  createRun(record: AgentRunRecord): void {
    this.db
      .prepare(`
        INSERT INTO agent_runs (
          id, session_id, objective_id, mcp_connection_id, source_ref_json, status, provider,
          provider_mode, model, allowed_tools_json, budget_json, usage_json,
          instruction, compiled_context, final_text, stop_reason, error,
          started_at, finished_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        record.id,
        record.sessionId,
        record.objectiveId ?? null,
        record.mcpConnectionId ?? null,
        record.sourceRef ? JSON.stringify(record.sourceRef) : null,
        record.status,
        record.provider,
        record.providerMode,
        record.model,
        JSON.stringify(record.allowedTools),
        JSON.stringify(record.budget),
        JSON.stringify(record.usage),
        record.instruction,
        record.compiledContext ?? null,
        record.finalText ?? null,
        record.stopReason ?? null,
        record.error ?? null,
        record.startedAt ?? null,
        record.finishedAt ?? null,
        record.createdAt,
        record.updatedAt,
      );
  }

  getRun(runId: string): AgentRunRecord | undefined {
    const row = this.db.prepare("SELECT * FROM agent_runs WHERE id=?").get(runId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToRun(row) : undefined;
  }

  listRuns(limit = 20, mcpConnectionId?: string): AgentRunRecord[] {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const rows = mcpConnectionId
      ? (this.db
          .prepare("SELECT * FROM agent_runs WHERE mcp_connection_id=? ORDER BY created_at DESC LIMIT ?")
          .all(mcpConnectionId, safeLimit) as Record<string, unknown>[])
      : (this.db
          .prepare("SELECT * FROM agent_runs ORDER BY created_at DESC LIMIT ?")
          .all(safeLimit) as Record<string, unknown>[]);
    return rows.map((row) => this.rowToRun(row));
  }

  updateStatus(
    runId: string,
    status: AgentRunStatus,
    fields: {
      startedAt?: string;
      finishedAt?: string;
      stopReason?: string;
      error?: string;
      finalText?: string;
    } = {},
  ): void {
    const current = this.getRun(runId);
    if (!current) throw new Error(`Unknown AgentRun: ${runId}`);
    const result = this.db
      .prepare(`
        UPDATE agent_runs
        SET status=?, started_at=?, finished_at=?, stop_reason=?, error=?, final_text=?, updated_at=?
        WHERE id=?
      `)
      .run(
        status,
        fields.startedAt ?? current.startedAt ?? null,
        fields.finishedAt ?? current.finishedAt ?? null,
        fields.stopReason ?? current.stopReason ?? null,
        fields.error ?? current.error ?? null,
        fields.finalText ?? current.finalText ?? null,
        nowIso(),
        runId,
      );
    if (Number(result.changes) !== 1) throw new Error(`Unknown AgentRun: ${runId}`);
  }

  updateUsage(runId: string, usage: AgentRunUsage): void {
    const result = this.db
      .prepare("UPDATE agent_runs SET usage_json=?, updated_at=? WHERE id=?")
      .run(JSON.stringify(usage), nowIso(), runId);
    if (Number(result.changes) !== 1) throw new Error(`Unknown AgentRun: ${runId}`);
  }

  setWriteBackError(runId: string, error?: string): void {
    const result = this.db
      .prepare("UPDATE agent_runs SET write_back_error=?, updated_at=? WHERE id=?")
      .run(error?.trim() || null, nowIso(), runId);
    if (Number(result.changes) !== 1) throw new Error(`Unknown AgentRun: ${runId}`);
  }

  recoverInterruptedRuns(reason = "brain-service-restart"): number {
    const now = nowIso();
    const result = this.db
      .prepare(`
        UPDATE agent_runs
        SET status='failed', stop_reason=?, error=?, finished_at=?, updated_at=?
        WHERE status IN ('queued', 'running', 'stopping')
      `)
      .run(reason, "Brain Service restarted before this AgentRun reached a terminal state", now, now);
    return Number(result.changes);
  }

  private rowToRun(row: Record<string, unknown>): AgentRunRecord {
    return {
      id: String(row.id),
      sessionId: String(row.session_id),
      ...(optional(row.objective_id) ? { objectiveId: String(row.objective_id) } : {}),
      ...(optional(row.mcp_connection_id) ? { mcpConnectionId: String(row.mcp_connection_id) } : {}),
      ...(optional(row.source_ref_json)
        ? { sourceRef: json<ExternalContextRef>(String(row.source_ref_json)) }
        : {}),
      status: String(row.status) as AgentRunStatus,
      provider: String(row.provider),
      providerMode: String(row.provider_mode) as "byok" | "managed",
      model: String(row.model),
      allowedTools: json<string[]>(String(row.allowed_tools_json)),
      budget: json(String(row.budget_json)),
      usage: json(String(row.usage_json)),
      instruction: String(row.instruction),
      ...(optional(row.compiled_context) ? { compiledContext: String(row.compiled_context) } : {}),
      ...(optional(row.final_text) ? { finalText: String(row.final_text) } : {}),
      ...(optional(row.stop_reason) ? { stopReason: String(row.stop_reason) } : {}),
      ...(optional(row.error) ? { error: String(row.error) } : {}),
      ...(optional(row.write_back_error)
        ? { writeBackError: String(row.write_back_error) }
        : {}),
      ...(optional(row.started_at) ? { startedAt: String(row.started_at) } : {}),
      ...(optional(row.finished_at) ? { finishedAt: String(row.finished_at) } : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  close(): void {
    this.db.close();
  }
}
