import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import {
  buildZip,
  countPendingMarkers,
  detectProjectFacts,
  fillControlTable,
  runProjectDeliverablesPackage,
} from "../src/lib/methodologyBatch.ts";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const REAL_WORKSPACE = fs.existsSync(path.join(REPO_ROOT, "skills")) ? REPO_ROOT : process.env.WORKSPACE_ROOT || REPO_ROOT;
const genericMethodology = fs.existsSync(path.join(REAL_WORKSPACE, "skills", "metodologia-entrega", "ui-action.json"));

function tmp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ros-batch-"));
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test("detectProjectFacts: solo reporta evidencia real del workspace", () => {
  const t = tmp();
  try {
    fs.writeFileSync(path.join(t.root, "Dockerfile"), "FROM node:24\n");
    fs.writeFileSync(path.join(t.root, "package.json"), JSON.stringify({ dependencies: { react: "19" } }));
    fs.mkdirSync(path.join(t.root, "DECISIONS"));
    fs.writeFileSync(path.join(t.root, "DECISIONS", "0001-x.md"), "# x\n");
    const f = detectProjectFacts(t.root, "demo");
    assert.equal(f.project_name, "demo");
    assert.equal(f.has_dockerfile, true);
    assert.equal(f.has_frontend, true);
    assert.equal(f.adr_count, 1);
    const empty = tmp();
    const g = detectProjectFacts(empty.root, "vacio");
    assert.equal(g.has_dockerfile, false);
    assert.equal(g.has_decisions, false);
    empty.cleanup();
  } finally {
    t.cleanup();
  }
});

test("fillControlTable rellena proyecto/fecha y deja pendientes humanos", () => {
  const md = "| Proyecto | «nombre del proyecto» |\n| Fecha | «AAAA-MM-DD» |\n| Elaboró | «nombre y rol» |\n";
  const out = fillControlTable(md, { project_name: "P1", date: "2026-11-30" } as never);
  assert.match(out, /P1/);
  assert.match(out, /2026-11-30/);
  assert.equal(countPendingMarkers(out), 1);
});

test("buildZip genera un ZIP legible (firma, CRC e inflado correctos)", () => {
  const data = Buffer.from("hola mundo ".repeat(50));
  const zip = buildZip([{ name: "a/b.txt", data }]);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const compSize = zip.readUInt32LE(18);
  const nameLen = zip.readUInt16LE(26);
  const comp = zip.subarray(30 + nameLen, 30 + nameLen + compSize);
  assert.deepEqual(zlib.inflateRawSync(comp), data);
  assert.equal(zip.readUInt32LE(14), zlib.crc32(data) >>> 0);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
});

test("paquete metodologia-entrega: genera .docx borrador reales, omite lo que no aplica y no inventa datos", { skip: genericMethodology ? false : "skill genérica no incluida en esta distribución" }, async () => {
  const ws = tmp();
  const data = tmp();
  try {
    // Workspace aislado: copia de las skills reales + proyecto sin Dockerfile/frontend/DECISIONS
    fs.cpSync(path.join(REAL_WORKSPACE, "skills", "metodologia-entrega"), path.join(ws.root, "skills", "metodologia-entrega"), { recursive: true });
    fs.mkdirSync(path.join(ws.root, ".agent"));
    const rec = await runProjectDeliverablesPackage(ws.root, path.join(ws.root, ".agent"), data.root, {
      skill: "metodologia-entrega",
      project_name: "proyecto-demo",
      organizacion: "Org Demo",
    });
    assert.equal(rec.ok, true, rec.error || rec.stderr);
    const parsed = rec.parsed_json as { reports: Array<{ id: string; status: string; pending_markers: number }> };
    const by = Object.fromEntries(parsed.reports.map((r) => [r.id, r]));
    assert.equal(by["10-requerimientos.md"].status, "GENERADO_BORRADOR");
    assert.ok(by["10-requerimientos.md"].pending_markers > 0, "los pendientes humanos deben seguir marcados");
    assert.equal(by["50-runbook-despliegue.md"].status, "NO_APLICA");
    assert.equal(by["22-especificacion-campos.md"].status, "NO_APLICA");
    assert.equal(by["20-adr.md"].status, "NO_APLICA");
    assert.equal(by["03-solicitud-cambio.md"].status, "NO_APLICA");
    const zip = rec.files.find((f) => f.name.endsWith(".zip"));
    assert.ok(zip && zip.size_bytes > 1000);
    const docx = rec.files.filter((f) => f.name.endsWith(".docx"));
    assert.ok(docx.length >= 10, `se esperaban >=10 .docx, hubo ${docx.length}`);
    const docxBuf = fs.readFileSync(path.join(data.root, "generated", rec.run_id, docx[0].rel_path));
    assert.equal(docxBuf.subarray(0, 2).toString(), "PK");
    const md = fs.readFileSync(path.join(data.root, "generated", rec.run_id, "docs/entregables/etapa-1/10-requerimientos.md"), "utf-8");
    assert.match(md, /proyecto-demo/);
    assert.match(md, /«nombre y rol»/);
  } finally {
    ws.cleanup();
    data.cleanup();
  }
});

