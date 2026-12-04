import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildStructuredDraftPrompt,
  executeAiDraft,
  extractHumanFieldsFromManifest,
  inspectLlmProviders,
} from "../src/lib/aiDraftAssistant.ts";
import {
  discoverSkillActions,
  getSkillArtifactContract,
  probeBrowserSidecar,
  readGeneratedArtifact,
  resolveSafeInputPath,
  runSkillOrOpAction,
} from "../src/lib/skillActions.ts";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const REAL_WORKSPACE = fs.existsSync(path.join(REPO_ROOT, "skills"))
  ? REPO_ROOT
  : process.env.WORKSPACE_ROOT || REPO_ROOT;
const genericMethodology = fs.existsSync(path.join(REAL_WORKSPACE, "skills", "metodologia-entrega", "ui-action.json"));

function makeIsolatedEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ros-studio-test-"));
  const agentDir = path.join(root, ".agent");
  const dataDir = path.join(root, "data");
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  return {
    root,
    agentDir,
    dataDir,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test("discovery: detects generic ui-action.json skills and built-in Phase 2 operations", () => {
  const env = makeIsolatedEnv();
  try {
    const res = discoverSkillActions(REAL_WORKSPACE, env.agentDir, env.dataDir);
    const names = res.skills.map((s) => s.skill);
    assert.ok(names.includes(genericMethodology ? "metodologia-entrega" : "generador-entregables-ca"), `missing methodology action in ${names}`);
    assert.ok(names.includes("manuales-usuario"), `missing manuales-usuario in ${names}`);
    assert.ok(names.includes("theming-tokens"), `missing theming-tokens in ${names}`);
    assert.ok(names.includes("auditoria-codigo"), `missing auditoria-codigo in ${names}`);
    assert.ok(names.includes("consolidacion-auditorias-seguridad"), `missing consolidacion in ${names}`);

    const meth = res.skills.find((s) => s.skill === (genericMethodology ? "metodologia-entrega" : "generador-entregables-ca"))!;
    assert.ok(meth.items.length >= 15, `expected >= 15 methodology templates, got ${meth.items.length}`);

    const opIds = res.operations.map((o) => o.id);
    for (const expected of [
      "codebase_map",
      "ponytail_audit",
      "review_prepare",
      "review_session_list",
      "sync_hosts",
      "patch_validator",
      "check_thresholds",
      "check_prompts",
    ]) {
      assert.ok(opIds.includes(expected), `missing operational action ${expected}`);
    }
    for (const operation of res.operations) {
      assert.ok(operation.help.trim(), `missing help for ${operation.id}`);
      for (const input of operation.inputs) {
        assert.ok(input.help.trim(), `missing help for ${operation.id}.${input.name}`);
      }
    }
    const sync = res.operations.find((operation) => operation.id === "sync_hosts")!;
    assert.match(sync.help, /sobrescribir/);
    assert.match(sync.inputs.find((input) => input.name === "apply")!.help, /sobrescribir/);
  } finally {
    env.cleanup();
  }
});

test("prompt validation reports no evaluation for an empty project", () => {
  const env = makeIsolatedEnv();
  try {
    fs.mkdirSync(path.join(env.root, "scripts"));
    fs.copyFileSync(path.join(REAL_WORKSPACE, "scripts", "check_prompts.py"), path.join(env.root, "scripts", "check_prompts.py"));
    const result = runSkillOrOpAction(env.root, env.agentDir, env.dataDir, {
      kind: "operation",
      action_id: "check_prompts",
      params: {},
    });
    assert.equal(result.ok, false);
    assert.equal(result.exit_code, 2);
    assert.match(result.stdout, /NO EVALUADO/);
  } finally {
    env.cleanup();
  }
});

test("security: blocks path traversal and sensitive files on input and artifact download", () => {
  const env = makeIsolatedEnv();
  try {
    fs.writeFileSync(path.join(env.root, ".env"), "SECRET=123456\n");
    fs.writeFileSync(path.join(env.root, "safe.md"), "# OK\n");

    const envRes = resolveSafeInputPath([env.root], ".env");
    assert.equal(envRes.ok, false);
    const travRes = resolveSafeInputPath([env.root], "../../etc/passwd");
    assert.equal(travRes.ok, false);
    const okRes = resolveSafeInputPath([env.root], "safe.md");
    assert.equal(okRes.ok, true);

    const badRun = readGeneratedArtifact(env.dataDir, "../escape", ["file.txt"]);
    assert.equal(badRun.ok, false);
    if (!badRun.ok) assert.equal(badRun.status, 400);

    const badSeg = readGeneratedArtifact(env.dataDir, "valid_run_1234", ["..", "secret.txt"]);
    assert.equal(badSeg.ok, false);
    if (!badSeg.ok) assert.equal(badSeg.status, 400);

    // capture_screenshots rejects non-http(s) schemes (SSRF/file:// guard)
    const badUrlRun = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "skill",
      skill: "manuales-usuario",
      action_id: "capture_screenshots",
      params: { guion_json: JSON.stringify({ escenas: [] }), base_url: "file:///etc/passwd" },
    });
    assert.equal(badUrlRun.ok, false);
  } finally {
    env.cleanup();
  }
});

