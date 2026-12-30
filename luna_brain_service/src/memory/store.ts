import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  BrainMemoryKind,
  BrainMemoryRecord,
  BrainMemoryScope,
  BrainMemorySubject,
  RememberBrainMemoryInput,
  SessionSummaryRecord,
} from "./types.js";
import type { ExternalContextRef } from "../agentrun/types.js";

function nowIso(): string {
  return new Date().toISOString();
}

function clean(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function clamp01(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

function fingerprint(title: string, content: string): string {
  return createHash("sha256")
    .update(`${clean(title).toLocaleLowerCase()}\n${clean(content).toLocaleLowerCase()}`, "utf8")
    .digest("hex");
}

function optional(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

export class BrainMemoryStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS brain_memories (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        importance REAL NOT NULL,
        confidence REAL NOT NULL,
        fingerprint TEXT NOT NULL,
        source_ref_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_accessed_at TEXT,
        access_count INTEGER NOT NULL DEFAULT 0,
        UNIQUE(scope, owner_id, fingerprint)
      );
      CREATE INDEX IF NOT EXISTS idx_brain_memories_subject
        ON brain_memories(scope, owner_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS brain_session_summaries (
        session_id TEXT PRIMARY KEY,
        summary TEXT NOT NULL,
        decisions_json TEXT NOT NULL,
        open_loops_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  remember(input: RememberBrainMemoryInput): BrainMemoryRecord {
    const ownerId = clean(input.ownerId);
    const title = clean(input.title);
    const content = clean(input.content);
    if (!ownerId || !title || !content) {
      throw new Error("Memory ownerId, title and content are required");
    }
    const fp = fingerprint(title, content);
    const existing = this.db
      .prepare("SELECT * FROM brain_memories WHERE scope=? AND owner_id=? AND fingerprint=?")
      .get(input.scope, ownerId, fp) as Record<string, unknown> | undefined;
    const updatedAt = nowIso();
    const importance = clamp01(input.importance, 0.5);
    const confidence = clamp01(input.confidence, 1);

    if (existing) {
      this.db
        .prepare(`
          UPDATE brain_memories SET
            kind=?, title=?, content=?, importance=?, confidence=?, source_ref_json=?, updated_at=?
          WHERE id=?
        `)
        .run(
          input.kind,
          title,
          content,
          Math.max(Number(existing.importance), importance),
          Math.max(Number(existing.confidence), confidence),
          input.sourceRef
            ? JSON.stringify(input.sourceRef)
            : optional(existing.source_ref_json) ?? null,
          updatedAt,
          String(existing.id),
        );
      return this.get(String(existing.id))!;
    }

    const id = `memory-${crypto.randomUUID()}`;
    this.db
      .prepare(`
        INSERT INTO brain_memories (
          id, scope, owner_id, kind, title, content, importance, confidence,
          fingerprint, source_ref_json, created_at, updated_at, access_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      `)
      .run(
        id,
        input.scope,
        ownerId,
        input.kind,
        title,
        content,
        importance,
        confidence,
        fp,
        input.sourceRef ? JSON.stringify(input.sourceRef) : null,
        updatedAt,
        updatedAt,
      );
    return this.get(id)!;
  }

  get(id: string): BrainMemoryRecord | undefined {
    const row = this.db.prepare("SELECT * FROM brain_memories WHERE id=?").get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.row(row) : undefined;
  }

  listSubjects(subjects: BrainMemorySubject[], maxRows = 500): BrainMemoryRecord[] {
    if (!subjects.length) return [];
    const limit = Math.max(1, Math.min(2000, maxRows));
    const clauses = subjects.map(() => "(scope=? AND owner_id=?)").join(" OR ");
    const args: Array<string | number> = [];
    for (const subject of subjects) {
      args.push(subject.scope, clean(subject.ownerId));
    }
    args.push(limit);
    const rows = this.db
      .prepare(`SELECT * FROM brain_memories WHERE ${clauses} ORDER BY updated_at DESC LIMIT ?`)
      .all(...args) as Record<string, unknown>[];
    return rows.map((row) => this.row(row));
  }

  touch(ids: readonly string[]): void {
    if (!ids.length) return;
    const updatedAt = nowIso();
    const statement = this.db.prepare(
      "UPDATE brain_memories SET last_accessed_at=?, access_count=access_count+1 WHERE id=?",
    );
    for (const id of ids) statement.run(updatedAt, id);
  }

  forget(id: string): boolean {
    return Number(this.db.prepare("DELETE FROM brain_memories WHERE id=?").run(id).changes) === 1;
  }

  saveSessionSummary(summary: SessionSummaryRecord): void {
    const text = clean(summary.summary);
    if (!summary.sessionId.trim() || !text) {
      throw new Error("Session summary sessionId and summary are required");
    }
    this.db
      .prepare(`
        INSERT INTO brain_session_summaries (
          session_id, summary, decisions_json, open_loops_json, updated_at
        ) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          summary=excluded.summary,
          decisions_json=excluded.decisions_json,
          open_loops_json=excluded.open_loops_json,
          updated_at=excluded.updated_at
      `)
      .run(
        summary.sessionId,
        text,
        JSON.stringify(summary.decisions),
        JSON.stringify(summary.openLoops),
        summary.updatedAt,
      );
  }

  getSessionSummary(sessionId: string): SessionSummaryRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM brain_session_summaries WHERE session_id=?")
      .get(sessionId) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      sessionId: String(row.session_id),
      summary: String(row.summary),
      decisions: JSON.parse(String(row.decisions_json)) as string[],
      openLoops: JSON.parse(String(row.open_loops_json)) as string[],
      updatedAt: String(row.updated_at),
    };
  }

  deleteSessionData(sessionId: string): void {
    this.db.prepare("DELETE FROM brain_session_summaries WHERE session_id=?").run(sessionId);
    this.db.prepare("DELETE FROM brain_memories WHERE scope='session' AND owner_id=?").run(sessionId);
  }

  private row(row: Record<string, unknown>): BrainMemoryRecord {
    const source = optional(row.source_ref_json);
    return {
      id: String(row.id),
      scope: String(row.scope) as BrainMemoryScope,
      ownerId: String(row.owner_id),
      kind: String(row.kind) as BrainMemoryKind,
      title: String(row.title),
      content: String(row.content),
      importance: Number(row.importance),
      confidence: Number(row.confidence),
      ...(source ? { sourceRef: JSON.parse(source) as ExternalContextRef } : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      ...(optional(row.last_accessed_at)
        ? { lastAccessedAt: String(row.last_accessed_at) }
        : {}),
      accessCount: Number(row.access_count),
    };
  }

  close(): void {
    this.db.close();
  }
}
