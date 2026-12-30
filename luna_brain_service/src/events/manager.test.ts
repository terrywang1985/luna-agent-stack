import assert from "node:assert/strict";
import test from "node:test";
import { AgentEventManager } from "./manager.js";
import { AgentEventStore } from "./store.js";

test("AgentEventManager is record-only by default and deduplicates exact deliveries", () => {
  const store = new AgentEventStore(":memory:");
  const manager = new AgentEventManager(store);
  try {
    const first = manager.ingest({
      kind: "build.failed",
      source: "ci.github",
      dedupeKey: "delivery-1",
      objectiveId: "objective-1",
      summary: "Build failed",
      attributes: { branch: "main", exitCode: 1 },
    });
    assert.equal(first.outcome, "created");
    assert.equal(first.event.severity, "attention");
    assert.equal(first.event.triggerCandidate, false);
    assert.equal(first.event.occurrenceCount, 1);
    assert.equal(first.event.deliveryCount, 1);

    const duplicate = manager.ingest({
      kind: "build.failed",
      source: "ci.github",
      dedupeKey: "delivery-1",
      objectiveId: "objective-1",
      summary: "A duplicate transport delivery must not create a second event",
    });
    assert.equal(duplicate.outcome, "duplicate");
    assert.equal(duplicate.event.id, first.event.id);
    assert.equal(duplicate.event.occurrenceCount, 1);
    assert.equal(duplicate.event.deliveryCount, 2);
    assert.equal(manager.list().length, 1);
  } finally {
    store.close();
  }
});

test("AgentEventManager deterministically aggregates bursts and debounces trigger candidates without waking a model", () => {
  const store = new AgentEventStore(":memory:");
  const manager = new AgentEventManager(store);
  try {
    const policy = manager.putPolicy("test.failed", {
      enabled: true,
      minSeverity: "attention",
      disposition: "candidate",
      aggregateWindowMs: 60_000,
      debounceMs: 120_000,
    });
    assert.equal(policy.disposition, "candidate");

    const first = manager.ingest({
      kind: "test.failed",
      source: "runner.local",
      dedupeKey: "test-delivery-1",
      aggregateKey: "suite:brain",
      objectiveId: "objective-1",
      summary: "1 test failed",
    });
    assert.equal(first.outcome, "created");
    assert.equal(first.event.triggerCandidate, true);

    const burst = manager.ingest({
      kind: "test.failed",
      source: "runner.local",
      dedupeKey: "test-delivery-2",
      aggregateKey: "suite:brain",
      objectiveId: "objective-1",
      severity: "critical",
      summary: "3 tests failed",
    });
    assert.equal(burst.outcome, "aggregated");
    assert.equal(burst.event.id, first.event.id);
    assert.equal(burst.event.occurrenceCount, 2);
    assert.equal(burst.event.deliveryCount, 2);
    assert.equal(burst.event.severity, "critical");
    assert.equal(burst.event.triggerCandidate, true);

    manager.putPolicy("test.failed", { aggregateWindowMs: 0 });
    const debounced = manager.ingest({
      kind: "test.failed",
      source: "runner.local",
      dedupeKey: "test-delivery-3",
      aggregateKey: "suite:brain",
      objectiveId: "objective-1",
      summary: "Another test failure after the aggregation window policy changed",
    });
    assert.equal(debounced.outcome, "created");
    assert.equal(debounced.event.triggerCandidate, false);
    assert.match(debounced.event.suppressedReason ?? "", /^debounced:event-/);

    manager.resolve(first.event.id, "consumed");
    const afterConsume = manager.ingest({
      kind: "test.failed",
      source: "runner.local",
      dedupeKey: "test-delivery-4",
      aggregateKey: "suite:brain",
      objectiveId: "objective-1",
      summary: "A fresh candidate after the previous candidate was consumed",
    });
    assert.equal(afterConsume.event.triggerCandidate, true);

    // A3 stage one deliberately stops at candidate classification. The manager
    // has no AgentRun dependency and therefore cannot wake a model by itself.
    assert.equal(manager.list(100, "pending").length, 2);
  } finally {
    store.close();
  }
});

test("AgentEventManager rejects unbounded or secret-shaped payload containers", () => {
  const store = new AgentEventStore(":memory:");
  const manager = new AgentEventManager(store);
  try {
    assert.throws(
      () =>
        manager.ingest({
          kind: "webhook.received",
          source: "webhook.github",
          dedupeKey: "delivery-x",
          summary: "Webhook",
          attributes: { rawPayload: { nested: true } as never },
        }),
      /must be a scalar/,
    );
    assert.throws(
      () =>
        manager.ingest({
          kind: "manual.requested",
          source: "bad source with spaces",
          dedupeKey: "delivery-y",
          summary: "Bad source",
        }),
      /source is invalid/,
    );
  } finally {
    store.close();
  }
});
