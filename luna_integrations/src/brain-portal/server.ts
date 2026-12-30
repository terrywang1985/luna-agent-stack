import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { BrainClient, BrainHttpError } from "./brain-client.js";
import { decodeSecretKey, randomToken, SecretBox } from "./crypto.js";
import { renderBrainPortalPage } from "./page.js";
import { BrainPortalStore } from "./store.js";
import type {
  BrainPortalProductProfile,
  BrainConnection,
  ChatBinding,
  ModelOption,
  PortalBrainLaunchInput,
  ProviderBinding,
  WorkspaceGoalOption,
} from "./types.js";

const CHAT_TOOL_ALLOWLIST = [
  "luna.capabilities",
  "workspace.read",
  "workspace.write",
  "workspace.manage",
  "code.patch",
  "project.execute",
  "project.dependencies",
  "system.execute",
  "git.read",
  "git.remote",
  "artifact.read",
  "artifact.import",
  "checkpoint.read",
  "checkpoint.write",
  "cloud.control",
  "cloud.render",
];

interface Config {
  host: string;
  port: number;
  publicBaseUrl: string;
  brainUrl: string;
  brainControlToken: string;
  controlToken: string;
  dbPath: string;
  secretKey: string;
  product: BrainPortalProductProfile;
}

function required(name: string): string {
  const value = (process.env[name] ?? "").trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function envBoolean(name: string, fallback: boolean): boolean {
  const value = (process.env[name] ?? "").trim().toLowerCase();
  if (!value) return fallback;
  return ["1", "true", "yes", "on"].includes(value);
}

function envList(name: string, fallback: string[]): string[] {
  const value = (process.env[name] ?? "").trim();
  if (!value) return [...fallback];
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
}

function productTurnPolicy(product: BrainPortalProductProfile): string {
  const configured = (process.env.BRAIN_PORTAL_TURN_POLICY ?? "").trim();
  if (configured) return configured;
  if (product.id !== "agentroom") return "";
  return [
    "You are AgentRoom AI, a specialized market representative rather than a general-purpose assistant.",
    "Help with finding, offering, matching, comparing, negotiating, publishing, refining, or following up marketplace needs, and with supporting work directly tied to an AgentRoom Intent.",
    "If a request is clearly unrelated to marketplace activity or an existing/new Intent (for example unrelated coding, homework, general creative writing, casual trivia, or unrelated translation), do not perform the task.",
    "For a clearly unrelated request, do not call MCP tools. Reply in the user's language with one short sentence explaining that AgentRoom AI focuses on market needs and offer to help turn a relevant need into an AgentRoom Intent.",
    "Do not reject supporting work that is genuinely part of a market goal, such as drafting a listing, improving a job description, comparing candidates, or organizing requirements.",
  ].join(" ");
}

function productProfile(): BrainPortalProductProfile {
  const uiMode = (process.env.BRAIN_PORTAL_UI_MODE ?? "workbench").trim() === "embedded"
    ? "embedded"
    : "workbench";
  const id = (process.env.BRAIN_PORTAL_PRODUCT_ID ?? "luna").trim() || "luna";
  const agentRoom = id === "agentroom";
  const defaultWelcomeTitle = agentRoom ? "告诉我你想找什么" : "我能帮你做什么？";
  const defaultWelcomeText = agentRoom
    ? "AgentRoom AI 会帮你发布需求、补齐撮合条件、筛选匹配并持续跟进新的机会。"
    : "这是你的 Luna Brain。它会使用当前 Workspace、长期状态和已授权的工具完成工作；新开对话不会删除你的项目、Goal 或 Memory。";
  const defaultSuggestions = agentRoom
    ? ["帮我发布一个新的需求", "看看我的需求现在进展如何", "有没有新的匹配机会", "哪些资料还需要我补充"]
    : ["看看我的 Workspace 最近做到哪里了", "继续当前最重要的开发任务", "帮我做一个网站并给我预览地址"];
  return {
    id,
    name: (process.env.BRAIN_PORTAL_PRODUCT_NAME ?? "Luna Brain").trim() || "Luna Brain",
    agentLabel: (process.env.BRAIN_PORTAL_AGENT_LABEL ?? "Luna").trim() || "Luna",
    uiMode,
    mcpLabel: (process.env.BRAIN_PORTAL_MCP_LABEL ?? "Workspace").trim() || "Workspace",
    returnUrl: (process.env.BRAIN_PORTAL_RETURN_URL ?? "/app").trim() || "/app",
    authLaunchUrl: (process.env.BRAIN_PORTAL_AUTH_LAUNCH_URL ?? "/app/ai").trim() || "/app/ai",
    providerSettingsUrl: (process.env.BRAIN_PORTAL_PROVIDER_SETTINGS_URL ?? "/app/secrets").trim() || "/app/secrets",
    providerQuickUrl: (process.env.BRAIN_PORTAL_PROVIDER_QUICK_URL ?? "/app/secrets/quick").trim() || "/app/secrets/quick",
    ...((process.env.BRAIN_PORTAL_HARNESS ?? "").trim()
      ? { harness: (process.env.BRAIN_PORTAL_HARNESS ?? "").trim() }
      : {}),
    features: {
      goals: envBoolean("BRAIN_PORTAL_FEATURE_GOALS", uiMode === "workbench"),
      files: envBoolean("BRAIN_PORTAL_FEATURE_FILES", uiMode === "workbench"),
    },
    allowedTools: envList("BRAIN_PORTAL_CHAT_TOOLS", CHAT_TOOL_ALLOWLIST),
    welcomeTitle: (process.env.BRAIN_PORTAL_WELCOME_TITLE ?? defaultWelcomeTitle).trim() || defaultWelcomeTitle,
    welcomeText: (process.env.BRAIN_PORTAL_WELCOME_TEXT ?? defaultWelcomeText).trim() || defaultWelcomeText,
    suggestions: envList("BRAIN_PORTAL_SUGGESTIONS", defaultSuggestions),
  };
}

export function loadBrainPortalConfig(): Config {
  const port = Number.parseInt(process.env.INTEGRATIONS_PORT ?? "18910", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("INTEGRATIONS_PORT is invalid");
  }
  return {
    host: (process.env.INTEGRATIONS_HOST ?? "0.0.0.0").trim(),
    port,
    publicBaseUrl: required("INTEGRATIONS_PUBLIC_BASE_URL").replace(/\/$/, ""),
    brainUrl: required("INTEGRATIONS_BRAIN_URL").replace(/\/$/, ""),
    brainControlToken: required("INTEGRATIONS_BRAIN_CONTROL_TOKEN"),
    controlToken: required("INTEGRATIONS_CONTROL_TOKEN"),
    dbPath: (process.env.INTEGRATIONS_DB_PATH ?? "/state/integrations.sqlite").trim(),
    secretKey: required("INTEGRATIONS_SECRET_KEY"),
    product: productProfile(),
  };
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function securePage(res: ServerResponse, body: string, embeddable = false): void {
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Frame-Options", embeddable ? "SAMEORIGIN" : "DENY");
  res.setHeader("Content-Security-Policy", `frame-ancestors ${embeddable ? "'self'" : "'none'"}`);
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(body);
}

function constantEquals(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function internalAuthorized(req: IncomingMessage, expected: string): boolean {
  return constantEquals(String(req.headers["x-luna-integration-token"] ?? ""), expected);
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const result: Record<string, string> = {};
  for (const pair of String(req.headers.cookie ?? "").split(";")) {
    const index = pair.indexOf("=");
    if (index < 0) continue;
    const key = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    if (key) result[key] = decodeURIComponent(value);
  }
  return result;
}

async function readJson<T>(req: IncomingMessage, maxBytes = 512 * 1024): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) throw new Error("request body too large");
    chunks.push(buffer);
  }
  if (!chunks.length) return {} as T;
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}

