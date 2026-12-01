import assert from "node:assert/strict";
import test from "node:test";
import { summarizeTelemetry, type TelemetryEvent } from "../src/lib/agentData.ts";

test("studio actions do not fabricate cognitive cycle phases", () => {
  const action: TelemetryEvent = {
    timestamp: "2026-12-01T10:00:00Z",
    service: "resident-ui",
    source: "studio",
    level: "INFO",
    session_id: "ui-codebase",
    event: "skill_action_run",
    phase: "execute",
    outcome: "success",
  };
  const loop: TelemetryEvent = {
    ...action,
    session_id: "loop-session",
    source: "loop",
    event: "phase_boot",
    phase: "boot",
    outcome: "ok",
  };
  const result = summarizeTelemetry([loop, action], {});
  const studio = result.summary.sessions_history.find((session) => session.session_id === action.session_id);
  const agent = result.summary.sessions_history.find((session) => session.session_id === loop.session_id);
  assert.ok(studio);
  assert.ok(agent);
  assert.ok(studio.phase_trace.every((phase) => phase.outcome === null));
  assert.equal(agent.phase_trace.find((phase) => phase.step === "boot")?.status, "done");
});
