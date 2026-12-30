import type {
  BrainChatMessage,
  BrainChatSession,
  BrainConnection,
  BrainObjective,
  BrainRun,
  BrainRunEvent,
} from "./types.js";

export class BrainHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Brain API ${status}: ${body.slice(0, 300)}`);
  }
}

export class BrainClient {
  constructor(
    private readonly baseUrl: string,
    private readonly controlToken: string,
  ) {
    if (!baseUrl.trim() || !controlToken.trim()) {
      throw new Error("BrainClient requires base URL and control token");
    }
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await fetch(`${this.baseUrl.replace(/\/$/, "")}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.controlToken}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    if (!response.ok) throw new BrainHttpError(response.status, text);
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  }

  async createMcpConnection(input: {
    name: string;
    endpoint: string;
    bearerToken?: string;
    oauthClientId?: string;
  }): Promise<BrainConnection> {
    if (input.bearerToken?.trim() && input.oauthClientId?.trim()) {
      throw new Error("MCP connection cannot use bearerToken and oauthClientId together");
    }
    const authType = input.bearerToken?.trim() ? "bearer" : "oauth";
    const result = await this.request<{ connection: BrainConnection }>(
      "POST",
      "/v1/connections/mcp",
      {
        name: input.name,
        endpoint: input.endpoint,
        authType,
        ...(input.bearerToken ? { bearerToken: input.bearerToken } : {}),
        ...(input.oauthClientId
          ? { oauthClientInformation: { client_id: input.oauthClientId } }
          : {}),
      },
    );
    return result.connection;
  }

  async createProviderConnection(input: {
    name: string;
    provider: string;
    baseUrl: string;
    defaultModel: string;
    proxyToken: string;
  }): Promise<BrainConnection> {
    const result = await this.request<{ connection: BrainConnection }>(
      "POST",
      "/v1/connections/provider",
      {
        name: input.name,
        provider: input.provider,
        baseUrl: input.baseUrl,
        authType: input.provider === "luna-free" ? "managed" : "api_key",
        defaultModel: input.defaultModel,
        apiKey: input.proxyToken,
      },
    );
    return result.connection;
  }

  async getConnection(id: string): Promise<BrainConnection | undefined> {
    try {
      const result = await this.request<{ connection: BrainConnection }>(
        "GET",
        `/v1/connections/${encodeURIComponent(id)}`,
      );
      return result.connection;
    } catch (error) {
      if (error instanceof BrainHttpError && error.status === 404) return undefined;
      throw error;
    }
  }

  async deleteConnection(id: string): Promise<void> {
    try {
      await this.request<unknown>("DELETE", `/v1/connections/${encodeURIComponent(id)}`);
    } catch (error) {
      if (error instanceof BrainHttpError && error.status === 404) return;
      throw error;
    }
  }

  async startMcpOAuth(id: string): Promise<{
    connection: BrainConnection;
    authorizationUrl?: string;
    authorized: boolean;
  }> {
    return this.request(
      "POST",
      `/v1/connections/${encodeURIComponent(id)}/oauth/start`,
    );
  }

  async callMcpTool(
    connectionId: string,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const result = await this.request<{ result: unknown }>(
      "POST",
      `/v1/connections/${encodeURIComponent(connectionId)}/mcp/call`,
      { toolName, args },
    );
    return result.result;
  }

  async readMcpResource(connectionId: string, uri: string): Promise<unknown> {
    const result = await this.request<{ result: unknown }>(
      "POST",
      `/v1/connections/${encodeURIComponent(connectionId)}/mcp/resource`,
      { uri },
    );
    return result.result;
  }

  async createExternalGoalObjective(input: {
    title: string;
    goalId: string;
    mcpConnectionId: string;
  }): Promise<BrainObjective> {
    const result = await this.request<{ objective: BrainObjective }>("POST", "/v1/objectives", {
      ownership: "external",
      title: input.title,
      externalRef: { connector: "luna-cloud", kind: "goal", id: input.goalId },
      defaultMcpConnectionId: input.mcpConnectionId,
    });
    return result.objective;
  }

  async getObjective(id: string): Promise<BrainObjective | undefined> {
    try {
      const result = await this.request<{ objective: BrainObjective }>(
        "GET",
        `/v1/objectives/${encodeURIComponent(id)}`,
      );
      return result.objective;
    } catch (error) {
      if (error instanceof BrainHttpError && error.status === 404) return undefined;
      throw error;
    }
  }

  async getChatSession(id: string): Promise<BrainChatSession | undefined> {
    try {
      const result = await this.request<{ session: BrainChatSession }>(
        "GET",
        `/v1/chat/sessions/${encodeURIComponent(id)}`,
      );
      return result.session;
    } catch (error) {
      if (error instanceof BrainHttpError && error.status === 404) return undefined;
      throw error;
    }
  }

  async renameChatSession(id: string, title: string): Promise<BrainChatSession> {
    const result = await this.request<{ session: BrainChatSession }>(
      "PATCH",
      `/v1/chat/sessions/${encodeURIComponent(id)}`,
      { title },
    );
    return result.session;
  }

  async setChatHarness(id: string, harness: string): Promise<BrainChatSession> {
    const result = await this.request<{ session: BrainChatSession }>(
      "PATCH",
      `/v1/chat/sessions/${encodeURIComponent(id)}`,
      { harness },
    );
    return result.session;
  }

  async deleteChatSession(id: string): Promise<void> {
    try {
      await this.request<{ ok: boolean }>("DELETE", `/v1/chat/sessions/${encodeURIComponent(id)}`);
    } catch (error) {
      if (error instanceof BrainHttpError && error.status === 404) return;
      throw error;
    }
  }

  async createChat(input: {
    title: string;
    harness?: string;
    mcpConnectionId: string;
    allowedTools: string[];
    providerConnectionId: string;
    model: string;
    objectiveId?: string;
  }): Promise<BrainChatSession> {
    const result = await this.request<{ session: BrainChatSession }>(
      "POST",
      "/v1/chat/sessions",
      input,
    );
    return result.session;
  }

  async messages(sessionId: string): Promise<BrainChatMessage[]> {
    const result = await this.request<{ messages: BrainChatMessage[] }>(
      "GET",
      `/v1/chat/sessions/${encodeURIComponent(sessionId)}/messages`,
    );
    return result.messages;
  }

  async startTurn(
    sessionId: string,
    input: { message: string; providerConnectionId?: string; model?: string; policy?: string },
  ): Promise<{ run: BrainRun }> {
    const result = await this.request<{ run: BrainRun } & Record<string, unknown>>(
      "POST",
      `/v1/chat/sessions/${encodeURIComponent(sessionId)}/turns`,
      input,
    );
    return { run: result.run };
  }

  async listRuns(limit = 50): Promise<BrainRun[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const result = await this.request<{ runs: BrainRun[] }>("GET", `/v1/runs?limit=${safeLimit}`);
    return result.runs;
  }

  async getRun(runId: string): Promise<BrainRun | undefined> {
    try {
      const result = await this.request<{ run: BrainRun }>(
        "GET",
        `/v1/runs/${encodeURIComponent(runId)}`,
      );
      return result.run;
    } catch (error) {
      if (error instanceof BrainHttpError && error.status === 404) return undefined;
      throw error;
    }
  }

  async getRunEvents(runId: string, after = 0): Promise<{ run: BrainRun; events: BrainRunEvent[]; nextSeq: number }> {
    return this.request<{ run: BrainRun; events: BrainRunEvent[]; nextSeq: number }>(
      "GET",
      `/v1/runs/${encodeURIComponent(runId)}/events?after=${Math.max(0, after)}&limit=512`,
    );
  }

  async cancelRun(runId: string): Promise<BrainRun> {
    const result = await this.request<{ run: BrainRun }>(
      "POST",
      `/v1/runs/${encodeURIComponent(runId)}/cancel`,
    );
    return result.run;
  }
}