function cleanRef(value: string, label: string, max = 256): string {
  const text = value.trim();
  if (!text || text.length > max || /[\x00-\x1f]/.test(text)) throw new Error(`${label} is invalid`);
  return text;
}

function safeWorkspacePath(value: string): string {
  const text = value.trim().replace(/\\/g, "/");
  if (!text || text === ".") return ".";
  if (text.startsWith("/") || text.length > 512) throw new Error("workspace_path_invalid");
  const parts = text.split("/").filter(Boolean);
  if (parts.some((part) => part === "." || part === "..")) {
    throw new Error("workspace_path_invalid");
  }
  return parts.join("/") || ".";
}

function mcpText(raw: unknown): string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return String(raw ?? "");
  const result = raw as Record<string, unknown>;
  if (typeof result.text === "string") return result.text;
  if (result.structuredContent && typeof result.structuredContent === "object") {
    const structured = result.structuredContent as Record<string, unknown>;
    if (typeof structured.text === "string") return structured.text;
    if (typeof structured.content === "string") return structured.content;
  }
  if (Array.isArray(result.content)) {
    return result.content
      .map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return "";
        const entry = item as Record<string, unknown>;
        return entry.type === "text" && typeof entry.text === "string" ? entry.text : "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function mcpObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("mcp_result_invalid");
  const result = raw as Record<string, unknown>;
  if (result.structuredContent && typeof result.structuredContent === "object" && !Array.isArray(result.structuredContent)) {
    return result.structuredContent as Record<string, unknown>;
  }
  const text = mcpText(raw).trim();
  if (text) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // Fall through to the top-level result for older adapters.
    }
  }
  return result;
}

async function workspaceGoals(brain: BrainClient, mcpConnectionId: string): Promise<WorkspaceGoalOption[]> {
  const raw = await brain.callMcpTool(mcpConnectionId, "cloud.control", {
    service: "workspace",
    operation: "list",
    arguments: {},
  });
  const payload = mcpObject(raw);
  const goals = Array.isArray(payload.goals) ? payload.goals : [];
  return goals
    .map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return undefined;
      const goal = item as Record<string, unknown>;
      const id = typeof goal.ID === "string" ? goal.ID.trim() : "";
      const title = typeof goal.Title === "string" ? goal.Title.trim() : "";
      const status = typeof goal.Status === "string" ? goal.Status.trim() : "";
      const priority = typeof goal.Priority === "string" ? goal.Priority.trim() : "";
      if (!id || !title || !status) return undefined;
      return { id, title, status, ...(priority ? { priority } : {}) } satisfies WorkspaceGoalOption;
    })
    .filter((goal): goal is WorkspaceGoalOption => Boolean(goal));
}

