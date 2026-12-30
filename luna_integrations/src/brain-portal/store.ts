import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SecretBox, tokenHash } from "./crypto.js";
import type {
  ChatBinding,
  IntegrationUser,
  ObjectiveBinding,
  PortalBrainLaunchInput,
  ProviderBinding,
  WebSession,
} from "./types.js";

function nowIso(): string {
  return new Date().toISOString();
}

function optional(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

export class BrainPortalStore {
  private readonly db: DatabaseSync;

  constructor(path: string, private readonly secrets: SecretBox) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS integration_users (
        user_ref TEXT PRIMARY KEY,
        tenant_ref TEXT NOT NULL,
        display_name TEXT,
        email TEXT,
        mcp_connection_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS integration_provider_bindings (
        user_ref TEXT NOT NULL REFERENCES integration_users(user_ref) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        name TEXT NOT NULL,
        brain_connection_id TEXT NOT NULL,
        base_url TEXT NOT NULL,
        default_model TEXT NOT NULL,
        proxy_token_encrypted TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_ref, provider)
      );

      CREATE TABLE IF NOT EXISTS integration_launches (
        token_hash TEXT PRIMARY KEY,
        user_ref TEXT NOT NULL REFERENCES integration_users(user_ref) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS integration_web_sessions (
        session_hash TEXT PRIMARY KEY,
        user_ref TEXT NOT NULL REFERENCES integration_users(user_ref) ON DELETE CASCADE,
        csrf TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_integration_web_session_user
        ON integration_web_sessions(user_ref, last_seen_at DESC);

      CREATE TABLE IF NOT EXISTS integration_chats (
        user_ref TEXT NOT NULL REFERENCES integration_users(user_ref) ON DELETE CASCADE,
        brain_session_id TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        goal_id TEXT,
        brain_objective_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_ref, brain_session_id)
      );
      CREATE INDEX IF NOT EXISTS idx_integration_chats_user
        ON integration_chats(user_ref, updated_at DESC);

      CREATE TABLE IF NOT EXISTS integration_objective_bindings (
        user_ref TEXT NOT NULL REFERENCES integration_users(user_ref) ON DELETE CASCADE,
        goal_id TEXT NOT NULL,
        brain_objective_id TEXT NOT NULL,
        title TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_ref, goal_id),
        UNIQUE (brain_objective_id)
      );
    `);
    const chatColumns = this.db.prepare("PRAGMA table_info(integration_chats)").all() as Array<Record<string, unknown>>;
    if (!chatColumns.some((column) => String(column.name) === "goal_id")) {
      this.db.exec("ALTER TABLE integration_chats ADD COLUMN goal_id TEXT");
    }
    if (!chatColumns.some((column) => String(column.name) === "brain_objective_id")) {
      this.db.exec("ALTER TABLE integration_chats ADD COLUMN brain_objective_id TEXT");
    }
  }

  upsertUser(input: PortalBrainLaunchInput): IntegrationUser {
    const now = nowIso();
    const existing = this.getUser(input.userRef);
    this.db
      .prepare(`
        INSERT INTO integration_users (
          user_ref, tenant_ref, display_name, email, mcp_connection_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_ref) DO UPDATE SET
          tenant_ref=excluded.tenant_ref,
          display_name=excluded.display_name,
          email=excluded.email,
          updated_at=excluded.updated_at
      `)
      .run(
        input.userRef,
        input.tenantRef,
        input.displayName?.trim() || null,
        input.email?.trim() || null,
        existing?.mcpConnectionId ?? null,
        existing?.createdAt ?? now,
        now,
      );
    return this.getUser(input.userRef)!;
  }

  getUser(userRef: string): IntegrationUser | undefined {
    const row = this.db
      .prepare("SELECT * FROM integration_users WHERE user_ref=?")
      .get(userRef) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      userRef: String(row.user_ref),
      tenantRef: String(row.tenant_ref),
      ...(optional(row.display_name) ? { displayName: String(row.display_name) } : {}),
      ...(optional(row.email) ? { email: String(row.email) } : {}),
      ...(optional(row.mcp_connection_id)
        ? { mcpConnectionId: String(row.mcp_connection_id) }
        : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  setMcpConnection(userRef: string, connectionId: string): void {
    const result = this.db
      .prepare("UPDATE integration_users SET mcp_connection_id=?, updated_at=? WHERE user_ref=?")
      .run(connectionId, nowIso(), userRef);
    if (Number(result.changes) !== 1) throw new Error(`Unknown integration user: ${userRef}`);
  }

  putProviderBinding(input: ProviderBinding): void {
    const aad = `${input.userRef}\n${input.provider}`;
    this.db
      .prepare(`
        INSERT INTO integration_provider_bindings (
          user_ref, provider, name, brain_connection_id, base_url, default_model,
          proxy_token_encrypted, expires_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_ref, provider) DO UPDATE SET
          name=excluded.name,
          brain_connection_id=excluded.brain_connection_id,
          base_url=excluded.base_url,
          default_model=excluded.default_model,
          proxy_token_encrypted=excluded.proxy_token_encrypted,
          expires_at=excluded.expires_at,
          updated_at=excluded.updated_at
      `)
      .run(
        input.userRef,
        input.provider,
        input.name,
        input.brainConnectionId,
        input.baseUrl,
        input.defaultModel,
        this.secrets.seal(input.proxyToken, aad),
        input.expiresAt,
        input.updatedAt,
      );
  }

  getProviderBinding(userRef: string, provider: string): ProviderBinding | undefined {
    const row = this.db
      .prepare("SELECT * FROM integration_provider_bindings WHERE user_ref=? AND provider=?")
      .get(userRef, provider) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    const aad = `${userRef}\n${provider}`;
    return {
      userRef,
      provider,
      name: String(row.name),
      brainConnectionId: String(row.brain_connection_id),
      baseUrl: String(row.base_url),
      defaultModel: String(row.default_model),
      proxyToken: this.secrets.open(String(row.proxy_token_encrypted), aad),
      expiresAt: String(row.expires_at),
      updatedAt: String(row.updated_at),
    };
  }

  listProviderBindings(userRef: string): ProviderBinding[] {
    const rows = this.db
      .prepare("SELECT provider FROM integration_provider_bindings WHERE user_ref=? ORDER BY provider")
      .all(userRef) as Record<string, unknown>[];
    return rows
      .map((row) => this.getProviderBinding(userRef, String(row.provider)))
      .filter((binding): binding is ProviderBinding => Boolean(binding));
  }

  createLaunch(rawToken: string, userRef: string, expiresAt: string): void {
    const createdAt = nowIso();
    this.db
      .prepare("INSERT INTO integration_launches (token_hash,user_ref,expires_at,created_at) VALUES (?,?,?,?)")
      .run(tokenHash(rawToken), userRef, expiresAt, createdAt);
  }

  consumeLaunch(rawToken: string): string | undefined {
    const hash = tokenHash(rawToken);
    const row = this.db
      .prepare("SELECT user_ref,expires_at FROM integration_launches WHERE token_hash=?")
      .get(hash) as Record<string, unknown> | undefined;
    this.db.prepare("DELETE FROM integration_launches WHERE token_hash=?").run(hash);
    if (!row || Date.parse(String(row.expires_at)) <= Date.now()) return undefined;
    return String(row.user_ref);
  }

  createWebSession(rawToken: string, userRef: string, csrf: string, expiresAt: string): void {
    const now = nowIso();
    this.db
      .prepare(`
        INSERT INTO integration_web_sessions (
          session_hash,user_ref,csrf,expires_at,created_at,last_seen_at
        ) VALUES (?,?,?,?,?,?)
      `)
      .run(tokenHash(rawToken), userRef, csrf, expiresAt, now, now);
  }

  getWebSession(rawToken: string): WebSession | undefined {
    const hash = tokenHash(rawToken);
    const row = this.db
      .prepare("SELECT user_ref,csrf,expires_at FROM integration_web_sessions WHERE session_hash=?")
      .get(hash) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    if (Date.parse(String(row.expires_at)) <= Date.now()) {
      this.db.prepare("DELETE FROM integration_web_sessions WHERE session_hash=?").run(hash);
      return undefined;
    }
    this.db
      .prepare("UPDATE integration_web_sessions SET last_seen_at=? WHERE session_hash=?")
      .run(nowIso(), hash);
    return {
      userRef: String(row.user_ref),
      csrf: String(row.csrf),
      expiresAt: String(row.expires_at),
    };
  }

  putChat(chat: ChatBinding): void {
    this.db
      .prepare(`
        INSERT INTO integration_chats (
          user_ref,brain_session_id,title,provider,model,goal_id,brain_objective_id,created_at,updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(user_ref,brain_session_id) DO UPDATE SET
          title=excluded.title,
          provider=excluded.provider,
          model=excluded.model,
          goal_id=excluded.goal_id,
          brain_objective_id=excluded.brain_objective_id,
          updated_at=excluded.updated_at
      `)
      .run(
        chat.userRef,
        chat.brainSessionId,
        chat.title,
        chat.provider,
        chat.model,
        chat.goalId ?? null,
        chat.objectiveId ?? null,
        chat.createdAt,
        chat.updatedAt,
      );
  }

  getChat(userRef: string, brainSessionId: string): ChatBinding | undefined {
    const row = this.db
      .prepare("SELECT * FROM integration_chats WHERE user_ref=? AND brain_session_id=?")
      .get(userRef, brainSessionId) as Record<string, unknown> | undefined;
    return row ? this.chatRow(row) : undefined;
  }

  listChats(userRef: string, limit = 100): ChatBinding[] {
    const safeLimit = Math.max(1, Math.min(500, limit));
    return (
      this.db
        .prepare("SELECT * FROM integration_chats WHERE user_ref=? ORDER BY updated_at DESC LIMIT ?")
        .all(userRef, safeLimit) as Record<string, unknown>[]
    ).map((row) => this.chatRow(row));
  }

  deleteChat(userRef: string, brainSessionId: string): boolean {
    return Number(
      this.db
        .prepare("DELETE FROM integration_chats WHERE user_ref=? AND brain_session_id=?")
        .run(userRef, brainSessionId).changes,
    ) === 1;
  }

  putObjectiveBinding(binding: ObjectiveBinding): void {
    this.db
      .prepare(`
        INSERT INTO integration_objective_bindings (user_ref,goal_id,brain_objective_id,title,updated_at)
        VALUES (?,?,?,?,?)
        ON CONFLICT(user_ref,goal_id) DO UPDATE SET
          brain_objective_id=excluded.brain_objective_id,
          title=excluded.title,
          updated_at=excluded.updated_at
      `)
      .run(binding.userRef, binding.goalId, binding.brainObjectiveId, binding.title, binding.updatedAt);
  }

  getObjectiveBinding(userRef: string, goalId: string): ObjectiveBinding | undefined {
    const row = this.db
      .prepare("SELECT * FROM integration_objective_bindings WHERE user_ref=? AND goal_id=?")
      .get(userRef, goalId) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      userRef: String(row.user_ref),
      goalId: String(row.goal_id),
      brainObjectiveId: String(row.brain_objective_id),
      title: String(row.title),
      updatedAt: String(row.updated_at),
    };
  }

  updateChatAfterTurn(
    userRef: string,
    brainSessionId: string,
    patch: { title?: string; provider?: string; model?: string },
  ): void {
    const current = this.getChat(userRef, brainSessionId);
    if (!current) throw new Error("Chat does not belong to this integration user");
    this.putChat({
      ...current,
      ...(patch.title?.trim() ? { title: patch.title.trim() } : {}),
      ...(patch.provider?.trim() ? { provider: patch.provider.trim() } : {}),
      ...(patch.model?.trim() ? { model: patch.model.trim() } : {}),
      updatedAt: nowIso(),
    });
  }

  cleanupExpired(): void {
    const now = nowIso();
    this.db.prepare("DELETE FROM integration_launches WHERE expires_at <= ?").run(now);
    this.db.prepare("DELETE FROM integration_web_sessions WHERE expires_at <= ?").run(now);
  }

  close(): void {
    this.db.close();
  }

  private chatRow(row: Record<string, unknown>): ChatBinding {
    return {
      userRef: String(row.user_ref),
      brainSessionId: String(row.brain_session_id),
      title: String(row.title),
      provider: String(row.provider),
      model: String(row.model),
      ...(optional(row.goal_id) ? { goalId: String(row.goal_id) } : {}),
      ...(optional(row.brain_objective_id) ? { objectiveId: String(row.brain_objective_id) } : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}
