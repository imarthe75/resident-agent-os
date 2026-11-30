import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkWriteAuthorization,
  getPublicSettingsView,
  resolveRuntimeEnv,
  testRuntimeConnection,
  updateRuntimeSettings,
} from "../src/lib/runtimeConfig.ts";
import { appendChainedTelemetryEvent, verifyTelemetryChain } from "../src/lib/telemetryChain.ts";
import {
  createWorkspaceFile,
  evaluateFileEditability,
  listEditableWorkspaceFiles,
  readEditableWorkspaceFile,
  restoreWorkspaceFileBackup,
  saveWorkspaceFile,
} from "../src/lib/workspaceEditor.ts";

function makeTempWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ros-cfg-edit-"));
  const agentDir = path.join(root, ".agent");
  const dataDir = path.join(root, "data");
  const rulesDir = path.join(root, "rules", "common");
  const decisionsDir = path.join(root, "DECISIONS");
  const changesDir = path.join(root, "changes");
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(rulesDir, { recursive: true });
  fs.mkdirSync(decisionsDir, { recursive: true });
  fs.mkdirSync(changesDir, { recursive: true });
  fs.writeFileSync(path.join(agentDir, "STATE.md"), "# Estado\n");
  fs.writeFileSync(path.join(agentDir, "heuristics.json"), JSON.stringify({ rules: [] }, null, 2));
  fs.writeFileSync(path.join(rulesDir, "security.md"), "# Reglas de seguridad\n");
  return { root, agentDir, dataDir, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test("runtimeConfig: encrypts secrets with AES-256-GCM, stays write-only on GET, and resolves live env", async () => {
  const ws = makeTempWorkspace();
  const prevSecret = process.env.PREFLIGHT_TOKEN;
  const prevUrl = process.env.PREFLIGHT_URL;
  delete process.env.PREFLIGHT_TOKEN;
  delete process.env.PREFLIGHT_URL;
  try {
    // Save plain URL + encrypted secret
    const res = updateRuntimeSettings(ws.dataDir, {
      PREFLIGHT_URL: "http://127.0.0.1:8302",
      PREFLIGHT_TOKEN: "demo-super-token-9876",
      ROS_PROJECT_ID: "proyecto-demo",
    });
    assert.equal(res.ok, true);

    // Raw file on disk MUST NOT contain plaintext secret
    const rawDisk = fs.readFileSync(path.join(ws.dataDir, "runtime-config.json"), "utf-8");
    assert.equal(rawDisk.includes("demo-super-token-9876"), false, "secret leaked in plaintext on disk!");

    // Public view MUST NEVER return secret value, only masked suffix + source=ui
    const pub = getPublicSettingsView(ws.dataDir);
    const tokenItem = pub.items.find((i) => i.key === "PREFLIGHT_TOKEN")!;
    assert.equal(tokenItem.configured, true);
    assert.equal(tokenItem.source, "ui");
    assert.equal(tokenItem.value, null);
    assert.equal(tokenItem.masked, "••••9876");

    // Empty secret string preserves existing secret
    const keepRes = updateRuntimeSettings(ws.dataDir, { PREFLIGHT_TOKEN: "" });
    assert.equal(keepRes.ok, true);

    // Server-side resolveRuntimeEnv decrypts secret cleanly
    const resolved = resolveRuntimeEnv(ws.dataDir);
    assert.equal(resolved.PREFLIGHT_TOKEN, "demo-super-token-9876");
    assert.equal(resolved.PREFLIGHT_URL, "http://127.0.0.1:8302");

    // Invalid URL scheme rejected
    const badUrl = updateRuntimeSettings(ws.dataDir, { PREFLIGHT_URL: "file:///etc/passwd" });
    assert.equal(badUrl.ok, false);

    // Unknown variable rejected
    const badKey = updateRuntimeSettings(ws.dataDir, { PATH: "/tmp/evil" });
    assert.equal(badKey.ok, false);

    // Live connection test against ephemeral local server
    const server = http.createServer((req, res) => {
      if (req.url?.startsWith("/api/preflight") && req.headers.authorization === "Bearer demo-super-token-9876") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      } else {
        res.writeHead(401);
        res.end("unauthorized");
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    try {
      updateRuntimeSettings(ws.dataDir, { PREFLIGHT_URL: `http://127.0.0.1:${addr.port}` });
      const probe = await testRuntimeConnection(ws.dataDir, "centinela");
      assert.equal(probe.ok, true, `expected centinela probe ok, got: ${JSON.stringify(probe)}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Clear secret works
    const clr = updateRuntimeSettings(ws.dataDir, {}, ["PREFLIGHT_TOKEN"]);
    assert.equal(clr.ok, true);
    const afterClr = getPublicSettingsView(ws.dataDir).items.find((i) => i.key === "PREFLIGHT_TOKEN")!;
    assert.equal(afterClr.configured, false);
  } finally {
    if (prevSecret === undefined) delete process.env.PREFLIGHT_TOKEN;
    else process.env.PREFLIGHT_TOKEN = prevSecret;
    if (prevUrl === undefined) delete process.env.PREFLIGHT_URL;
    else process.env.PREFLIGHT_URL = prevUrl;
    ws.cleanup();
  }
});

test("write authorization: allows localhost by default, fail-closed on remote hosts without admin token", () => {
  const prevToken = process.env.ROS_UI_ADMIN_TOKEN;
  delete process.env.ROS_UI_ADMIN_TOKEN;
  try {
    assert.equal(checkWriteAuthorization("localhost:3000", null).ok, true);
    assert.equal(checkWriteAuthorization("127.0.0.1:3000", null).ok, true);

    const remoteBlocked = checkWriteAuthorization("intranet.example.local:3000", null);
    assert.equal(remoteBlocked.ok, false);
    if (!remoteBlocked.ok) assert.equal(remoteBlocked.status, 403);

    process.env.ROS_UI_ADMIN_TOKEN = "adm-secret-xyz";
    assert.equal(checkWriteAuthorization("intranet.example.local:3000", "wrong").ok, false);
    assert.equal(checkWriteAuthorization("intranet.example.local:3000", "adm-secret-xyz").ok, true);
    assert.equal(checkWriteAuthorization("localhost:3000", null).ok, false);
    assert.equal(checkWriteAuthorization("localhost:3000", "adm-secret-xyz").ok, true);
  } finally {
    if (prevToken === undefined) delete process.env.ROS_UI_ADMIN_TOKEN;
    else process.env.ROS_UI_ADMIN_TOKEN = prevToken;
  }
});

test("workspaceEditor: explicit editability, protected STATE.md, JSON/secret guards, backup/restore & create", () => {
  const ws = makeTempWorkspace();
  try {
    const listed = listEditableWorkspaceFiles(ws.root, ws.agentDir);
    assert.ok(listed.items.length >= 3);

    // STATE.md MUST be explicitly read-only by policy
    const stateMeta = evaluateFileEditability(ws.root, ws.agentDir, ".agent/STATE.md");
    assert.ok(stateMeta);
    assert.equal(stateMeta.editable_by_policy, false);
    assert.equal(stateMeta.can_edit, false);
    const saveState = saveWorkspaceFile(ws.root, ws.agentDir, ws.dataDir, ".agent/STATE.md", "# hacked");
    assert.equal(saveState.ok, false);
    if (!saveState.ok) assert.equal(saveState.status, 403);

    // rules/common/security.md MUST be explicitly editable
    const secMeta = evaluateFileEditability(ws.root, ws.agentDir, "rules/common/security.md");
    assert.ok(secMeta);
    assert.equal(secMeta.can_edit, true);

    // Secret-leak guard blocks saving tokens inside rules
    const secretSave = saveWorkspaceFile(
      ws.root,
      ws.agentDir,
      ws.dataDir,
      "rules/common/security.md",
      "token = glpat-abcdefghijklmno12345"
    );
    assert.equal(secretSave.ok, false);
    if (!secretSave.ok) assert.equal(secretSave.status, 400);

    // JSON syntax guard blocks malformed JSON
    const badJson = saveWorkspaceFile(ws.root, ws.agentDir, ws.dataDir, ".agent/heuristics.json", "{ broken json");
    assert.equal(badJson.ok, false);
    if (!badJson.ok) assert.equal(badJson.status, 400);

    // Valid edit creates backup and updates file
    const okSave = saveWorkspaceFile(
      ws.root,
      ws.agentDir,
      ws.dataDir,
      "rules/common/security.md",
      "# Reglas de seguridad\n\n- Nueva regla verificada.\n"
    );
    assert.equal(okSave.ok, true);
    if (okSave.ok) {
      assert.ok(okSave.backup_id, "expected automatic backup id");
      assert.equal(okSave.backups.length, 1);

      // Restore previous backup
      const restored = restoreWorkspaceFileBackup(ws.root, ws.agentDir, ws.dataDir, "rules/common/security.md", okSave.backup_id);
      assert.equal(restored.ok, true);
      if (restored.ok) {
        assert.equal(restored.content, "# Reglas de seguridad\n");
      }
    }

    // Create new ADR safely and reject duplicate
    const created = createWorkspaceFile(ws.root, ws.agentDir, ws.dataDir, "DECISIONS", "0099-test.md", "# ADR 0099\n");
    assert.equal(created.ok, true);
    const dup = createWorkspaceFile(ws.root, ws.agentDir, ws.dataDir, "DECISIONS", "0099-test.md", "# dup\n");
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.equal(dup.status, 409);

    // Read detailed file includes backups & edit status
    const detail = readEditableWorkspaceFile(ws.root, ws.agentDir, ws.dataDir, "DECISIONS/0099-test.md");
    assert.ok(detail);
    assert.equal(detail.can_edit, true);
    assert.equal(detail.content, "# ADR 0099\n");
  } finally {
    ws.cleanup();
  }
});

test("telemetryChain: cross-language Python -> Node hook -> TypeScript SHA-256 chain & tamper detection", () => {
  const ws = makeTempWorkspace();
  const repoRoot = fs.existsSync(path.resolve(process.cwd(), "..", "agent"))
    ? path.resolve(process.cwd(), "..")
    : process.env.WORKSPACE_ROOT || path.resolve(process.cwd(), "..");
  const telPath = path.join(ws.agentDir, "telemetry", "events.jsonl");

  try {
    // 1. Emit event #1 from Python agent/telemetry.py
    const pyEmit = spawnSync(
      "python3",
      [
        "-c",
        `from pathlib import Path; from agent.telemetry import TelemetryWriter; w = TelemetryWriter(Path(${JSON.stringify(telPath)}), session_id="s-cross"); w.emit("phase_end", phase="boot", outcome="ok", duration_ms=12.0, cost_usd=0.0)`,
      ],
      { encoding: "utf-8", env: { ...process.env, PYTHONPATH: repoRoot, ROS_TELEMETRY_PATH: telPath } }
    );
    assert.equal(pyEmit.status, 0, `Python emit failed: ${pyEmit.stderr}`);

    // 2. Emit event #2 from Node hook scripts/hooks/telemetry-lib.js
    const hookLib = path.join(repoRoot, "scripts", "hooks", "telemetry-lib.js");
    const nodeEmit = spawnSync(
      process.execPath,
      [
        "-e",
        `const t = require(${JSON.stringify(hookLib)}); t.appendEvent(${JSON.stringify(ws.agentDir)}, { event: "hook_post_edit", phase: "execute", outcome: "ok", chars_saved: 120 });`,
      ],
      { encoding: "utf-8", env: { ...process.env, ROS_TELEMETRY_PATH: telPath } }
    );
    assert.equal(nodeEmit.status, 0, `Node hook emit failed: ${nodeEmit.stderr}`);

    // 3. Emit event #3 from TypeScript resident-ui telemetryChain.ts
    const uiEv = appendChainedTelemetryEvent(
      ws.agentDir,
      {
        timestamp: "2026-11-30T14:00:00.000Z",
        service: "resident-ui",
        source: "studio",
        level: "INFO",
        session_id: "s-cross",
        event: "skill_action_run",
        outcome: "success",
      },
      telPath
    );
    assert.ok(uiEv && typeof uiEv.entry_hash === "string");

    // 4. Verify entire 3-event cross-language chain from BOTH TypeScript AND Python
    const tsVerify = verifyTelemetryChain(telPath);
    assert.equal(tsVerify.status, "INTEGRA", `TS verify failed: ${JSON.stringify(tsVerify)}`);
    assert.equal(tsVerify.valid, true);
    assert.equal(tsVerify.chained_events, 3);
    assert.equal(tsVerify.broken_lines.length, 0);

    const pyVerify = spawnSync(
      "python3",
      [
        "-c",
        `import json; from agent.telemetry import verify_telemetry_chain; print(json.dumps(verify_telemetry_chain(${JSON.stringify(telPath)})))`,
      ],
      { encoding: "utf-8", env: { ...process.env, PYTHONPATH: repoRoot } }
    );
    assert.equal(pyVerify.status, 0, `Python verify failed: ${pyVerify.stderr}`);
    const pyRep = JSON.parse(pyVerify.stdout);
    assert.equal(pyRep.status, "INTEGRA", `Python verify failed: ${pyVerify.stdout}`);
    assert.equal(pyRep.chained_events, 3);
    assert.equal(pyRep.head_hash, tsVerify.head_hash);

    // 5. Tamper with 1 character in line 2 -> BOTH verifiers MUST immediately report ALTERADA at line 2
    const lines = fs.readFileSync(telPath, "utf-8").trim().split("\n");
    lines[1] = lines[1].replace('"chars_saved":120', '"chars_saved":999');
    fs.writeFileSync(telPath, lines.join("\n") + "\n", "utf-8");

    const tsTampered = verifyTelemetryChain(telPath);
    assert.equal(tsTampered.status, "ALTERADA");
    assert.equal(tsTampered.valid, false);
    assert.ok(tsTampered.broken_lines.some((b) => b.line === 2));

    const pyTampered = spawnSync(
      "python3",
      [
        "-c",
        `import json; from agent.telemetry import verify_telemetry_chain; print(json.dumps(verify_telemetry_chain(${JSON.stringify(telPath)})))`,
      ],
      { encoding: "utf-8", env: { ...process.env, PYTHONPATH: repoRoot } }
    );
    const pyTamperedRep = JSON.parse(pyTampered.stdout);
    assert.equal(pyTamperedRep.status, "ALTERADA");
    assert.equal(pyTamperedRep.valid, false);
    assert.ok(pyTamperedRep.broken_lines.some((b: { line: number }) => b.line === 2));
  } finally {
    ws.cleanup();
  }
});
