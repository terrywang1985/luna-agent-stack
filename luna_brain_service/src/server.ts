import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { BrainConfig } from "./config.js";
import type { AgentRunLiveEvent, AgentRunRecord } from "./agentrun/types.js";
import type { AgentRunRequest } from "./agentrun/launcher.js";
import type {
  ChatMessageRecord,
  ChatSessionRecord,
  ChatTurnInput,
  ChatTurnStarted,
  CreateChatSessionInput,
} from "./chat/types.js";
import type {
  CreateObjectiveInput,
  StartObjectiveRunInput,
} from "./objectives/manager.js";
import type {
  ObjectiveCheckpointRecord,
  ObjectiveRecord,
  ObjectiveStatus,
  ObjectiveTaskRecord,
  ObjectiveTaskStatus,
} from "./objectives/types.js";
import type {
  ConnectionKind,
  ConnectionRecord,
  CreateMcpConnectionInput,
  CreateProviderConnectionInput,
  McpConnectionRecord,
  OAuthStartResult,
} from "./connections/types.js";
import type {
  AgentEventKind,
  AgentEventPolicyRecord,
  AgentEventRecord,
  AgentEventStatus,
  AgentEventIngestResult,
  IngestAgentEventInput,
  PutAgentEventPolicyInput,
} from "./events/types.js";

export interface RunController {
  start(request: AgentRunRequest): Promise<AgentRunRecord>;
  get(runId: string): AgentRunRecord | undefined;
  list(limit?: number, mcpConnectionId?: string): AgentRunRecord[];
  events?(runId: string, afterSeq?: number, limit?: number): AgentRunLiveEvent[];
  cancel(runId: string): Promise<AgentRunRecord>;
}

export interface ConnectionController {
  createMcp(input: CreateMcpConnectionInput): McpConnectionRecord;
  createProvider(input: CreateProviderConnectionInput): ConnectionRecord;
  get(id: string): ConnectionRecord | undefined;
  list(kind?: ConnectionKind, limit?: number): ConnectionRecord[];
  delete(id: string): void;
  beginMcpOAuth(id: string): Promise<OAuthStartResult>;
  completeMcpOAuth(state: string, authorizationCode: string): Promise<McpConnectionRecord>;
  callMcpTool(
    connectionId: string,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<unknown>;
  readMcpResource(connectionId: string, uri: string): Promise<unknown>;
}

export interface ObjectiveController {
  create(input: CreateObjectiveInput): ObjectiveRecord;
  get(id: string): ObjectiveRecord | undefined;
  list(limit?: number, status?: ObjectiveStatus): ObjectiveRecord[];
  update(
    id: string,
    patch: {
      title?: string;
      description?: string;
      status?: ObjectiveStatus;
      priority?: string;
      defaultMcpConnectionId?: string;
    },
  ): ObjectiveRecord;
  createTask(
    objectiveId: string,
    input: { title: string; status?: ObjectiveTaskStatus },
  ): ObjectiveTaskRecord;
  listTasks(objectiveId: string): ObjectiveTaskRecord[];
  updateTask(
    taskId: string,
    patch: { title?: string; status?: ObjectiveTaskStatus; result?: string },
  ): ObjectiveTaskRecord;
  checkpoint(
    objectiveId: string,
    input: {
      summary: string;
      decisions?: string[];
      completed?: string[];
      nextSteps?: string[];
    },
  ): ObjectiveCheckpointRecord;
  latestCheckpoint(objectiveId: string): ObjectiveCheckpointRecord | undefined;
  loadContext(objectiveId: string): Promise<unknown>;
  startRun(objectiveId: string, input: StartObjectiveRunInput): Promise<AgentRunRecord>;
}

export interface ChatController {
  createSession(input: CreateChatSessionInput): ChatSessionRecord;
  getSession(id: string): ChatSessionRecord | undefined;
  listSessions(limit?: number): ChatSessionRecord[];
  renameSession(sessionId: string, title: string): ChatSessionRecord;
  setSessionHarness(sessionId: string, harness: string): ChatSessionRecord;
  deleteSession(sessionId: string): Promise<void>;
  messages(sessionId: string): Promise<ChatMessageRecord[]>;
  turn(sessionId: string, input: ChatTurnInput): Promise<ChatTurnStarted>;
}

export interface EventController {
  ingest(input: IngestAgentEventInput): AgentEventIngestResult;
  get(id: string): AgentEventRecord | undefined;
  list(limit?: number, status?: AgentEventStatus): AgentEventRecord[];
  resolve(id: string, status: "consumed" | "ignored"): AgentEventRecord;
  listPolicies(): AgentEventPolicyRecord[];
  putPolicy(kind: AgentEventKind, input: PutAgentEventPolicyInput): AgentEventPolicyRecord;
}

export interface ServerDependencies {
  config: BrainConfig;
  runs: RunController;
  objectives?: ObjectiveController;
  connections?: ConnectionController;
  chat?: ChatController;
  events?: EventController;
  harness?: string;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

function authorized(req: IncomingMessage, expected: string | undefined): boolean {
  if (!expected) return false;
  const header = req.headers.authorization ?? "";
  const prefix = "Bearer ";
  if (!header.startsWith(prefix)) return false;
  const actual = Buffer.from(header.slice(prefix.length));
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

async function readJson<T>(req: IncomingMessage, maxBytes = 512 * 1024): Promise<T> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > maxBytes) throw new Error("request body is too large");
    chunks.push(buffer);
  }
  if (!chunks.length) throw new Error("request body is required");
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}

