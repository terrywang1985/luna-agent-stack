import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ChatMessageRecord,
  ChatMessageRole,
  ChatSessionRecord,
} from "./types.js";

function optional(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

export class ChatStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chat_sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        harness TEXT,
        objective_id TEXT,
        mcp_connection_id TEXT,
        allowed_tools_json TEXT NOT NULL,
        provider_connection_id TEXT NOT NULL,
        model TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated
        ON chat_sessions(updated_at DESC);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        run_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chat_messages_session
        ON chat_messages(session_id, created_at ASC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_assistant_run
        ON chat_messages(run_id, role)
        WHERE run_id IS NOT NULL AND role='assistant';
    `);
    const sessionColumns = this.db.prepare("PRAGMA table_info(chat_sessions)").all() as Array<
      Record<string, unknown>
    >;
    if (!sessionColumns.some((column) => String(column.name) === "harness")) {
      this.db.exec("ALTER TABLE chat_sessions ADD COLUMN harness TEXT");
    }
  }

  createSession(record: ChatSessionRecord): void {
    this.db
      .prepare(`
        INSERT INTO chat_sessions (
          id, title, harness, objective_id, mcp_connection_id, allowed_tools_json,
          provider_connection_id, model, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        record.id,
        record.title,
        record.harness ?? null,
        record.objectiveId ?? null,
        record.mcpConnectionId ?? null,
        JSON.stringify(record.allowedTools),
        record.providerConnectionId,
        record.model ?? null,
        record.createdAt,
        record.updatedAt,
      );
  }

  getSession(id: string): ChatSessionRecord | undefined {
    const row = this.db.prepare("SELECT * FROM chat_sessions WHERE id=?").get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.sessionRow(row) : undefined;
  }

  listSessions(limit = 50): ChatSessionRecord[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    return (
      this.db
        .prepare("SELECT * FROM chat_sessions ORDER BY updated_at DESC LIMIT ?")
        .all(safeLimit) as Record<string, unknown>[]
    ).map((row) => this.sessionRow(row));
  }

  touchSession(id: string, updatedAt: string): void {
    const result = this.db
      .prepare("UPDATE chat_sessions SET updated_at=? WHERE id=?")
      .run(updatedAt, id);
    if (Number(result.changes) !== 1) throw new Error(`Unknown Chat session: ${id}`);
  }

  updateSessionTitle(id: string, title: string, updatedAt = new Date().toISOString()): ChatSessionRecord {
    const clean = title.trim();
    if (!clean) throw new Error("Chat session title is required");
    const result = this.db
      .prepare("UPDATE chat_sessions SET title=?, updated_at=? WHERE id=?")
      .run(clean, updatedAt, id);
    if (Number(result.changes) !== 1) throw new Error(`Unknown Chat session: ${id}`);
    return this.getSession(id)!;
  }

  updateSessionModel(id: string, model: string, updatedAt = new Date().toISOString()): ChatSessionRecord {
    const clean = model.trim();
    if (!clean) throw new Error("Chat session model is required");
    const result = this.db
      .prepare("UPDATE chat_sessions SET model=?, updated_at=? WHERE id=?")
      .run(clean, updatedAt, id);
    if (Number(result.changes) !== 1) throw new Error(`Unknown Chat session: ${id}`);
    return this.getSession(id)!;
  }

  updateSessionHarness(id: string, harness: string, updatedAt = new Date().toISOString()): ChatSessionRecord {
    const clean = harness.trim();
    if (!clean) throw new Error("Chat session harness is required");
    const result = this.db
      .prepare("UPDATE chat_sessions SET harness=?, updated_at=? WHERE id=?")
      .run(clean, updatedAt, id);
    if (Number(result.changes) !== 1) throw new Error(`Unknown Chat session: ${id}`);
    return this.getSession(id)!;
  }

  updateSessionProvider(
    id: string,
    providerConnectionId: string,
    model: string | undefined,
    updatedAt = new Date().toISOString(),
  ): ChatSessionRecord {
    const connection = providerConnectionId.trim();
    if (!connection) throw new Error("Chat providerConnectionId is required");
    const cleanModel = model?.trim() || null;
    const result = this.db
      .prepare("UPDATE chat_sessions SET provider_connection_id=?, model=?, updated_at=? WHERE id=?")
      .run(connection, cleanModel, updatedAt, id);
    if (Number(result.changes) !== 1) throw new Error(`Unknown Chat session: ${id}`);
    return this.getSession(id)!;
  }

  deleteSession(id: string): boolean {
    return Number(this.db.prepare("DELETE FROM chat_sessions WHERE id=?").run(id).changes) === 1;
  }

  createMessage(record: ChatMessageRecord): void {
    this.db
      .prepare(`
        INSERT INTO chat_messages (id, session_id, role, content, run_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        record.id,
        record.sessionId,
        record.role,
        record.content,
        record.runId ?? null,
        record.createdAt,
      );
    this.touchSession(record.sessionId, record.createdAt);
  }

  messages(sessionId: string, limit = 500): ChatMessageRecord[] {
    const safeLimit = Math.max(1, Math.min(5000, limit));
    const rows = this.db
      .prepare(`
        SELECT * FROM (
          SELECT rowid AS seq, * FROM chat_messages WHERE session_id=? ORDER BY rowid DESC LIMIT ?
        ) ORDER BY seq ASC
      `)
      .all(sessionId, safeLimit) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: String(row.id),
      sessionId: String(row.session_id),
      role: String(row.role) as ChatMessageRole,
      content: String(row.content),
      ...(optional(row.run_id) ? { runId: String(row.run_id) } : {}),
      createdAt: String(row.created_at),
    }));
  }

  hasAssistantForRun(runId: string): boolean {
    return Boolean(
      this.db
        .prepare("SELECT 1 AS ok FROM chat_messages WHERE run_id=? AND role='assistant' LIMIT 1")
        .get(runId),
    );
  }

  pendingRunIds(sessionId: string): string[] {
    const rows = this.db
      .prepare(`
        SELECT DISTINCT u.run_id AS run_id
        FROM chat_messages u
        LEFT JOIN chat_messages a ON a.run_id=u.run_id AND a.role='assistant'
        WHERE u.session_id=? AND u.role='user' AND u.run_id IS NOT NULL AND a.id IS NULL
      `)
      .all(sessionId) as Array<Record<string, unknown>>;
    return rows.map((row) => String(row.run_id));
  }

  private sessionRow(row: Record<string, unknown>): ChatSessionRecord {
    return {
      id: String(row.id),
      title: String(row.title),
      ...(optional(row.harness) ? { harness: String(row.harness) } : {}),
      ...(optional(row.objective_id) ? { objectiveId: String(row.objective_id) } : {}),
      ...(optional(row.mcp_connection_id)
        ? { mcpConnectionId: String(row.mcp_connection_id) }
        : {}),
      allowedTools: JSON.parse(String(row.allowed_tools_json)) as string[],
      providerConnectionId: String(row.provider_connection_id),
      ...(optional(row.model) ? { model: String(row.model) } : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  close(): void {
    this.db.close();
  }
}
