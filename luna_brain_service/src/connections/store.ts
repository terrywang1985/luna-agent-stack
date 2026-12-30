import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ConnectionSecretBox } from "./crypto.js";
import type {
  ConnectionKind,
  ConnectionRecord,
  ConnectionStatus,
  McpAuthType,
  McpConnectionRecord,
  McpConnectionSecret,
  ProviderAuthType,
  ProviderConnectionRecord,
  ProviderConnectionSecret,
} from "./types.js";

function nowIso(): string {
  return new Date().toISOString();
}

function optional(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

export function oauthStateHash(state: string): string {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

export class ConnectionStore {
  private readonly db: DatabaseSync;

  constructor(path: string, private readonly secrets: ConnectionSecretBox) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS connections (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        endpoint TEXT,
        auth_type TEXT NOT NULL,
        scope TEXT,
        provider TEXT,
        base_url TEXT,
        default_model TEXT,
        secret_blob TEXT NOT NULL,
        oauth_state_hash TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_connections_kind ON connections(kind, updated_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_connections_oauth_state ON connections(oauth_state_hash) WHERE oauth_state_hash IS NOT NULL;
    `);
  }

  createMcp(record: McpConnectionRecord, secret: McpConnectionSecret): void {
    this.insert(record, this.secrets.seal(record.id, record.kind, secret));
  }

  createProvider(record: ProviderConnectionRecord, secret: ProviderConnectionSecret): void {
    this.insert(record, this.secrets.seal(record.id, record.kind, secret));
  }

  private insert(record: ConnectionRecord, secretBlob: string): void {
    this.db
      .prepare(`
        INSERT INTO connections (
          id, kind, name, status, endpoint, auth_type, scope, provider, base_url,
          default_model, secret_blob, oauth_state_hash, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
      `)
      .run(
        record.id,
        record.kind,
        record.name,
        record.status,
        record.kind === "mcp" ? record.endpoint : null,
        record.authType,
        record.kind === "mcp" ? record.scope ?? null : null,
        record.kind === "provider" ? record.provider : null,
        record.kind === "provider" ? record.baseUrl : null,
        record.kind === "provider" ? record.defaultModel : null,
        secretBlob,
        record.lastError ?? null,
        record.createdAt,
        record.updatedAt,
      );
  }

  get(id: string): ConnectionRecord | undefined {
    const row = this.db.prepare("SELECT * FROM connections WHERE id=?").get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.row(row) : undefined;
  }

  list(kind?: ConnectionKind, limit = 100): ConnectionRecord[] {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const rows = kind
      ? (this.db
          .prepare("SELECT * FROM connections WHERE kind=? ORDER BY updated_at DESC LIMIT ?")
          .all(kind, safeLimit) as Record<string, unknown>[])
      : (this.db
          .prepare("SELECT * FROM connections ORDER BY updated_at DESC LIMIT ?")
          .all(safeLimit) as Record<string, unknown>[]);
    return rows.map((row) => this.row(row));
  }

  getMcpSecret(id: string): McpConnectionSecret {
    return this.readSecret<McpConnectionSecret>(id, "mcp");
  }

  getProviderSecret(id: string): ProviderConnectionSecret {
    return this.readSecret<ProviderConnectionSecret>(id, "provider");
  }

  setMcpSecret(id: string, secret: McpConnectionSecret): void {
    this.writeSecret(id, "mcp", secret);
  }

  setProviderSecret(id: string, secret: ProviderConnectionSecret): void {
    this.writeSecret(id, "provider", secret);
  }

  private readSecret<T>(id: string, kind: ConnectionKind): T {
    const row = this.db.prepare("SELECT kind, secret_blob FROM connections WHERE id=?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new Error(`Unknown connection: ${id}`);
    if (String(row.kind) !== kind) throw new Error(`Connection ${id} is not ${kind}`);
    return this.secrets.open<T>(id, kind, String(row.secret_blob));
  }

  private writeSecret(id: string, kind: ConnectionKind, value: unknown): void {
    const result = this.db
      .prepare("UPDATE connections SET secret_blob=?, updated_at=? WHERE id=? AND kind=?")
      .run(this.secrets.seal(id, kind, value), nowIso(), id, kind);
    if (Number(result.changes) !== 1) throw new Error(`Unknown ${kind} connection: ${id}`);
  }

  updateStatus(id: string, status: ConnectionStatus, lastError?: string): ConnectionRecord {
    const result = this.db
      .prepare("UPDATE connections SET status=?, last_error=?, updated_at=? WHERE id=?")
      .run(status, lastError ?? null, nowIso(), id);
    if (Number(result.changes) !== 1) throw new Error(`Unknown connection: ${id}`);
    return this.get(id)!;
  }

  setOAuthState(id: string, state?: string): void {
    const result = this.db
      .prepare("UPDATE connections SET oauth_state_hash=?, updated_at=? WHERE id=? AND kind='mcp'")
      .run(state ? oauthStateHash(state) : null, nowIso(), id);
    if (Number(result.changes) !== 1) throw new Error(`Unknown MCP connection: ${id}`);
  }

  findMcpByOAuthState(state: string): McpConnectionRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM connections WHERE kind='mcp' AND oauth_state_hash=?")
      .get(oauthStateHash(state)) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    const record = this.row(row);
    return record.kind === "mcp" ? record : undefined;
  }

  delete(id: string): void {
    this.db.prepare("DELETE FROM connections WHERE id=?").run(id);
  }

  private row(row: Record<string, unknown>): ConnectionRecord {
    const base = {
      id: String(row.id),
      name: String(row.name),
      status: String(row.status) as ConnectionStatus,
      ...(optional(row.last_error) ? { lastError: String(row.last_error) } : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
    if (String(row.kind) === "mcp") {
      return {
        ...base,
        kind: "mcp",
        endpoint: String(row.endpoint),
        authType: String(row.auth_type) as McpAuthType,
        ...(optional(row.scope) ? { scope: String(row.scope) } : {}),
      };
    }
    return {
      ...base,
      kind: "provider",
      provider: String(row.provider),
      baseUrl: String(row.base_url),
      authType: String(row.auth_type) as ProviderAuthType,
      defaultModel: String(row.default_model),
    };
  }

  close(): void {
    this.db.close();
  }
}