test("paquete metodologia-entrega: con Dockerfile + DECISIONS + frontend aplican runbook, ADR y campos", { skip: genericMethodology ? false : "skill genérica no incluida en esta distribución" }, async () => {
  const ws = tmp();
  const data = tmp();
  try {
    fs.cpSync(path.join(REAL_WORKSPACE, "skills", "metodologia-entrega"), path.join(ws.root, "skills", "metodologia-entrega"), { recursive: true });
    fs.mkdirSync(path.join(ws.root, ".agent"));
    fs.writeFileSync(path.join(ws.root, "Dockerfile"), "FROM node:24\n");
    fs.writeFileSync(path.join(ws.root, "package.json"), JSON.stringify({ dependencies: { next: "16" } }));
    fs.mkdirSync(path.join(ws.root, "DECISIONS"));
    const rec = await runProjectDeliverablesPackage(ws.root, path.join(ws.root, ".agent"), data.root, { skill: "metodologia-entrega", project_name: "p2" });
    const parsed = rec.parsed_json as { reports: Array<{ id: string; status: string }> };
    const by = Object.fromEntries(parsed.reports.map((r) => [r.id, r.status]));
    assert.equal(by["50-runbook-despliegue.md"], "GENERADO_BORRADOR");
    assert.equal(by["22-especificacion-campos.md"], "GENERADO_BORRADOR");
    assert.equal(by["20-adr.md"], "GENERADO_BORRADOR");
    const runbook = fs.readFileSync(path.join(data.root, "generated", rec.run_id, "docs/entregables/etapa-5/50-runbook-despliegue.md"), "utf-8");
    assert.match(runbook, /Evidencia detectada del repositorio/);
    assert.match(runbook, /Dockerfile presente/);
  } finally {
    ws.cleanup();
    data.cleanup();
  }
});

test("paquete generador-entregables-ca (contrato JSON): esqueletos honestos, sin .docx inventados", async (t) => {
  const skillSrc = path.join(REAL_WORKSPACE, "skills", "generador-entregables-ca");
  if (!fs.existsSync(path.join(skillSrc, "ui-action.json"))) {
    t.skip("skill de entregables de la organización no presente en este workspace (es opcional)");
    return;
  }
  const ws = tmp();
  const data = tmp();
  try {
    fs.cpSync(skillSrc, path.join(ws.root, "skills", "generador-entregables-ca"), { recursive: true, filter: (s) => !s.includes("node_modules") });
    fs.mkdirSync(path.join(ws.root, ".agent"));
    const rec = await runProjectDeliverablesPackage(ws.root, path.join(ws.root, ".agent"), data.root, { skill: "generador-entregables-ca", project_name: "p3" });
    assert.equal(rec.ok, true, rec.error || "");
    const parsed = rec.parsed_json as { reports: Array<{ id: string; status: string; pending_markers: number }> };
    assert.equal(parsed.reports.length, 51);
    assert.ok(parsed.reports.every((r) => r.status === "ESQUELETO_PENDIENTE"));
    assert.ok(rec.files.every((f) => !f.name.endsWith(".docx")));
    const sk = JSON.parse(fs.readFileSync(path.join(data.root, "generated", rec.run_id, "payloads_pendientes/0A-2b.payload.json"), "utf-8"));
    assert.equal(sk.codigo, "0A-2b");
    assert.equal(sk.proyecto, "p3");
  } finally {
    ws.cleanup();
    data.cleanup();
  }
});