test("browser sidecar probe: reports unconfigured, unreachable, and live TCP endpoint honestly", async () => {
  const uncfg = await probeBrowserSidecar("");
  assert.equal(uncfg.configured, false);
  assert.equal(uncfg.connected, false);

  const badProto = await probeBrowserSidecar("http://127.0.0.1:9222/playwright");
  assert.equal(badProto.connected, false);

  const server = http.createServer((_req, res) => {
    res.writeHead(200);
    res.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  try {
    const live = await probeBrowserSidecar(`ws://127.0.0.1:${addr.port}/playwright`);
    assert.equal(live.configured, true);
    assert.equal(live.connected, true);
    assert.ok(live.latency_ms !== null);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("Phase 1: methodology template verify + real .docx draft generation + safe download", { skip: genericMethodology ? false : "skill genérica no incluida en esta distribución" }, () => {
  const env = makeIsolatedEnv();
  try {
    const contract = getSkillArtifactContract(REAL_WORKSPACE, "metodologia-entrega", "00-registro-adaptacion");
    assert.equal(contract.ok, true);
    assert.ok(contract.template_markdown && contract.template_markdown.includes("# "));

    // Unfilled template must fail strict gate (pending «...» markers)
    const verifyRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "skill",
      skill: "metodologia-entrega",
      action_id: "verify_deliverable",
      params: { markdown: contract.template_markdown, template_id: "00-registro-adaptacion" },
    });
    assert.equal(verifyRes.ok, false);
    assert.equal(verifyRes.exit_code, 1);

    // Draft .docx generation succeeds with real OOXML ZIP header (PK)
    const renderRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "skill",
      skill: "metodologia-entrega",
      action_id: "render_deliverable",
      params: {
        markdown: contract.template_markdown,
        template_id: "00-registro-adaptacion",
        output_name: "registro-test",
        borrador: true,
      },
    });
    assert.equal(renderRes.ok, true, `render_deliverable failed: ${renderRes.error}\n${renderRes.stderr}`);
    const docx = renderRes.files.find((f) => f.name.endsWith(".docx"));
    assert.ok(docx, "expected generated .docx file");
    assert.ok(docx.size_bytes > 1000, `docx too small: ${docx.size_bytes}`);

    const dl = readGeneratedArtifact(env.dataDir, renderRes.run_id, [docx.rel_path]);
    assert.equal(dl.ok, true);
    if (dl.ok) {
      assert.equal(dl.buffer.subarray(0, 2).toString("utf-8"), "PK");
    }
  } finally {
    env.cleanup();
  }
});

test("Phase 1: user manual rules validation + real .docx + PQA validation sheet", () => {
  const env = makeIsolatedEnv();
  try {
    const contract = getSkillArtifactContract(REAL_WORKSPACE, "manuales-usuario", "MANUAL-USUARIO");
    assert.equal(contract.ok, true);
    assert.ok(contract.example_json, "expected example payload.json");
    assert.ok(contract.example_rules_md, "expected example reglas_contrastadas.md");

    const valRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "skill",
      skill: "manuales-usuario",
      action_id: "validate_rules",
      params: { rules_md: contract.example_rules_md, verify_repo: false },
    });
    assert.equal(valRes.ok, true, `validate_rules failed: ${valRes.stderr}`);

    const manRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "skill",
      skill: "manuales-usuario",
      action_id: "render_manual",
      params: {
        payload: contract.example_json,
        output_name: "Manual_Test",
        borrador: true,
      },
    });
    assert.equal(manRes.ok, true, `render_manual failed: ${manRes.error}\n${manRes.stderr}`);
    assert.ok(manRes.files.some((f) => f.name.endsWith(".docx")), "expected manual .docx");
    assert.ok(manRes.validation_sheet && manRes.validation_sheet.length > 50, "expected PQA validation sheet");
  } finally {
    env.cleanup();
  }
});