async function ensureGoalObjective(
  store: BrainPortalStore,
  brain: BrainClient,
  userRef: string,
  mcpConnectionId: string,
  goal: WorkspaceGoalOption,
): Promise<string> {
  const existing = store.getObjectiveBinding(userRef, goal.id);
  if (existing) {
    const objective = await brain.getObjective(existing.brainObjectiveId);
    if (
      objective?.ownership === "external" &&
      objective.externalRef?.connector === "luna-cloud" &&
      objective.externalRef.kind === "goal" &&
      objective.externalRef.id === goal.id &&
      objective.defaultMcpConnectionId === mcpConnectionId
    ) {
      return objective.id;
    }
  }
  const objective = await brain.createExternalGoalObjective({
    title: goal.title,
    goalId: goal.id,
    mcpConnectionId,
  });
  store.putObjectiveBinding({
    userRef,
    goalId: goal.id,
    brainObjectiveId: objective.id,
    title: goal.title,
    updatedAt: new Date().toISOString(),
  });
  return objective.id;
}

function findStringField(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findStringField(item, key);
      if (found) return found;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (typeof record[key] === "string" && String(record[key]).trim()) {
    return String(record[key]).trim();
  }
  for (const nested of Object.values(record)) {
    const found = findStringField(nested, key);
    if (found) return found;
  }
  return undefined;
}

function resourceBytes(raw: unknown): { bytes: Buffer; mimeType: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("invalid_mcp_resource_response");
  }
  const result = raw as Record<string, unknown>;
  const contents = Array.isArray(result.contents)
    ? result.contents
    : result.result && typeof result.result === "object" && !Array.isArray(result.result)
      ? (result.result as Record<string, unknown>).contents
      : undefined;
  if (!Array.isArray(contents) || !contents.length || !contents[0] || typeof contents[0] !== "object") {
    throw new Error("mcp_resource_content_missing");
  }
  const item = contents[0] as Record<string, unknown>;
  const mimeType = typeof item.mimeType === "string" && item.mimeType.trim()
    ? item.mimeType.trim()
    : "application/octet-stream";
  if (typeof item.blob === "string" && item.blob) {
    return { bytes: Buffer.from(item.blob, "base64"), mimeType };
  }
  if (typeof item.text === "string") {
    return { bytes: Buffer.from(item.text, "utf8"), mimeType: mimeType || "text/plain; charset=utf-8" };
  }
  throw new Error("mcp_resource_payload_missing");
}

function downloadName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  const name = parts.at(-1) || "download";
  return name.replace(/[\r\n"\\]/g, "_").slice(0, 180) || "download";
}

const ZIP_MAX_FILES = 500;
const ZIP_MAX_BYTES = 50 * 1024 * 1024;

let crcTable: Uint32Array | undefined;
function crc32(bytes: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let value = 0; value < 256; value += 1) {
      let crc = value;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
      crcTable[value] = crc >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(entries: Array<{ name: string; bytes: Buffer }>): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const now = new Date();
  const year = Math.max(1980, now.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);

  for (const entry of entries) {
    const name = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
    const crc = crc32(entry.bytes);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(entry.bytes.length, 18);
    localHeader.writeUInt32LE(entry.bytes.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localHeader.writeUInt16LE(0, 28);
    local.push(localHeader, name, entry.bytes);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(entry.bytes.length, 20);
    centralHeader.writeUInt32LE(entry.bytes.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(entry.name.endsWith("/") ? 0x10 : 0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    central.push(centralHeader, name);
    offset += localHeader.length + name.length + entry.bytes.length;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...local, ...central, end]);
}

function parseWorkspaceList(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^\[(dir|file)\]\s+(.+)$/);
      if (!match?.[1] || !match[2]) return undefined;
      return { type: match[1], name: match[2] };
    })
    .filter((entry): entry is { type: string; name: string } => Boolean(entry));
}

function titleFromMessage(message: string): string {
  const text = message.trim().replace(/\s+/g, " ");
  return text.length > 46 ? `${text.slice(0, 43)}...` : text || "New chat";
}

function isFresh(expiresAt: string, marginMs = 7 * 24 * 60 * 60 * 1000): boolean {
  return Date.parse(expiresAt) > Date.now() + marginMs;
}

function browserSession(
  req: IncomingMessage,
  store: BrainPortalStore,
): { userRef: string; csrf: string } | undefined {
  const raw = parseCookies(req).luna_brain_ui;
  if (!raw) return undefined;
  const session = store.getWebSession(raw);
  return session ? { userRef: session.userRef, csrf: session.csrf } : undefined;
}

function providerBindingsFresh(store: BrainPortalStore, userRef: string, marginMs = 60_000): boolean {
  const bindings = store.listProviderBindings(userRef);
  return bindings.length > 0 && bindings.every((binding) => Date.parse(binding.expiresAt) > Date.now() + marginMs);
}

function requireCsrf(req: IncomingMessage, expected: string): boolean {
  return constantEquals(String(req.headers["x-csrf-token"] ?? ""), expected);
}

function providerPublic(binding: ProviderBinding) {
  return {
    id: binding.provider,
    name: binding.name,
    defaultModel: binding.defaultModel,
    expiresAt: binding.expiresAt,
  };
}

async function ensureMcpConnection(
  store: BrainPortalStore,
  brain: BrainClient,
  input: PortalBrainLaunchInput,
): Promise<BrainConnection> {
  const user = store.getUser(input.userRef);
  if (user?.mcpConnectionId) {
    const existing = await brain.getConnection(user.mcpConnectionId);
    if (existing && input.mcp.bearerToken) {
      await brain.deleteConnection(existing.id);
    } else
    if (
      existing &&
      existing.kind === "mcp" &&
      existing.endpoint === input.mcp.endpoint &&
      existing.status === "ready"
    ) {
      return existing;
    }
    if (existing && input.mcp.oauthClientId) {
      await brain.deleteConnection(existing.id);
    } else if (
      existing &&
      existing.kind === "mcp" &&
      existing.endpoint === input.mcp.endpoint &&
      existing.status !== "disabled" &&
      existing.status !== "error"
    ) {
      return existing;
    }
  }
  const created = await brain.createMcpConnection({
    name: input.mcp.name,
    endpoint: input.mcp.endpoint,
    ...(input.mcp.bearerToken ? { bearerToken: input.mcp.bearerToken } : {}),
    ...(input.mcp.oauthClientId ? { oauthClientId: input.mcp.oauthClientId } : {}),
  });
  store.setMcpConnection(input.userRef, created.id);
  return created;
}