function pathId(pathname: string, prefix: string, suffix = ""): string | undefined {
  const match = pathname.match(new RegExp(`^${prefix}/([^/]+)${suffix}$`));
  return match?.[1] ? decodeURIComponent(match[1]) : undefined;
}

export function createBrainServer({
  config,
  runs,
  objectives,
  connections,
  chat,
  events,
  harness = "dsh",
}: ServerDependencies): Server {
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

      if (req.method === "GET" && url.pathname === "/healthz") {
        json(res, 200, { ok: true, service: "luna-brain-service", version: "0.1.0" });
        return;
      }

      if (req.method === "GET" && url.pathname === "/readyz") {
        const ready = Boolean(config.brainControlToken && connections);
        json(res, ready ? 200 : 503, {
          ready,
          harness,
          durableAgentRuns: true,
          objectiveMode: Boolean(objectives),
          connectionLayer: Boolean(connections),
          chatMode: Boolean(chat),
          eventInboxMode: Boolean(events),
          controlAuthConfigured: Boolean(config.brainControlToken),
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/info") {
        json(res, 200, {
          service: "luna-brain-service",
          contractVersion: "brain-service-v1alpha1",
          harness,
          role: "independent-mcp-brain",
          agentRunPersistence: "sqlite",
          objectiveOwnership: ["brain", "external"],
          connectionKinds: ["mcp", "provider"],
          durableChat: Boolean(chat),
          durableEventInbox: Boolean(events),
        });
        return;
      }

      // OAuth callback is reached by the user's browser and is protected by the
      // high-entropy one-time state stored only as a hash in the public table.
      if (req.method === "GET" && url.pathname === "/v1/oauth/mcp/callback") {
        if (!connections) {
          json(res, 503, { error: "connection_layer_not_configured" });
          return;
        }
        const oauthError = (url.searchParams.get("error") ?? "").trim();
        if (oauthError) {
          json(res, 400, {
            error: "oauth_authorization_failed",
            oauth_error: oauthError,
            description: url.searchParams.get("error_description") ?? undefined,
          });
          return;
        }
        const state = (url.searchParams.get("state") ?? "").trim();
        const code = (url.searchParams.get("code") ?? "").trim();
        if (!state || !code) {
          json(res, 400, { error: "oauth_callback_requires_code_and_state" });
          return;
        }
        const connection = await connections.completeMcpOAuth(state, code);
        if (config.oauthSuccessRedirectUrl) {
          res.statusCode = 302;
          res.setHeader("Location", config.oauthSuccessRedirectUrl);
          res.setHeader("Cache-Control", "no-store");
          res.end();
          return;
        }
        json(res, 200, {
          ok: true,
          connection,
          message: "MCP authorization completed. This window can be closed.",
        });
        return;
      }

      if (
        url.pathname.startsWith("/v1/runs") ||
        url.pathname.startsWith("/v1/objectives") ||
        url.pathname.startsWith("/v1/objective-tasks") ||
        url.pathname.startsWith("/v1/connections") ||
        url.pathname.startsWith("/v1/chat") ||
        url.pathname.startsWith("/v1/events") ||
        url.pathname.startsWith("/v1/event-policies")
      ) {
        if (!authorized(req, config.brainControlToken)) {
          json(res, 401, { error: "brain_control_authorization_required" });
          return;
        }
      }

      if (url.pathname.startsWith("/v1/events") || url.pathname.startsWith("/v1/event-policies")) {
        if (!events) {
          json(res, 503, { error: "event_inbox_not_configured" });
          return;
        }

        if (url.pathname === "/v1/events") {
          if (req.method === "POST") {
            const result = events.ingest(await readJson<IngestAgentEventInput>(req, 32 * 1024));
            json(res, result.outcome === "created" ? 201 : 200, result);
            return;
          }
          if (req.method === "GET") {
            const limit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
            const rawStatus = (url.searchParams.get("status") ?? "").trim();
            if (rawStatus && !["pending", "consumed", "ignored"].includes(rawStatus)) {
              json(res, 400, { error: "agent_event_status_invalid" });
              return;
            }
            json(res, 200, {
              events: events.list(
                Number.isInteger(limit) ? limit : 100,
                (rawStatus || undefined) as AgentEventStatus | undefined,
              ),
            });
            return;
          }
        }

        const resolveEventId = pathId(url.pathname, "/v1/events", "/resolve");
        if (resolveEventId && req.method === "POST") {
          const input = await readJson<{ status?: string }>(req, 8 * 1024);
          if (input.status !== "consumed" && input.status !== "ignored") {
            json(res, 400, { error: "agent_event_resolution_status_invalid" });
            return;
          }
          json(res, 200, { event: events.resolve(resolveEventId, input.status) });
          return;
        }

        const eventId = pathId(url.pathname, "/v1/events");
        if (eventId && req.method === "GET") {
          const event = events.get(eventId);
          if (!event) {
            json(res, 404, { error: "agent_event_not_found" });
            return;
          }
          json(res, 200, { event });
          return;
        }

        if (url.pathname === "/v1/event-policies" && req.method === "GET") {
          json(res, 200, { policies: events.listPolicies(), automaticWakeEnabled: false });
          return;
        }

        const policyKind = pathId(url.pathname, "/v1/event-policies");
        if (policyKind && req.method === "PUT") {
          json(res, 200, {
            policy: events.putPolicy(
              policyKind as AgentEventKind,
              await readJson<PutAgentEventPolicyInput>(req, 8 * 1024),
            ),
            automaticWakeEnabled: false,
          });
          return;
        }
      }

      if (url.pathname.startsWith("/v1/chat")) {
        if (!chat) {
          json(res, 503, { error: "chat_mode_not_configured" });
          return;
        }

        if (url.pathname === "/v1/chat/sessions") {
          if (req.method === "POST") {
            json(res, 201, {
              session: chat.createSession(await readJson<CreateChatSessionInput>(req)),
            });
            return;
          }
          if (req.method === "GET") {
            const limit = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
            json(res, 200, {
              sessions: chat.listSessions(Number.isInteger(limit) ? limit : 50),
            });
            return;
          }
        }

        const messageSessionId = pathId(url.pathname, "/v1/chat/sessions", "/messages");
        if (messageSessionId && req.method === "GET") {
          json(res, 200, { messages: await chat.messages(messageSessionId) });
          return;
        }

        const turnSessionId = pathId(url.pathname, "/v1/chat/sessions", "/turns");
        if (turnSessionId && req.method === "POST") {
          json(res, 202, await chat.turn(turnSessionId, await readJson<ChatTurnInput>(req)));
          return;
        }

        const chatSessionId = pathId(url.pathname, "/v1/chat/sessions");
        if (chatSessionId && req.method === "GET") {
          const session = chat.getSession(chatSessionId);
          if (!session) {
            json(res, 404, { error: "chat_session_not_found" });
            return;
          }
          json(res, 200, { session });
          return;
        }
        if (chatSessionId && req.method === "PATCH") {
          const input = await readJson<{ title?: string; harness?: string }>(req, 8 * 1024);
          const title = input.title?.trim();
          const harness = input.harness?.trim();
          if (!title && !harness) {
            json(res, 400, { error: "chat_patch_required" });
            return;
          }
          let session = chat.getSession(chatSessionId);
          if (!session) {
            json(res, 404, { error: "chat_session_not_found" });
            return;
          }
          if (title) session = chat.renameSession(chatSessionId, title);
          if (harness) session = chat.setSessionHarness(chatSessionId, harness);
          json(res, 200, { session });
          return;
        }
        if (chatSessionId && req.method === "DELETE") {
          await chat.deleteSession(chatSessionId);
          json(res, 200, { ok: true, id: chatSessionId });
          return;
        }
      }

      if (url.pathname.startsWith("/v1/connections")) {
        if (!connections) {
          json(res, 503, { error: "connection_layer_not_configured" });
          return;
        }

        if (url.pathname === "/v1/connections/mcp" && req.method === "POST") {
          const connection = connections.createMcp(await readJson<CreateMcpConnectionInput>(req));
          json(res, 201, { connection });
          return;
        }

        if (url.pathname === "/v1/connections/provider" && req.method === "POST") {
          const connection = connections.createProvider(
            await readJson<CreateProviderConnectionInput>(req),
          );
          json(res, 201, { connection });
          return;
        }

        if (url.pathname === "/v1/connections" && req.method === "GET") {
          const kindRaw = (url.searchParams.get("kind") ?? "").trim();
          if (kindRaw && kindRaw !== "mcp" && kindRaw !== "provider") {
            json(res, 400, { error: "invalid_connection_kind" });
            return;
          }
          const limit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
          json(res, 200, {
            connections: connections.list(
              (kindRaw || undefined) as ConnectionKind | undefined,
              Number.isInteger(limit) ? limit : 100,
            ),
          });
          return;
        }

        const oauthStartConnectionId = pathId(url.pathname, "/v1/connections", "/oauth/start");
        if (oauthStartConnectionId && req.method === "POST") {
          json(res, 200, await connections.beginMcpOAuth(oauthStartConnectionId));
          return;
        }

        const mcpCallConnectionId = pathId(url.pathname, "/v1/connections", "/mcp/call");
        if (mcpCallConnectionId && req.method === "POST") {
          const input = await readJson<{
            toolName?: string;
            args?: Record<string, unknown>;
          }>(req);
          const toolName = input.toolName?.trim() ?? "";
          if (!toolName) {
            json(res, 400, { error: "mcp_tool_name_required" });
            return;
          }
          json(res, 200, {
            result: await connections.callMcpTool(
              mcpCallConnectionId,
              toolName,
              input.args ?? {},
            ),
          });
          return;
        }

        const resourceConnectionId = pathId(url.pathname, "/v1/connections", "/mcp/resource");
        if (resourceConnectionId && req.method === "POST") {
          const input = await readJson<{ uri?: string }>(req);
          const uri = input.uri?.trim() ?? "";
          if (!uri) {
            json(res, 400, { error: "mcp_resource_uri_required" });
            return;
          }
          json(res, 200, {
            result: await connections.readMcpResource(resourceConnectionId, uri),
          });
          return;
        }

        const connectionId = pathId(url.pathname, "/v1/connections");
        if (connectionId && req.method === "GET") {
          const connection = connections.get(connectionId);
          if (!connection) {
            json(res, 404, { error: "connection_not_found" });
            return;
          }
          json(res, 200, { connection });
          return;
        }
        if (connectionId && req.method === "DELETE") {
          connections.delete(connectionId);
          json(res, 200, { ok: true, id: connectionId });
          return;
        }
      }

      if (url.pathname.startsWith("/v1/runs")) {
        if (req.method === "POST" && url.pathname === "/v1/runs") {
          const request = await readJson<AgentRunRequest>(req);
          json(res, 202, { run: await runs.start(request) });
          return;
        }

        if (req.method === "GET" && url.pathname === "/v1/runs") {
          const limit = Number.parseInt(url.searchParams.get("limit") ?? "20", 10);
          const mcpConnectionId = (url.searchParams.get("mcp_connection_id") ?? "").trim();
          json(res, 200, {
            runs: runs.list(Number.isInteger(limit) ? limit : 20, mcpConnectionId || undefined),
          });
          return;
        }

        const eventsRunId = pathId(url.pathname, "/v1/runs", "/events");
        if (req.method === "GET" && eventsRunId) {
          const run = runs.get(eventsRunId);
          if (!run) {
            json(res, 404, { error: "agent_run_not_found" });
            return;
          }
          const after = Number.parseInt(url.searchParams.get("after") ?? "0", 10);
          const limit = Number.parseInt(url.searchParams.get("limit") ?? "200", 10);
          if (!runs.events) {
            json(res, 501, { error: "agent_run_events_not_supported" });
            return;
          }
          const events = runs.events(
            eventsRunId,
            Number.isInteger(after) && after > 0 ? after : 0,
            Number.isInteger(limit) ? limit : 200,
          );
          json(res, 200, { run, events, nextSeq: events.at(-1)?.seq ?? Math.max(0, after || 0) });
          return;
        }

        const cancelRunId = pathId(url.pathname, "/v1/runs", "/cancel");
        if (req.method === "POST" && cancelRunId) {
          json(res, 200, { run: await runs.cancel(cancelRunId) });
          return;
        }

        const runId = pathId(url.pathname, "/v1/runs");
        if (req.method === "GET" && runId) {
          const run = runs.get(runId);
          if (!run) {
            json(res, 404, { error: "agent_run_not_found" });
            return;
          }
          json(res, 200, { run });
          return;
        }
      }

      if (url.pathname.startsWith("/v1/objectives") || url.pathname.startsWith("/v1/objective-tasks")) {
        if (!objectives) {
          json(res, 503, { error: "objective_mode_not_configured" });
          return;
        }

        if (url.pathname === "/v1/objectives") {
          if (req.method === "POST") {
            json(res, 201, { objective: objectives.create(await readJson<CreateObjectiveInput>(req)) });
            return;
          }
          if (req.method === "GET") {
            const limit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
            const status = (url.searchParams.get("status") ?? "").trim() as ObjectiveStatus;
            json(res, 200, {
              objectives: objectives.list(Number.isInteger(limit) ? limit : 100, status || undefined),
            });
            return;
          }
        }

        const objectiveId = pathId(url.pathname, "/v1/objectives");
        if (objectiveId) {
          if (req.method === "GET") {
            const objective = objectives.get(objectiveId);
            if (!objective) {
              json(res, 404, { error: "objective_not_found" });
              return;
            }
            json(res, 200, { objective });
            return;
          }
          if (req.method === "PATCH") {
            json(res, 200, { objective: objectives.update(objectiveId, await readJson(req)) });
            return;
          }
        }

        const taskObjectiveId = pathId(url.pathname, "/v1/objectives", "/tasks");
        if (taskObjectiveId) {
          if (req.method === "GET") {
            json(res, 200, { tasks: objectives.listTasks(taskObjectiveId) });
            return;
          }
          if (req.method === "POST") {
            json(res, 201, { task: objectives.createTask(taskObjectiveId, await readJson(req)) });
            return;
          }
        }

        const taskId = pathId(url.pathname, "/v1/objective-tasks");
        if (req.method === "PATCH" && taskId) {
          json(res, 200, { task: objectives.updateTask(taskId, await readJson(req)) });
          return;
        }

        const checkpointObjectiveId = pathId(url.pathname, "/v1/objectives", "/checkpoints");
        if (checkpointObjectiveId && req.method === "POST") {
          json(res, 201, {
            checkpoint: objectives.checkpoint(checkpointObjectiveId, await readJson(req)),
          });
          return;
        }

        const latestCheckpointObjectiveId = pathId(url.pathname, "/v1/objectives", "/checkpoint");
        if (latestCheckpointObjectiveId && req.method === "GET") {
          json(res, 200, { checkpoint: objectives.latestCheckpoint(latestCheckpointObjectiveId) ?? null });
          return;
        }

        const contextObjectiveId = pathId(url.pathname, "/v1/objectives", "/context");
        if (contextObjectiveId && req.method === "GET") {
          json(res, 200, { context: await objectives.loadContext(contextObjectiveId) });
          return;
        }

        const runObjectiveId = pathId(url.pathname, "/v1/objectives", "/runs");
        if (runObjectiveId && req.method === "POST") {
          json(res, 202, {
            run: await objectives.startRun(runObjectiveId, await readJson<StartObjectiveRunInput>(req)),
          });
          return;
        }
      }

      json(res, 404, { error: "not_found" });
    })().catch((error) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      json(res, 400, {
        error: "brain_request_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    });
  });
}