test("Phase 1: theming-tokens generates WCAG AA assets and rejects low contrast", () => {
  const env = makeIsolatedEnv();
  try {
    const aaContract = getSkillArtifactContract(REAL_WORKSPACE, "theming-tokens", "tema.ejemplo");
    assert.equal(aaContract.ok, true);
    const aaRun = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "skill",
      skill: "theming-tokens",
      action_id: "generate_theme",
      params: { theme: aaContract.example_json },
    });
    assert.equal(aaRun.ok, true, `AA theme failed: ${aaRun.stderr}`);
    assert.ok(aaRun.files.some((f) => f.name === "tema.css"));
    assert.ok(aaRun.files.some((f) => f.name === "tailwind-theme.css"));
    assert.ok(aaRun.files.some((f) => f.name.endsWith(".preset.ts")));
    assert.ok((aaRun.contrast_rows || []).length >= 5, "expected parsed WCAG contrast rows");
    assert.ok((aaRun.contrast_rows || []).every((r) => r.status !== "NO_CUMPLE"));

    const lowContract = getSkillArtifactContract(REAL_WORKSPACE, "theming-tokens", "tema.contraste-bajo");
    assert.equal(lowContract.ok, true);
    const lowRun = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "skill",
      skill: "theming-tokens",
      action_id: "generate_theme",
      params: { theme: lowContract.example_json, allow_low_contrast: false },
    });
    assert.equal(lowRun.ok, false);
    assert.equal(lowRun.exit_code, 2);
  } finally {
    env.cleanup();
  }
});

test("Phase 2: auditoria-codigo, consolidacion SARIF->XLSX, and framework operations", () => {
  const env = makeIsolatedEnv();
  try {
    const sampleFindings = {
      proyecto: "demo-test",
      alcance: { repositorio: "demo-test", rama: "main", commit: "abc1234", fecha: "2026-11-30" },
      hallazgos: [
        {
          id: "H-001",
          regla: "SQL-INJ-01",
          titulo: "Concatenación SQL en consulta",
          severidad: "ALTA",
          categoria: "VULNERABILIDAD",
          archivo: "src/repo.py",
          linea: 42,
          evidencia: "Cierto",
          estado: "abierto",
          detectado: "2026-11-30",
        },
      ],
    };
    const sumRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "skill",
      skill: "auditoria-codigo",
      action_id: "summarize_findings",
      params: { findings_json: JSON.stringify(sampleFindings) },
    });
    assert.equal(sumRes.ok, true, `summarize_findings failed: ${sumRes.stderr}`);
    assert.ok(sumRes.files.some((f) => f.name === "resumen.md"));
    assert.ok(sumRes.files.some((f) => f.name === "matriz.csv"));

    // SARIF normalization
    const sampleSarif = {
      version: "2.1.0",
      runs: [
        {
          tool: { driver: { name: "Semgrep", rules: [{ id: "python.lang.security.audit.eval-detected" }] } },
          results: [
            {
              ruleId: "python.lang.security.audit.eval-detected",
              level: "error",
              message: { text: "Uso de eval detectado" },
              locations: [{ physicalLocation: { artifactLocation: { uri: "app/main.py" }, region: { startLine: 15 } } }],
            },
          ],
        },
      ],
    };
    const sarifRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "skill",
      skill: "consolidacion-auditorias-seguridad",
      action_id: "parse_sarif",
      params: { repo_label: "demo-app", sarif_json: JSON.stringify(sampleSarif) },
    });
    assert.equal(sarifRes.ok, true, `parse_sarif failed: ${sarifRes.stderr}`);
    const normFile = sarifRes.files.find((f) => f.name === "hallazgos_normalizados.json");
    assert.ok(normFile && normFile.preview_text);

    // Triage Excel (.xlsx) if xlsxwriter is available
    const disc = discoverSkillActions(REAL_WORKSPACE, env.agentDir, env.dataDir);
    const consol = disc.skills.find((s) => s.skill === "consolidacion-auditorias-seguridad")!;
    const triageAct = consol.actions.find((a) => a.id === "triage_workbook")!;
    if (triageAct.availability.ready) {
      const triageRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
        kind: "skill",
        skill: "consolidacion-auditorias-seguridad",
        action_id: "triage_workbook",
        params: { hallazgos_json: normFile.preview_text, titulo: "DEMO" },
      });
      assert.equal(triageRes.ok, true, `triage_workbook failed: ${triageRes.stderr}`);
      assert.ok(triageRes.files.some((f) => f.name.endsWith(".xlsx")));
      const matFile = triageRes.files.find((f) => f.name === "matriz.json");
      const matAct = consol.actions.find((a) => a.id === "matrix_xlsx")!;
      if (matFile?.preview_text && matAct.availability.ready) {
        const matRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
          kind: "skill",
          skill: "consolidacion-auditorias-seguridad",
          action_id: "matrix_xlsx",
          params: { matriz_json: matFile.preview_text },
        });
        assert.equal(matRes.ok, true, `matrix_xlsx failed: ${matRes.stderr}`);
        assert.ok(matRes.files.some((f) => f.name.endsWith(".xlsx")));
      }
    }

    // Operational actions: codebase_map, patch_validator (rejects fake patch), check_prompts, review_prepare
    const mapRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "operation",
      action_id: "codebase_map",
      params: { budget: 2000 },
    });
    assert.equal(mapRes.ok, true, `codebase_map failed: ${mapRes.stderr}`);
    assert.ok(mapRes.stdout.length > 50);

    const fakePatchRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "operation",
      action_id: "patch_validator",
      params: { patch_text: "--- a/no_existe_jamás.py\n+++ b/no_existe_jamás.py\n@@ -1,1 +1,1 @@\n-foo\n+bar\n" },
    });
    assert.equal(fakePatchRes.ok, false);

    const promptsRes = runSkillOrOpAction(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      kind: "operation",
      action_id: "check_prompts",
      params: {},
    });
    assert.equal(promptsRes.ok, true, `check_prompts failed: ${promptsRes.stdout}\n${promptsRes.stderr}`);

    // Verify telemetry was recorded in isolated agentDir
    const telPath = path.join(env.agentDir, "telemetry", "events.jsonl");
    assert.ok(fs.existsSync(telPath), "expected telemetry events.jsonl");
    const lines = fs.readFileSync(telPath, "utf-8").trim().split("\n");
    assert.ok(lines.length >= 4);
  } finally {
    env.cleanup();
  }
});

