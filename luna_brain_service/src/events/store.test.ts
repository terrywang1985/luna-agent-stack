import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AgentEventManager } from "./manager.js";
import { AgentEventStore } from "./store.js";

test("AgentEventStore persists inbox records and trigger policy across restart", () => {
  const root = mkdtempSync(join(tmpdir(), "luna-brain-events-"));
  const path = join(root, "brain.sqlite");
  let eventId = "";
  try {
    {
      const store = new AgentEventStore(path);
      const manager = new AgentEventManager(store);
      manager.putPolicy("timer.due", {
        enabled: true,
        disposition: "candidate",
        minSeverity: "attention",
        aggregateWindowMs: 30_000,
        debounceMs: 60_000,
      });
      const result = manager.ingest({
        kind: "timer.due",
        source: "scheduler.brain",
        dedupeKey: "timer:daily:2026-08-27",
        aggregateKey: "timer:daily",
        objectiveId: "objective-1",
        summary: "Daily review is due",
      });
      eventId = result.event.id;
      assert.equal(result.event.triggerCandidate, true);
      store.close();
    }

    {
      const store = new AgentEventStore(path);
      const manager = new AgentEventManager(store);
      assert.equal(manager.get(eventId)?.summary, "Daily review is due");
      const policy = manager.getPolicy("timer.due");
      assert.equal(policy.enabled, true);
      assert.equal(policy.disposition, "candidate");
      assert.equal(policy.aggregateWindowMs, 30_000);
      store.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
