import assert from "node:assert/strict";
import test from "node:test";
import {
  runCancellationSpike,
  runResumeSpike,
  runSyntheticToolSpike,
} from "./spike.js";

test("pinned DSH core executes a synthetic multi-step tool loop", async () => {
  const result = await runSyntheticToolSpike();
  assert.equal(result.toolCalls, 1);
  assert.equal(result.modelCalls, 2);
  assert.equal(result.assistantText, "DSH_SYNTHETIC_OK");
  assert.ok(result.eventCount > 0);
});

test("DSH session persists across runtime teardown and resumes", async () => {
  const result = await runResumeSpike();
  assert.ok(result.firstEventCount > 0);
  assert.ok(result.resumedEventCount > result.firstEventCount);
  assert.equal(result.resumedAssistantText, "DSH_SYNTHETIC_OK");
  assert.equal(result.resumedModelCalls, 1);
});

test("DSH agent cancellation propagates to the active LLM adapter", async () => {
  const result = await runCancellationSpike();
  assert.equal(result.adapterSawAbort, true);
  assert.equal(result.finalStatus, "idle");
  assert.ok(result.eventCount > 0);
});