test("Phase 3: AI draft prompt builder, honest NO_CONFIGURADO, and real OpenAI-compatible HTTP call", { skip: genericMethodology ? false : "skill genérica no incluida en esta distribución" }, async () => {
  const env = makeIsolatedEnv();
  const savedEnv = {
    ROS_LLM_BASE_URL: process.env.ROS_LLM_BASE_URL,
    OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
    ROS_LLM_API_KEY: process.env.ROS_LLM_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    OLLAMA_HOST: process.env.OLLAMA_HOST,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  };
  try {
    for (const k of Object.keys(savedEnv)) delete process.env[k];

    // Human fields extraction
    const humanFields = extractHumanFieldsFromManifest(
      "- id: motivo\n  autoria: humano-declarado\n- id: firma_lp\n  autoria: humano\n"
    );
    assert.deepEqual(humanFields, ["motivo (humano-declarado)", "firma_lp (humano)"]);

    // Prompt mode works without any LLM keys and saves task file
    const built = buildStructuredDraftPrompt(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      mode: "prompt",
      skill: "metodologia-entrega",
      item_id: "00-registro-adaptacion",
      module_name: "Núcleo",
      user_notes: "Proyecto iterativo con UI",
      save_task: true,
    });
    assert.ok(built.prompt.includes("La IA propone, una persona decide"));
    assert.ok(built.saved_task_path && built.saved_task_path.includes("draft_metodologia-entrega"));

    // Execute mode without providers must honestly report NO_CONFIGURADO
    const providers = inspectLlmProviders(env.agentDir);
    assert.equal(providers.some((p) => p.configured), false);
    const noCfg = await executeAiDraft(REAL_WORKSPACE, env.agentDir, env.dataDir, {
      mode: "execute",
      skill: "metodologia-entrega",
      item_id: "00-registro-adaptacion",
    });
    assert.equal(noCfg.ok, false);
    assert.equal(noCfg.status, "NO_CONFIGURADO");
    assert.equal(noCfg.draft_text, null);

    // Real HTTP call against local ephemeral OpenAI-compatible server
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const parsed = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: `\`\`\`markdown\n# Borrador generado para ${parsed.model}\n\n- Revisó: «Pendiente de revisión humana»\n\`\`\``,
                },
              },
            ],
          })
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    process.env.ROS_LLM_BASE_URL = `http://127.0.0.1:${addr.port}/v1`;
    process.env.ROS_LLM_MODEL = "local-test-model";

    try {
      const llmRes = await executeAiDraft(REAL_WORKSPACE, env.agentDir, env.dataDir, {
        mode: "execute",
        skill: "metodologia-entrega",
        item_id: "00-registro-adaptacion",
        provider: "openai_compatible",
      });
      assert.equal(llmRes.ok, true, `LLM execute failed: ${llmRes.error}`);
      assert.equal(llmRes.status, "BORRADOR_GENERADO");
      assert.equal(llmRes.provider_used, "openai_compatible");
      assert.ok(llmRes.draft_text?.includes("# Borrador generado para local-test-model"));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    env.cleanup();
  }
});