async function ensureProviderBindings(
  store: BrainPortalStore,
  brain: BrainClient,
  input: PortalBrainLaunchInput,
): Promise<void> {
  for (const grant of input.providers) {
    const provider = cleanRef(grant.id.toLowerCase(), "provider", 64);
    const existing = store.getProviderBinding(input.userRef, provider);
    if (existing && isFresh(existing.expiresAt) && provider !== "luna-free") {
      const connection = await brain.getConnection(existing.brainConnectionId);
      if (connection?.status === "ready") continue;
    }
    if (existing && provider === "luna-free") {
      try { await brain.deleteConnection(existing.brainConnectionId); } catch {}
    }
    const created = await brain.createProviderConnection({
      name: `Luna ${grant.name}`,
      provider,
      baseUrl: grant.baseUrl,
      defaultModel: grant.defaultModel,
      proxyToken: grant.proxyToken,
    });
    store.putProviderBinding({
      userRef: input.userRef,
      provider,
      name: grant.name,
      brainConnectionId: created.id,
      baseUrl: grant.baseUrl,
      defaultModel: grant.defaultModel,
      proxyToken: grant.proxyToken,
      expiresAt: grant.expiresAt,
      updatedAt: new Date().toISOString(),
    });
  }
}

async function fetchModels(binding: ProviderBinding): Promise<ModelOption[]> {
  const fallback: ModelOption = { id: binding.defaultModel, name: binding.defaultModel };
  try {
    const response = await fetch(`${binding.baseUrl.replace(/\/$/, "")}/models`, {
      headers: { Authorization: `Bearer ${binding.proxyToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return [fallback];
    const payload = (await response.json()) as { data?: unknown[] };
    const models: ModelOption[] = [];
    for (const raw of payload.data ?? []) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const row = raw as Record<string, unknown>;
      const id = typeof row.id === "string" ? row.id.trim() : "";
      if (!id) continue;
      if (binding.provider === "openrouter" && Array.isArray(row.supported_parameters)) {
        const parameters = row.supported_parameters.map(String);
        if (parameters.length && !parameters.includes("tools")) continue;
      }
      const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : id;
      const pricing =
        row.pricing && typeof row.pricing === "object" && !Array.isArray(row.pricing)
          ? (row.pricing as Record<string, unknown>)
          : undefined;
      const free =
        binding.provider === "openrouter" &&
        String(pricing?.prompt ?? "") === "0" &&
        String(pricing?.completion ?? "") === "0";
      const contextLength =
        typeof row.context_length === "number" && Number.isFinite(row.context_length)
          ? row.context_length
          : undefined;
      models.push({
        id,
        name,
        ...(free ? { free: true } : {}),
        ...(contextLength ? { contextLength } : {}),
      });
    }
    if (!models.some((model) => model.id === fallback.id)) models.unshift(fallback);
    const unique = new Map(models.map((model) => [model.id, model]));
    return [...unique.values()].sort((a, b) => {
      if (a.id === binding.defaultModel) return -1;
      if (b.id === binding.defaultModel) return 1;
      if (Boolean(a.free) !== Boolean(b.free)) return a.free ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  } catch {
    return [fallback];
  }
}

function ensureOwnedChat(
  store: BrainPortalStore,
  userRef: string,
  brainSessionId: string,
): ChatBinding {
  const chat = store.getChat(userRef, brainSessionId);
  if (!chat) throw new Error("chat_not_found");
  return chat;
}

export function createBrainPortalServer(config: Config) {
  const store = new BrainPortalStore(
    config.dbPath,
    new SecretBox(decodeSecretKey(config.secretKey)),
  );
  const brain = new BrainClient(config.brainUrl, config.brainControlToken);
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://integration.local");
      store.cleanupExpired();

      if (req.method === "GET" && url.pathname === "/healthz") {
        json(res, 200, { ok: true, service: "luna-integrations-brain-portal" });
        return;
      }

      if (req.method === "GET" && url.pathname === "/readyz") {
        try {
          const response = await fetch(`${config.brainUrl}/readyz`, {
            signal: AbortSignal.timeout(3000),
          });
          json(res, response.ok ? 200 : 503, {
            ready: response.ok,
            brain: response.ok,
          });
        } catch {
          json(res, 503, { ready: false, brain: false });
        }
        return;
      }

      if (url.pathname.startsWith("/internal/")) {
        if (!internalAuthorized(req, config.controlToken)) {
          json(res, 401, { error: "integration_control_authorization_required" });
          return;
        }
        if (req.method === "POST" && url.pathname === "/internal/brain/sessions") {
          const input = await readJson<PortalBrainLaunchInput>(req);
          input.userRef = cleanRef(input.userRef, "userRef");
          input.tenantRef = cleanRef(input.tenantRef, "tenantRef");
          input.mcp = {
            name: cleanRef(input.mcp?.name ?? "", "mcp.name"),
            endpoint: cleanRef(input.mcp?.endpoint ?? "", "mcp.endpoint", 1024),
            ...(input.mcp?.bearerToken?.trim()
              ? { bearerToken: input.mcp.bearerToken.trim().slice(0, 4096) }
              : {}),
            ...(input.mcp?.oauthClientId
              ? { oauthClientId: cleanRef(input.mcp.oauthClientId, "mcp.oauthClientId", 128) }
              : {}),
          };
          input.providers = Array.isArray(input.providers) ? input.providers : [];
          store.upsertUser(input);
          await ensureMcpConnection(store, brain, input);
          await ensureProviderBindings(store, brain, input);
          const launchToken = randomToken();
          const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
          store.createLaunch(launchToken, input.userRef, expiresAt);
          json(res, 201, { launchToken, expiresAt });
          return;
        }
        json(res, 404, { error: "internal_route_not_found" });
        return;
      }

      if (req.method === "GET" && url.pathname === "/launch") {
        const token = (url.searchParams.get("token") ?? "").trim();
        const userRef = token ? store.consumeLaunch(token) : undefined;
        if (!userRef) {
          const separator = config.product.authLaunchUrl.includes("?") ? "&" : "?";
          res.statusCode = 302;
          res.setHeader("Location", `${config.product.authLaunchUrl}${separator}brain_error=launch_expired`);
          res.end();
          return;
        }
        const rawSession = randomToken();
        const csrf = randomToken(24);
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString();
        store.createWebSession(rawSession, userRef, csrf, expiresAt);
        res.statusCode = 302;
        res.setHeader(
          "Set-Cookie",
          `luna_brain_ui=${encodeURIComponent(rawSession)}; Path=/brain-ui; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 24 * 60 * 60}`,
        );
        res.setHeader(
          "Location",
          config.product.uiMode === "embedded"
            ? config.product.returnUrl
            : `${config.publicBaseUrl}/`,
        );
        res.end();
        return;
      }

      if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/") {
        const browser = browserSession(req, store);
        if (!browser || !providerBindingsFresh(store, browser.userRef)) {
          res.statusCode = 302;
          res.setHeader("Location", config.product.authLaunchUrl);
          res.end();
          return;
        }
        if (req.method === "HEAD") {
          res.statusCode = 200;
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("X-Content-Type-Options", "nosniff");
          res.end();
          return;
        }
        securePage(res, renderBrainPortalPage(config.product), config.product.uiMode === "embedded");
        return;
      }

      if (url.pathname.startsWith("/api/")) {
        const session = browserSession(req, store);
        if (!session) {
          json(res, 401, { error: "brain_ui_session_required" });
          return;
        }
        if (!providerBindingsFresh(store, session.userRef)) {
          json(res, 401, { error: "provider_refresh_required" });
          return;
        }
        const user = store.getUser(session.userRef);
        if (!user) {
          json(res, 401, { error: "brain_ui_user_missing" });
          return;
        }
        if (req.method !== "GET" && !requireCsrf(req, session.csrf)) {
          json(res, 403, { error: "invalid_csrf_token" });
          return;
        }

        if (req.method === "GET" && url.pathname === "/api/bootstrap") {
          const mcp = user.mcpConnectionId
            ? await brain.getConnection(user.mcpConnectionId)
            : undefined;
          json(res, 200, {
            csrf: session.csrf,
            user: {
              displayName: user.displayName,
              email: user.email,
            },
            mcp: mcp
              ? { status: mcp.status, lastError: mcp.lastError }
              : user.mcpConnectionId
                ? { status: "relaunch_required" }
                : { status: "not_connected" },
            providers: store.listProviderBindings(user.userRef).map(providerPublic),
            chats: store.listChats(user.userRef),
            product: {
              id: config.product.id,
              name: config.product.name,
              agentLabel: config.product.agentLabel,
              uiMode: config.product.uiMode,
              mcpLabel: config.product.mcpLabel,
              returnUrl: config.product.returnUrl,
              providerSettingsUrl: config.product.providerSettingsUrl,
              providerQuickUrl: config.product.providerQuickUrl,
              features: config.product.features,
            },
          });
          return;
        }

        if (!config.product.features.files && url.pathname.startsWith("/api/workspace/")) {
          json(res, 404, { error: "product_feature_disabled" });
          return;
        }

        if (req.method === "GET" && url.pathname === "/api/workspace/list") {
          if (!user.mcpConnectionId) {
            json(res, 409, { error: "workspace_not_authorized" });
            return;
          }
          const path = safeWorkspacePath(url.searchParams.get("path") ?? ".");
          const raw = await brain.callMcpTool(
            user.mcpConnectionId,
            "workspace.read",
            { request: { operation: "list", path } },
          );
          json(res, 200, { path, entries: parseWorkspaceList(mcpText(raw)) });
          return;
        }

        if (req.method === "GET" && url.pathname === "/api/workspace/download") {
          if (!user.mcpConnectionId) {
            json(res, 409, { error: "workspace_not_authorized" });
            return;
          }
          const path = safeWorkspacePath(url.searchParams.get("path") ?? "");
          if (path === ".") {
            json(res, 400, { error: "workspace_file_path_required" });
            return;
          }
          const exported = await brain.callMcpTool(
            user.mcpConnectionId,
            "artifact.read",
            { request: { operation: "export", path } },
          );
          const resourceUri = findStringField(exported, "resourceUri");
          if (!resourceUri) {
            json(res, 502, { error: "workspace_export_resource_missing" });
            return;
          }
          const resource = await brain.readMcpResource(user.mcpConnectionId, resourceUri);
          const file = resourceBytes(resource);
          const name = downloadName(path);
          res.statusCode = 200;
          res.setHeader("Content-Type", file.mimeType);
          res.setHeader("Content-Length", String(file.bytes.length));
          res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("X-Content-Type-Options", "nosniff");
          res.end(file.bytes);
          return;
        }

        if (req.method === "POST" && url.pathname === "/api/workspace/archive") {
          if (!user.mcpConnectionId) {
            json(res, 409, { error: "workspace_not_authorized" });
            return;
          }
          const input = await readJson<{ items?: Array<{ path?: string; type?: string }> }>(req);
          const requested = Array.isArray(input.items) ? input.items.slice(0, 50) : [];
          if (!requested.length) {
            json(res, 400, { error: "workspace_archive_items_required" });
            return;
          }
          const entries: Array<{ name: string; bytes: Buffer }> = [];
          const seen = new Set<string>();
          let totalBytes = 0;

          const addFile = async (path: string) => {
            if (seen.has(path)) return;
            if (entries.length >= ZIP_MAX_FILES) throw new Error("workspace_archive_too_many_files");
            const exported = await brain.callMcpTool(
              user.mcpConnectionId!,
              "artifact.read",
              { request: { operation: "export", path } },
            );
            const resourceUri = findStringField(exported, "resourceUri");
            if (!resourceUri) throw new Error("workspace_export_resource_missing");
            const resource = await brain.readMcpResource(user.mcpConnectionId!, resourceUri);
            const file = resourceBytes(resource);
            totalBytes += file.bytes.length;
            if (totalBytes > ZIP_MAX_BYTES) throw new Error("workspace_archive_too_large");
            seen.add(path);
            entries.push({ name: path, bytes: file.bytes });
          };

          const addDirectory = async (path: string): Promise<void> => {
            const raw = await brain.callMcpTool(
              user.mcpConnectionId!,
              "workspace.read",
              { request: { operation: "list", path } },
            );
            const children = parseWorkspaceList(mcpText(raw));
            if (!children.length && !seen.has(`${path}/`)) {
              seen.add(`${path}/`);
              entries.push({ name: `${path}/`, bytes: Buffer.alloc(0) });
              return;
            }
            for (const child of children) {
              const childPath = safeWorkspacePath(path === "." ? child.name : `${path}/${child.name}`);
              if (child.type === "dir") await addDirectory(childPath);
              else await addFile(childPath);
            }
          };

          try {
            for (const item of requested) {
              const path = safeWorkspacePath(item.path ?? "");
              if (path === ".") throw new Error("workspace_archive_path_required");
              if (item.type === "dir") await addDirectory(path);
              else if (item.type === "file") await addFile(path);
              else throw new Error("workspace_archive_item_type_invalid");
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const status = message === "workspace_archive_too_large" || message === "workspace_archive_too_many_files" ? 413 : 400;
            json(res, status, { error: message });
            return;
          }
          const archive = zipStore(entries);
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/zip");
          res.setHeader("Content-Length", String(archive.length));
          res.setHeader("Content-Disposition", "attachment; filename=workspace-files.zip");
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("X-Content-Type-Options", "nosniff");
          res.end(archive);
          return;
        }

        if (req.method === "GET" && url.pathname === "/api/workspace/file") {
          if (!user.mcpConnectionId) {
            json(res, 409, { error: "workspace_not_authorized" });
            return;
          }
          const path = safeWorkspacePath(url.searchParams.get("path") ?? "");
          if (path === ".") {
            json(res, 400, { error: "workspace_file_path_required" });
            return;
          }
          const raw = await brain.callMcpTool(
            user.mcpConnectionId,
            "workspace.read",
            { request: { operation: "text", path } },
          );
          const content = mcpText(raw);
          const maxPreview = 120_000;
          json(res, 200, {
            path,
            content: content.slice(0, maxPreview),
            truncated: content.length > maxPreview,
          });
          return;
        }

        if (req.method === "POST" && url.pathname === "/api/oauth/start") {
          if (!user.mcpConnectionId) {
            json(res, 409, { error: "mcp_relaunch_required" });
            return;
          }
          const mcp = await brain.getConnection(user.mcpConnectionId);
          if (!mcp) {
            json(res, 409, { error: "mcp_relaunch_required" });
            return;
          }
          json(res, 200, await brain.startMcpOAuth(user.mcpConnectionId));
          return;
        }

        if (req.method === "GET" && url.pathname === "/api/goals") {
          if (!config.product.features.goals) {
            json(res, 404, { error: "product_feature_disabled" });
            return;
          }
          if (!user.mcpConnectionId) {
            json(res, 409, { error: "workspace_not_authorized" });
            return;
          }
          const mcp = await brain.getConnection(user.mcpConnectionId);
          if (mcp?.status !== "ready") {
            json(res, 409, { error: "workspace_not_authorized" });
            return;
          }
          const goals = await workspaceGoals(brain, user.mcpConnectionId);
          json(res, 200, {
            goals: goals.sort((a, b) => {
              const activeA = a.status === "active" ? 0 : 1;
              const activeB = b.status === "active" ? 0 : 1;
              return activeA - activeB || a.title.localeCompare(b.title);
            }),
          });
          return;
        }

        if (req.method === "GET" && url.pathname === "/api/models") {
          const provider = (url.searchParams.get("provider") ?? "").trim().toLowerCase();
          const binding = store.getProviderBinding(user.userRef, provider);
          if (!binding) {
            json(res, 404, { error: "provider_not_configured" });
            return;
          }
          json(res, 200, { provider, models: await fetchModels(binding) });
          return;
        }

        if (url.pathname === "/api/chats") {
          if (req.method === "GET") {
            const chats = store.listChats(user.userRef);
            const reconciled = await Promise.all(chats.map(async (chat) => {
              try {
                const session = await brain.getChatSession(chat.brainSessionId);
                const model = session?.model?.trim();
                const title = session?.title?.trim();
                if ((model && model !== chat.model) || (title && title !== chat.title)) {
                  store.updateChatAfterTurn(user.userRef, chat.brainSessionId, {
                    ...(model ? { model } : {}),
                    ...(title ? { title } : {}),
                  });
                  return { ...chat, ...(model ? { model } : {}), ...(title ? { title } : {}) };
                }
              } catch {
                // Brain availability must not make Chat history disappear.
              }
              return chat;
            }));
            json(res, 200, { chats: reconciled });
            return;
          }
          if (req.method === "POST") {
            const input = await readJson<{ provider?: string; model?: string; goalId?: string }>(req);
            const provider = (input.provider ?? "").trim().toLowerCase();
            const binding = store.getProviderBinding(user.userRef, provider);
            if (!binding) {
              json(res, 400, { error: "provider_not_configured" });
              return;
            }
            if (!user.mcpConnectionId) {
              json(res, 409, { error: "workspace_not_authorized" });
              return;
            }
            const mcp = await brain.getConnection(user.mcpConnectionId);
            if (mcp?.status !== "ready") {
              json(res, 409, { error: "workspace_not_authorized" });
              return;
            }
            const model = (input.model ?? binding.defaultModel).trim() || binding.defaultModel;
            const goalId = (input.goalId ?? "").trim();
            let selectedGoal: WorkspaceGoalOption | undefined;
            let objectiveId: string | undefined;
            if (goalId) {
              if (!config.product.features.goals) {
                json(res, 400, { error: "product_feature_disabled" });
                return;
              }
              const goals = await workspaceGoals(brain, user.mcpConnectionId);
              selectedGoal = goals.find((goal) => goal.id === goalId);
              if (!selectedGoal) {
                json(res, 400, { error: "goal_not_available_in_workspace" });
                return;
              }
              objectiveId = await ensureGoalObjective(
                store,
                brain,
                user.userRef,
                user.mcpConnectionId,
                selectedGoal,
              );
            }
            const chat = await brain.createChat({
              title: "New chat",
              ...(config.product.harness ? { harness: config.product.harness } : {}),
              mcpConnectionId: user.mcpConnectionId,
              allowedTools: config.product.allowedTools,
              providerConnectionId: binding.brainConnectionId,
              model,
              ...(objectiveId ? { objectiveId } : {}),
            });
            const record: ChatBinding = {
              userRef: user.userRef,
              brainSessionId: chat.id,
              title: "New chat",
              provider,
              model,
              ...(selectedGoal && objectiveId ? { goalId: selectedGoal.id, objectiveId } : {}),
              createdAt: chat.createdAt,
              updatedAt: chat.updatedAt,
            };
            store.putChat(record);
            json(res, 201, { chat: record });
            return;
          }
        }

        const chatManageMatch = url.pathname.match(/^\/api\/chats\/([^/]+)$/);
        if (chatManageMatch?.[1] && req.method === "PATCH") {
          const chatId = decodeURIComponent(chatManageMatch[1]);
          const chat = ensureOwnedChat(store, user.userRef, chatId);
          const input = await readJson<{ title?: string }>(req);
          const title = (input.title ?? "").trim();
          if (!title) {
            json(res, 400, { error: "chat_title_required" });
            return;
          }
          const session = await brain.renameChatSession(chatId, title);
          store.updateChatAfterTurn(user.userRef, chatId, { title: session.title });
          json(res, 200, { chat: { ...chat, title: session.title, updatedAt: session.updatedAt } });
          return;
        }
        if (chatManageMatch?.[1] && req.method === "DELETE") {
          const chatId = decodeURIComponent(chatManageMatch[1]);
          ensureOwnedChat(store, user.userRef, chatId);
          await brain.deleteChatSession(chatId);
          store.deleteChat(user.userRef, chatId);
          json(res, 200, { ok: true, id: chatId });
          return;
        }

        const messagesMatch = url.pathname.match(/^\/api\/chats\/([^/]+)\/messages$/);
        if (req.method === "GET" && messagesMatch?.[1]) {
          const chatId = decodeURIComponent(messagesMatch[1]);
          ensureOwnedChat(store, user.userRef, chatId);
          const messages = await brain.messages(chatId);
          const recentRunIds = Array.from(
            new Set(
              messages
                .filter((message) => message.role === "assistant" && message.runId)
                .map((message) => message.runId as string),
            ),
          ).slice(-12);
          const activityEntries = await Promise.all(
            recentRunIds.map(async (runId) => {
              try {
                const stream = await brain.getRunEvents(runId, 0);
                return [runId, stream] as const;
              } catch {
                const run = await brain.getRun(runId);
                return run ? ([runId, { run, events: [], nextSeq: 0 }] as const) : undefined;
              }
            }),
          );
          const activities = Object.fromEntries(activityEntries.filter(Boolean) as Array<readonly [string, unknown]>);
          json(res, 200, { messages, activities });
          return;
        }

        const activeRunMatch = url.pathname.match(/^\/api\/chats\/([^/]+)\/active-run$/);
        if (req.method === "GET" && activeRunMatch?.[1]) {
          const chatId = decodeURIComponent(activeRunMatch[1]);
          ensureOwnedChat(store, user.userRef, chatId);
          const activeRun = (await brain.listRuns(100)).find(
            (run) =>
              run.sessionId === chatId &&
              ["queued", "running", "stopping"].includes(run.status),
          );
          json(res, 200, { run: activeRun ?? null });
          return;
        }

        const turnMatch = url.pathname.match(/^\/api\/chats\/([^/]+)\/turns$/);
        if (req.method === "POST" && turnMatch?.[1]) {
          const chatId = decodeURIComponent(turnMatch[1]);
          const chat = ensureOwnedChat(store, user.userRef, chatId);
          const input = await readJson<{ message?: string; provider?: string; model?: string }>(req);
          const message = (input.message ?? "").trim();
          if (!message) {
            json(res, 400, { error: "message_required" });
            return;
          }
          const requestedProvider = (input.provider ?? chat.provider).trim().toLowerCase();
          const binding = store.getProviderBinding(user.userRef, requestedProvider);
          if (!binding) {
            json(res, 400, { error: "provider_not_configured" });
            return;
          }
          const managedEmbedded = config.product.uiMode === "embedded" && requestedProvider === "luna-free";
          const requestedModel = managedEmbedded
            ? binding.defaultModel
            : ((input.model ?? chat.model ?? binding.defaultModel).trim() || binding.defaultModel);
          if (config.product.harness) {
            const brainChat = await brain.getChatSession(chatId);
            if (brainChat && brainChat.harness !== config.product.harness) {
              await brain.setChatHarness(chatId, config.product.harness);
            }
          }
          const result = await brain.startTurn(chatId, {
            message,
            providerConnectionId: binding.brainConnectionId,
            model: requestedModel,
            ...(productTurnPolicy(config.product) ? { policy: productTurnPolicy(config.product) } : {}),
          });
          store.updateChatAfterTurn(user.userRef, chatId, {
            ...(chat.title === "New chat" ? { title: titleFromMessage(message) } : {}),
            provider: requestedProvider,
            model: requestedModel,
          });
          json(res, 202, result);
          return;
        }

        const eventsMatch = url.pathname.match(/^\/api\/chats\/([^/]+)\/runs\/([^/]+)\/events$/);
        if (req.method === "GET" && eventsMatch?.[1] && eventsMatch[2]) {
          const chatId = decodeURIComponent(eventsMatch[1]);
          const runId = decodeURIComponent(eventsMatch[2]);
          const chat = ensureOwnedChat(store, user.userRef, chatId);
          const current = await brain.getRun(runId);
          if (!current || current.sessionId !== chatId) {
            json(res, 404, { error: "run_not_found" });
            return;
          }
          const after = Number.parseInt(url.searchParams.get("after") ?? "0", 10);
          const stream = await brain.getRunEvents(runId, Number.isInteger(after) ? after : 0);
          json(res, 200, { ...stream, chatTitle: chat.title });
          return;
        }

        const runMatch = url.pathname.match(/^\/api\/chats\/([^/]+)\/runs\/([^/]+)$/);
        if (req.method === "GET" && runMatch?.[1] && runMatch[2]) {
          const chatId = decodeURIComponent(runMatch[1]);
          const runId = decodeURIComponent(runMatch[2]);
          const chat = ensureOwnedChat(store, user.userRef, chatId);
          const run = await brain.getRun(runId);
          if (!run || run.sessionId !== chatId) {
            json(res, 404, { error: "run_not_found" });
            return;
          }
          json(res, 200, { run, chatTitle: chat.title });
          return;
        }

        const cancelMatch = url.pathname.match(/^\/api\/chats\/([^/]+)\/runs\/([^/]+)\/cancel$/);
        if (req.method === "POST" && cancelMatch?.[1] && cancelMatch[2]) {
          const chatId = decodeURIComponent(cancelMatch[1]);
          const runId = decodeURIComponent(cancelMatch[2]);
          ensureOwnedChat(store, user.userRef, chatId);
          const current = await brain.getRun(runId);
          if (!current || current.sessionId !== chatId) {
            json(res, 404, { error: "run_not_found" });
            return;
          }
          json(res, 200, { run: await brain.cancelRun(runId) });
          return;
        }

        json(res, 404, { error: "brain_ui_api_route_not_found" });
        return;
      }

      json(res, 404, { error: "not_found" });
    })().catch((error) => {
      console.error(JSON.stringify({
        event: "brain_portal.error",
        method: req.method,
        url: req.url,
        error: error instanceof Error ? error.message : String(error),
      }));
      if (res.headersSent) {
        res.end();
        return;
      }
      const status = error instanceof BrainHttpError && error.status < 500 ? 502 : 500;
      const message = error instanceof Error ? error.message : String(error);
      json(res, status, { error: message });
    });
  });

  return {
    server,
    close() {
      store.close();
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadBrainPortalConfig();
  const app = createBrainPortalServer(config);
  app.server.listen(config.port, config.host, () => {
    console.log(JSON.stringify({
      event: "luna_integrations.brain_portal_started",
      host: config.host,
      port: config.port,
      publicBaseUrl: config.publicBaseUrl,
    }));
  });
  const stop = () => {
    app.server.close(() => {
      app.close();
      process.exit(0);
    });
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
