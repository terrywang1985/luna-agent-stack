import { join } from "node:path";

export interface BrainConfig {
  host: string;
  port: number;
  brainControlToken?: string;
  publicBaseUrl?: string;
  oauthSuccessRedirectUrl?: string;
  connectionEncryptionKey?: string;
  objectiveConnectorModules: string[];
  dataDir: string;
  dbPath: string;
  dshPersistenceRoot: string;
}

function optionalEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export function loadConfig(): BrainConfig {
  const rawPort = optionalEnv("BRAIN_PORT") ?? "18900";
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid BRAIN_PORT: ${rawPort}`);
  }

  const brainControlToken = optionalEnv("BRAIN_CONTROL_TOKEN");
  const publicBaseUrl = optionalEnv("BRAIN_PUBLIC_BASE_URL")?.replace(/\/$/, "");
  if (publicBaseUrl) {
    const parsed = new URL(publicBaseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("BRAIN_PUBLIC_BASE_URL must use http or https");
    }
  }
  const oauthSuccessRedirectUrl = optionalEnv("BRAIN_OAUTH_SUCCESS_REDIRECT_URL");
  if (oauthSuccessRedirectUrl) {
    const parsed = new URL(oauthSuccessRedirectUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("BRAIN_OAUTH_SUCCESS_REDIRECT_URL must use http or https");
    }
  }
  const connectionEncryptionKey = optionalEnv("BRAIN_CONNECTION_KEY");
  const objectiveConnectorModules = (optionalEnv("BRAIN_OBJECTIVE_CONNECTOR_MODULES") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const dataDir = optionalEnv("BRAIN_DATA_DIR") ?? "/tmp/luna-brain-service";
  const dbPath = optionalEnv("BRAIN_DB_PATH") ?? join(dataDir, "brain.sqlite");
  const dshPersistenceRoot = optionalEnv("BRAIN_DSH_STATE_DIR") ?? join(dataDir, "dsh-sessions");

  return {
    host: optionalEnv("BRAIN_HOST") ?? "0.0.0.0",
    port,
    ...(brainControlToken ? { brainControlToken } : {}),
    ...(publicBaseUrl ? { publicBaseUrl } : {}),
    ...(oauthSuccessRedirectUrl ? { oauthSuccessRedirectUrl } : {}),
    ...(connectionEncryptionKey ? { connectionEncryptionKey } : {}),
    objectiveConnectorModules,
    dataDir,
    dbPath,
    dshPersistenceRoot,
  };
}
