// Tests for scripts/hooks/loop-guard.js. Run: node --test tests/hooks/
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const HOOK = path.join(__dirname, "..", "..", "scripts", "hooks", "loop-guard.js");
process.env.ROS_LOOP_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ros-loop-test-"));
const guard = require(HOOK);

let n = 0;
const bash = (command, session = `s${++n}`) => ({ tool_name: "Bash", session_id: session, tool_input: { command } });

test("three failures of the same command block the fourth attempt, once", () => {
  const p = bash("pytest tests/test_a.py");
  for (let i = 0; i < 3; i++) { assert.strictEqual(guard.processEvent("pre", p).block, false); guard.processEvent("fail", p); }
  const blocked = guard.processEvent("pre", p);
  assert.strictEqual(blocked.block, true);
  assert.match(blocked.message, /ya falló 3 veces/);
  assert.strictEqual(guard.processEvent("pre", p).block, false, "advisory once: the identical retry goes through");
  guard.processEvent("fail", p);
  assert.strictEqual(guard.processEvent("pre", p).block, false, "and the streak starts over");
});

test("a success clears the streak (polling is not a loop)", () => {
  const p = bash("docker ps");
  guard.processEvent("fail", p); guard.processEvent("fail", p);
  guard.processEvent("ok", p);
  guard.processEvent("fail", p);
  assert.strictEqual(guard.processEvent("pre", p).block, false);
});

test("different commands and different sessions are independent; whitespace is normalised", () => {
  const a = bash("npm test", "A");
  for (let i = 0; i < 3; i++) guard.processEvent("fail", a);
  assert.strictEqual(guard.processEvent("pre", bash("npm   test", "A")).block, true);
  assert.strictEqual(guard.processEvent("pre", bash("npm run lint", "A")).block, false);
  assert.strictEqual(guard.processEvent("pre", bash("npm test", "B")).block, false);
});

test("only Bash, and the kill switch works", () => {
  const p = { tool_name: "Read", session_id: "R", tool_input: { command: "x" } };
  for (let i = 0; i < 5; i++) guard.processEvent("fail", p);
  assert.strictEqual(guard.processEvent("pre", p).block, false);
  const q = bash("make");
  for (let i = 0; i < 3; i++) guard.processEvent("fail", q);
  process.env.ROS_LOOP_GUARD = "0";
  try { assert.strictEqual(guard.processEvent("pre", q).block, false); } finally { delete process.env.ROS_LOOP_GUARD; }
});

test("as a process: exit 2 with the message on stderr when blocking, 0 otherwise", () => {
  const env = { ...process.env, ROS_LOOP_STATE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "ros-loop-proc-")) };
  const run = (event, payload) => spawnSync("node", [HOOK, event], { input: JSON.stringify(payload), env, encoding: "utf8" });
  const p = bash("false", "proc");
  for (let i = 0; i < 3; i++) assert.strictEqual(run("fail", p).status, 0);
  const pre = run("pre", p);
  assert.strictEqual(pre.status, 2);
  assert.match(pre.stderr, /loop-guard/);
  assert.strictEqual(run("pre", p).status, 0);
  assert.strictEqual(spawnSync("node", [HOOK, "pre"], { input: "not json", env, encoding: "utf8" }).status, 0, "bad input never breaks the pipeline");
});
