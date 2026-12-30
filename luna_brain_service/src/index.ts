import { loadConfig } from "./config.js";
import { AgentRunCoordinator } from "./agentrun/coordinator.js";
import { AgentRunLauncher } from "./agentrun/launcher.js";
import { AgentRunService } from "./agentrun/service.js";
import { AgentRunStore } from "./agentrun/store.js";
import { ChatManager } from "./chat/manager.js";
import { ChatStore } from "./chat/store.js";
import { ConnectionSecretBox, decodeConnectionKey } from "./connections/crypto.js";
import { ConnectionManager } from "./connections/manager.js";
import { ConnectionStore } from "./connections/store.js";
import { AgentEventManager } from "./events/manager.js";
import { AgentEventStore } from "./events/store.js";
import { BrainMemoryManager } from "./memory/manager.js";
import { BrainMemoryStore } from "./memory/store.js";
import { ObjectiveManager } from "./objectives/manager.js";
import { loadObjectiveConnectorPlugins } from "./objectives/plugin.js";
import { ObjectiveConnectorRegistry, ObjectiveService } from "./objectives/service.js";
import { ObjectiveStore } from "./objectives/store.js";
import { createBrainServer } from "./server.js";
import { HarnessRegistry } from "./harness/registry.js";
import { DshHarnessFactory } from "./harness/dsh/factory.js";

const config = loadConfig();
if (!config.connectionEncryptionKey) {
  throw new Error(
    "BRAIN_CONNECTION_KEY is required. Generate 32 random bytes and provide them as base64url; Brain will not persist OAuth/API credentials without encryption.",
  );
}

const runStore = new AgentRunStore(config.dbPath);
const chatStore = new ChatStore(config.dbPath);
const objectiveStore = new ObjectiveStore(config.dbPath);
const eventStore = new AgentEventStore(config.dbPath);
const events = new AgentEventManager(eventStore);
const memoryStore = new BrainMemoryStore(config.dbPath);
const memory = new BrainMemoryManager(memoryStore, objectiveStore);
const connectionStore = new ConnectionStore(
  config.dbPath,
  new ConnectionSecretBox(decodeConnectionKey(config.connectionEncryptionKey)),
);
const connections = new ConnectionManager(connectionStore, config.publicBaseUrl);
const recoveredRuns = runStore.recoverInterruptedRuns();
let objectiveService: ObjectiveService | undefined;
const harnesses = new HarnessRegistry()
  .register(
    new DshHarnessFactory({ persistenceRoot: config.dshPersistenceRoot }),
    { default: true },
  )
  .register(
    new DshHarnessFactory({
      id: "dsh-agentroom",
      persistenceRoot: config.dshPersistenceRoot,
      maxContextWindow: 20_000,
      fallbackContextWindow: 20_000,
      maxOutputTokensPerStep: 4_096,
    }),
  );
const coordinator = new AgentRunCoordinator({
  store: runStore,
  harnesses,
  async onCompleted(run) {
    if (!run.objectiveId || !objectiveService) return;
    await objectiveService.writeBackRunResult(run.objectiveId, {
      runId: run.id,
      summary: run.finalText?.trim() || `AgentRun ${run.id} completed`,
    });
  },
});
const launcher = new AgentRunLauncher(coordinator, connections);
const runs = new AgentRunService(launcher, coordinator);
const objectiveConnectors = new ObjectiveConnectorRegistry();
const loadedObjectiveConnectors = await loadObjectiveConnectorPlugins(
  objectiveConnectors,
  config.objectiveConnectorModules,
  {
    callMcpTool(connectionId, toolName, args) {
      return connections.callMcpTool(connectionId, toolName, args);
    },
  },
);
const objectiveServiceReady = new ObjectiveService(objectiveStore, objectiveConnectors);
objectiveService = objectiveServiceReady;
const objectives = new ObjectiveManager(
  objectiveStore,
  objectiveServiceReady,
  runs,
  memory.provider,
);
const chat = new ChatManager(chatStore, runs, launcher, objectives, memory);
const server = createBrainServer({
  config,
  runs,
  objectives,
  connections,
  chat,
  events,
  harness: harnesses.defaultId,
});

server.listen(config.port, config.host, () => {
  console.log(
    JSON.stringify({
      event: "brain_service.started",
      host: config.host,
      port: config.port,
      harness: harnesses.defaultId,
      harnesses: harnesses.list().map((item) => ({ id: item.id, capabilities: item.capabilities })),
      durableAgentRuns: true,
      objectiveMode: true,
      connectionLayer: true,
      chatMode: true,
      eventInboxMode: true,
      automaticEventWake: false,
      mcpOAuthEnabled: Boolean(config.publicBaseUrl),
      objectiveConnectors: loadedObjectiveConnectors,
      recoveredInterruptedRuns: recoveredRuns,
    }),
  );
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ event: "brain_service.stopping", signal }));
  await coordinator.cancelAll();
  server.close((error) => {
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }
    connectionStore.close();
    chatStore.close();
    eventStore.close();
    memoryStore.close();
    objectiveStore.close();
    runStore.close();
  });
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
