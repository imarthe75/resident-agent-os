#!/usr/bin/env node
/**
 * Loop guard for Bash: the same command failing again and again is a loop, not progress.
 *
 * Claude Code runs it on three events, told apart by argv[2]:
 *   pre   (PreToolUse, Bash)          blocks (exit 2, message on stderr) when this exact command has already failed N times in a row
 *   fail  (PostToolUseFailure, Bash)  counts one more failure for the command
 *   ok    (PostToolUse, Bash)         a success clears the count (polling a command that sometimes fails is not a loop)
 *
 * "Advisory once": the block is shown ONCE per streak. The next attempt of the same command goes through (the model has read why it was
 * stopped and may have a good reason: a flaky service came back, a file was fixed outside the shell) and the streak starts again from
 * zero. A guard that can never be passed would turn a false alarm into a dead end; one that is passed once costs a turn, not the task.
 * Idea from the agent loop of auto-ontology (a repeated identical tool call is not re-run but counts against the budget); the code is ours.
 *
 * Environment:
 *   ROS_LOOP_GUARD=0        disable entirely
 *   ROS_LOOP_MAX_FAILS=3    consecutive failures of one command before the block
 *   ROS_LOOP_STATE_DIR=<d>  where the per-session counters live (default: <os tmpdir>/ros-loop-guard-<uid>)
 *
 * Never breaks the tool pipeline: any internal error means "allow".
 */
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_ENTRIES = 200;

function maxFails() {
  const v = parseInt(process.env.ROS_LOOP_MAX_FAILS || "", 10);
  return Number.isFinite(v) && v >= 1 ? v : 3;
}

function stateDir() {
  return process.env.ROS_LOOP_STATE_DIR || path.join(os.tmpdir(), `ros-loop-guard-${typeof process.getuid === "function" ? process.getuid() : "u"}`);
}

function normalize(command) {
  return String(command || "").replace(/\s+/g, " ").trim();
}

function keyOf(command) {
  return crypto.createHash("sha256").update(normalize(command)).digest("hex").slice(0, 24);
}

function statePath(sessionId) {
  const safe = String(sessionId || "default").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  return path.join(stateDir(), `${safe}.json`);
}

function load(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (_) { return {}; }
}

function save(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const keys = Object.keys(state);
  if (keys.length > MAX_ENTRIES) for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete state[k];
  fs.writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
}

/** Returns { block: boolean, message?: string } and updates the counters. */
function processEvent(event, payload) {
  if (process.env.ROS_LOOP_GUARD === "0") return { block: false };
  if (!payload || payload.tool_name !== "Bash") return { block: false };
  const command = payload.tool_input && payload.tool_input.command;
  if (!command) return { block: false };
  const file = statePath(payload.session_id);
  const state = load(file);
  const key = keyOf(command);
  const entry = state[key] || { fails: 0, warned: false };

  if (event === "ok") {
    delete state[key];
    save(file, state);
    return { block: false };
  }
  if (event === "fail") {
    entry.fails += 1;
    delete state[key];
    state[key] = entry;                 // most recent last: the oldest are dropped first
    save(file, state);
    return { block: false };
  }
  if (event === "pre") {
    if (entry.fails >= maxFails()) {
      if (!entry.warned) {
        entry.warned = true;
        state[key] = entry;
        save(file, state);
        return {
          block: true,
          message: `[loop-guard] Este mismo comando ya falló ${entry.fails} veces seguidas:\n  ${normalize(command).slice(0, 200)}\n` +
            "Repetirlo no va a cambiar el resultado. Lee el error, cambia algo (el comando, el archivo, la hipótesis) o pregunta al usuario. " +
            "Si tienes una razón concreta para reintentar igual (el servicio ya volvió), repítelo: esta vez se ejecutará.",
        };
      }
      delete state[key];                // the advisory was already shown: let it through and start a new streak
      save(file, state);
    }
    return { block: false };
  }
  return { block: false };
}

function main() {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (raw += c));
  process.stdin.on("end", () => {
    try {
      const result = processEvent(process.argv[2], JSON.parse(raw || "{}"));
      if (result.block) {
        process.stderr.write(result.message + "\n");
        process.exit(2);
      }
    } catch (_) { /* never break the pipeline */ }
    process.exit(0);
  });
}

if (require.main === module) main();
module.exports = { processEvent, keyOf, normalize };
