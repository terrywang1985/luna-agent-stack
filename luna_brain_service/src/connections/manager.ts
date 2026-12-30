import { randomBytes, timingSafeEqual } from "node:crypto";
import { auth, type AuthResult } from "@modelcontextprotocol/sdk/client/auth.js";
import { OpenAICompatibleProvider } from "../provider/openai-compatible.js";
import type { ProviderClient } from "../provider/types.js";
import { McpConnectionClient } from "../mcp/computer-client.js";
import type { McpRunConnection, ProviderRunConnection } from "../agentrun/types.js";
import { PersistentMcpOAuthProvider } from "./oauth-provider.js";
import { ConnectionStore } from "./store.js";
import type {
  ConnectionKind,
  ConnectionRecord,
  CreateMcpConnectionInput,
  CreateProviderConnectionInput,
  McpConnectionRecord,
  OAuthStartResult,
  ProviderConnectionRecord,
} from "./types.js";

export type McpAuthFunction = typeof auth;

function nowIso(): string {
  return new Date().toISOString();
}

function requireUrl(value: string, field: string): string {
  const trimmed = value.trim().replace(/\/$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${field} must be an absolute URL`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`${field} must use http or https`);
  }
  return trimmed;
}

export class ConnectionManager {
  constructor(
    private readonly store: ConnectionStore,
    private readonly publicBaseUrl?: string,
    private readonly authFn: McpAuthFunction = auth,
  ) {}

  createMcp(input: CreateMcpConnectionInput): McpConnectionRecord {
    const name = input.name.trim();
    if (!name) throw new Error("MCP connection name is required");
    const endpoint = requireUrl(input.endpoint, "MCP endpoint");
    if (input.authType === "bearer" && !input.bearerToken?.trim()) {
      throw new Error("bearerToken is required for bearer MCP connection");
    }
    if (input.authType === "oauth" && !this.publicBaseUrl) {
      throw new Error("BRAIN_PUBLIC_BASE_URL is required before creating OAuth MCP connections");
    }
    const createdAt = nowIso();
    const record: McpConnectionRecord = {
      id: `mcp-${crypto.randomUUID()}`,
      kind: "mcp",
      name,
      status: input.authType === "oauth" ? "authorizing" : "ready",
      endpoint,
      authType: input.authType,
      ...(input.scope?.trim() ? { scope: input.scope.trim() } : {}),
      createdAt,
      updatedAt: createdAt,
    };
    this.store.createMcp(record, {
      ...(input.authType === "bearer" ? { bearerToken: input.bearerToken!.trim() } : {}),
      ...(input.authType === "oauth"
        ? {
            oauth: {
              ...(input.oauthClientInformation
                ? { clientInformation: input.oauthClientInformation }
                : {}),
            },
          }
        : {}),
    });
    return record;
  }

  createProvider(input: CreateProviderConnectionInput): ProviderConnectionRecord {
    const name = input.name.trim();
    const provider = input.provider.trim();
    const defaultModel = input.defaultModel.trim();
    if (!name || !provider || !defaultModel) {
      throw new Error("Provider connection name, provider and defaultModel are required");
    }
    if ((input.authType === "api_key" || input.authType === "managed") && !input.apiKey?.trim()) {
      throw new Error(input.authType === "managed" ? "managed grant is required" : "apiKey is required for api_key provider connection");
    }
    const createdAt = nowIso();
    const record: ProviderConnectionRecord = {
      id: `provider-${crypto.randomUUID()}`,
      kind: "provider",
      name,
      status: "ready",
      provider,
      baseUrl: requireUrl(input.baseUrl, "Provider baseUrl"),
      authType: input.authType,
      defaultModel,
      createdAt,
      updatedAt: createdAt,
    };
    this.store.createProvider(record, {
      ...((input.authType === "api_key" || input.authType === "managed") ? { apiKey: input.apiKey!.trim() } : {}),
    });
    return record;
  }

  get(id: string): ConnectionRecord | undefined {
    return this.store.get(id);
  }

  list(kind?: ConnectionKind, limit = 100): ConnectionRecord[] {
    return this.store.list(kind, limit);
  }

  delete(id: string): void {
    this.store.delete(id);
  }

  async beginMcpOAuth(id: string): Promise<OAuthStartResult> {
    const connection = this.requireMcp(id);
    if (connection.authType !== "oauth") throw new Error("MCP connection is not OAuth-based");
    const state = randomBytes(32).toString("base64url");
    const secret = this.store.getMcpSecret(id);
    const oauthState = { ...(secret.oauth ?? {}), state };
    delete oauthState.tokens;
    delete oauthState.codeVerifier;
    this.store.setMcpSecret(id, { ...secret, oauth: oauthState });
    this.store.setOAuthState(id, state);
    const provider = this.oauthProvider(connection);
    try {
      const result = await this.authFn(provider, {
        serverUrl: connection.endpoint,
        ...(connection.scope ? { scope: connection.scope } : {}),
      });
      if (result === "AUTHORIZED") {
        provider.clearTransientState();
        this.store.setOAuthState(id);
        return { connection: this.store.updateStatus(id, "ready") as McpConnectionRecord, authorized: true };
      }
      const authorizationUrl = provider.authorizationUrl?.toString();
      if (!authorizationUrl) throw new Error("OAuth SDK requested redirect without an authorization URL");
      return {
        connection: this.store.updateStatus(id, "authorizing") as McpConnectionRecord,
        authorizationUrl,
        authorized: false,
      };
    } catch (error) {
      this.store.updateStatus(id, "error", error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  async completeMcpOAuth(state: string, authorizationCode: string): Promise<McpConnectionRecord> {
    const connection = this.store.findMcpByOAuthState(state);
    if (!connection) throw new Error("Unknown or expired OAuth state");
    const expected = this.store.getMcpSecret(connection.id).oauth?.state;
    if (!expected || !same(expected, state)) throw new Error("OAuth state validation failed");
    const provider = this.oauthProvider(connection);
    try {
      const result: AuthResult = await this.authFn(provider, {
        serverUrl: connection.endpoint,
        authorizationCode,
        ...(connection.scope ? { scope: connection.scope } : {}),
      });
      if (result !== "AUTHORIZED") throw new Error("OAuth callback did not complete authorization");
      provider.clearTransientState();
      this.store.setOAuthState(connection.id);
      return this.store.updateStatus(connection.id, "ready") as McpConnectionRecord;
    } catch (error) {
      this.store.updateStatus(connection.id, "error", error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  async resolveMcpRunConnection(id: string, allowedTools: string[]): Promise<McpRunConnection> {
    const connection = this.requireMcp(id);
    if (connection.status === "disabled") throw new Error(`MCP connection is disabled: ${id}`);
    if (!allowedTools.length) throw new Error("AgentRun MCP connection requires at least one allowed tool");
    if (connection.authType === "none") {
      return { id, endpoint: connection.endpoint, allowedTools };
    }
    if (connection.authType === "bearer") {
      const bearerToken = this.store.getMcpSecret(id).bearerToken;
      if (!bearerToken) throw new Error(`Bearer token is missing for MCP connection: ${id}`);
      return { id, endpoint: connection.endpoint, accessToken: bearerToken, allowedTools };
    }

    const provider = this.oauthProvider(connection);
    const result = await this.authFn(provider, {
      serverUrl: connection.endpoint,
      ...(connection.scope ? { scope: connection.scope } : {}),
    });
    if (result !== "AUTHORIZED") {
      const authorizationUrl = provider.authorizationUrl?.toString();
      this.store.updateStatus(id, "authorizing", "OAuth reauthorization is required");
      throw new Error(
        authorizationUrl
          ? `MCP OAuth authorization required: ${authorizationUrl}`
          : "MCP OAuth authorization required",
      );
    }
    this.store.updateStatus(id, "ready");
    return { id, endpoint: connection.endpoint, authProvider: provider, allowedTools };
  }

  resolveProviderRunConnection(id: string, modelOverride?: string): ProviderRunConnection {
    const connection = this.requireProvider(id);
    if (connection.status !== "ready") throw new Error(`Provider connection is not ready: ${id}`);
    const apiKey = this.store.getProviderSecret(id).apiKey;
    if (!apiKey) throw new Error(connection.authType === "managed" ? `Managed grant is missing for provider connection: ${id}` : `API key is missing for provider connection: ${id}`);
    return {
      id,
      provider: connection.provider,
      mode: connection.authType === "managed" ? "managed" : "byok",
      ...(connection.authType === "managed" ? { managedPolicy: "external_fail_closed" as const } : {}),
      model: modelOverride?.trim() || connection.defaultModel,
      baseUrl: connection.baseUrl,
      accessToken: apiKey,
    };
  }

  async callMcpTool(
    connectionId: string,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const runtime = await this.resolveMcpRunConnection(connectionId, [toolName]);
    const client = await McpConnectionClient.connectHttp({
      endpoint: runtime.endpoint,
      ...(runtime.accessToken ? { accessToken: runtime.accessToken } : {}),
      ...(runtime.authProvider ? { authProvider: runtime.authProvider } : {}),
      clientName: "luna-brain-objective-connector",
      clientVersion: "0.1.0",
    });
    try {
      return await client.callTool(toolName, args);
    } finally {
      await client.close();
    }
  }

  async readMcpResource(connectionId: string, uri: string): Promise<unknown> {
    const runtime = await this.resolveMcpRunConnection(connectionId, ["artifact.read"]);
    const client = await McpConnectionClient.connectHttp({
      endpoint: runtime.endpoint,
      ...(runtime.accessToken ? { accessToken: runtime.accessToken } : {}),
      ...(runtime.authProvider ? { authProvider: runtime.authProvider } : {}),
      clientName: "luna-brain-resource-reader",
      clientVersion: "0.1.0",
    });
    try {
      return await client.readResource(uri);
    } finally {
      await client.close();
    }
  }

  createProviderClient(id: string, modelOverride?: string): { connection: ProviderRunConnection; client: ProviderClient } {
    const connection = this.resolveProviderRunConnection(id, modelOverride);
    return {
      connection,
      client: new OpenAICompatibleProvider({
        baseUrl: connection.baseUrl,
        accessToken: connection.accessToken,
      }),
    };
  }

  private oauthProvider(connection: McpConnectionRecord): PersistentMcpOAuthProvider {
    if (!this.publicBaseUrl) throw new Error("BRAIN_PUBLIC_BASE_URL is required for MCP OAuth");
    const callback = `${this.publicBaseUrl.replace(/\/$/, "")}/v1/oauth/mcp/callback`;
    return new PersistentMcpOAuthProvider(this.store, connection, callback);
  }

  private requireMcp(id: string): McpConnectionRecord {
    const record = this.store.get(id);
    if (!record) throw new Error(`Unknown connection: ${id}`);
    if (record.kind !== "mcp") throw new Error(`Connection is not MCP: ${id}`);
    return record;
  }

  private requireProvider(id: string): ProviderConnectionRecord {
    const record = this.store.get(id);
    if (!record) throw new Error(`Unknown connection: ${id}`);
    if (record.kind !== "provider") throw new Error(`Connection is not provider: ${id}`);
    return record;
  }
}

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
