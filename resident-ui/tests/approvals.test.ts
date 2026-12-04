import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createApprovalEntry,
  exportApprovalsMarkdown,
  getApprovalsPath,
  isHumanActor,
  isValidCalendarDate,
  readApprovalsState,
  transitionApprovalEntry,
} from "../src/lib/approvals.ts";
import { buildRoleViews } from "../src/lib/roleEvidence.ts";

function makeTempAgentDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ros-approvals-test-"));
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("approvals: rejects non-human AI/bot approvers and invalid calendar dates", () => {
  assert.equal(isHumanActor("María López"), true);
  assert.equal(isHumanActor("mlopez@org.local"), true);
  for (const bot of ["agent", "AI", "LLM", "copilot", "claude", "gemini", "resident-agent-os", "system", "auto"]) {
    assert.equal(isHumanActor(bot), false, `expected ${bot} to be rejected`);
  }
  assert.equal(isValidCalendarDate("2026-12-31"), true);
  assert.equal(isValidCalendarDate("2026-02-30"), false);
  assert.equal(isValidCalendarDate("not-a-date"), false);
});

test("approvals: append-only SHA-256 chain, transitions, expiration, tamper detection and markdown export", () => {
  const env = makeTempAgentDir();
  try {
    const empty = readApprovalsState(env.dir);
    assert.equal(empty.integrity.status, "SIN_DATOS");
    assert.equal(empty.counts.total, 0);

    // Reject agent self-approval
    const badActor = createApprovalEntry(env.dir, {
      kind: "approval",
      title: "Auto-aprobación prohibida",
      decided_by: "claude",
      rationale: "Intento de aprobación automática",
    });
    assert.equal(badActor.ok, false);

    // Exception requires valid expiration date
    const missingExp = createApprovalEntry(env.dir, {
      kind: "exception",
      title: "Excepción sin fecha",
      decided_by: "Ana Ruiz",
      rationale: "Justificación suficiente para probar fecha",
    });
    assert.equal(missingExp.ok, false);

    // Create decision + exception
    const created = createApprovalEntry(env.dir, {
      kind: "decision",
      title: "Usar PostgreSQL 19 con pgvector en Hub local",
      decided_by: "Carlos Méndez",
      decided_role: "Arquitectura",
      reference: "DECISIONS/0009",
      rationale: "Unifica memoria semántica y auditoría sin añadir motores adicionales.",
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const exc = createApprovalEntry(env.dir, {
      kind: "exception",
      title: "HTTP interno temporal para GitLab en LAN",
      status: "APROBADA",
      decided_by: "Laura Torres",
      decided_role: "Seguridad",
      reference: "SEC-TLS-INTERNAL",
      expires_at: "2026-11-01",
      rationale: "Permitido solo en red privada 10.x hasta desplegar proxy TLS interno.",
    });
    assert.equal(exc.ok, true);

    // Transition decision from PENDIENTE -> APROBADA (append-only: original line stays intact)
    const tr = transitionApprovalEntry(env.dir, {
      id: created.record.id,
      status: "APROBADA",
      decided_by: "Elena Silva",
      decided_role: "Líder Técnico",
      rationale: "Validado en comité de arquitectura con pruebas en verde.",
    });
    assert.equal(tr.ok, true);

    const state = readApprovalsState(env.dir, "2026-12-04");
    assert.equal(state.integrity.status, "INTEGRA");
    assert.equal(state.integrity.checked_events, 3);
    assert.equal(state.counts.total, 2);
    assert.equal(state.counts.aprobada, 2);
    assert.equal(state.counts.expired_exceptions, 1);

    const decItem = state.items.find((i) => i.id === created.record.id)!;
    assert.equal(decItem.status, "APROBADA");
    assert.equal(decItem.decided_by, "Elena Silva");
    assert.equal(decItem.history.length, 2);

    const md = exportApprovalsMarkdown(state);
    assert.match(md, /Cadena SHA-256|INTEGRA/);
    assert.match(md, /Elena Silva/);
    assert.match(md, /VENCIDA/);

    // Role views integration
    const views = buildRoleViews({
      specs: { exists: false, specs: [] },
      state: { exists: false, rawMarkdown: "" },
      junit: { available: false },
      decisions: { adrs: [], doc_specs: [] },
      verifiers: { available: false, generated_at: null, results: [] },
      audit: { available: false, generated_at: null, findings: [], scope_notice: "" },
      dependencies: { report_available: false, generated_at: null, dependencies: [] },
      approvals: state,
    });
    const secExc = views.find((v) => v.id === "seguridad")!.sections[2];
    assert.equal(secExc.items.length, 1);
    assert.match(secExc.items[0].detail, /VENCIDA/);
    const archDec = views.find((v) => v.id === "arquitectura")!.sections[2];
    assert.equal(archDec.items.length, 1);

    // Tamper 1 byte in .agent/approvals.jsonl and verify detection + write block
    const filePath = getApprovalsPath(env.dir);
    const raw = fs.readFileSync(filePath, "utf-8");
    fs.writeFileSync(filePath, raw.replace("Carlos Méndez", "Carlos Xéndez"), "utf-8");
    const tampered = readApprovalsState(env.dir, "2026-12-04");
    assert.equal(tampered.integrity.status, "ALTERADA");
    assert.equal(tampered.integrity.broken_at_line, 1);

    const blockedWrite = createApprovalEntry(env.dir, {
      kind: "approval",
      title: "Debe bloquearse sobre cadena alterada",
      decided_by: "Ana Ruiz",
      rationale: "No debe escribirse cuando la cadena ya está rota.",
    });
    assert.equal(blockedWrite.ok, false);
  } finally {
    env.cleanup();
  }
});
