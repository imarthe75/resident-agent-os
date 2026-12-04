import assert from "node:assert/strict";
import test from "node:test";
import { buildRoleViews, extractNextSteps, readEvidenceSource } from "../src/lib/roleEvidence.ts";

function emptyInputs() {
  return {
    specs: { exists: false, specs: [] },
    state: { exists: false, rawMarkdown: "" },
    junit: { available: false },
    decisions: { adrs: [], doc_specs: [] },
    verifiers: { available: false, generated_at: null, results: [] },
    audit: { available: false, generated_at: null, findings: [], scope_notice: "" },
    dependencies: { report_available: false, generated_at: null, dependencies: [] },
  };
}

test("missing evidence is disclosed for each role without claiming successful checks", () => {
  const views = buildRoleViews(emptyInputs());
  assert.equal(views.length, 7);
  const qa = views.find((v) => v.id === "qa")!;
  assert.match(qa.description, /no son resultados de pruebas ejecutadas/);
  assert.match(qa.sections[0].notice, /No hay reporte/);
  assert.deepEqual(qa.sections[0].items, []);
  const security = views.find((v) => v.id === "seguridad")!;
  assert.match(security.sections[0].notice, /No hay auditoría/);
});

test("management displays only the recorded next steps, not later sections", () => {
  const markdown = "# Bitácora\n### 🚀 Próximos Pasos:\n- Revisar contrato\n* Confirmar alcance\n### Cierre\n- Otra sección";
  assert.deepEqual(extractNextSteps(markdown), ["Revisar contrato", "Confirmar alcance"]);
  const views = buildRoleViews({ ...emptyInputs(), state: { exists: true, rawMarkdown: markdown } });
  const steps = views.find((v) => v.id === "gestion")!.sections[1];
  assert.deepEqual(steps.items.map((item) => item.label), ["Revisar contrato", "Confirmar alcance"]);
  assert.match(steps.notice, /desactualizado/);
  assert.deepEqual(extractNextSteps("# Sin bitácora"), []);
});

test("QA shows the supplied JUnit counts and distinguishes a read failure", () => {
  const views = buildRoleViews({
    ...emptyInputs(),
    junit: { available: true, file_modified_at: "2026-12-01T10:00:00Z", total: 3, passed: 1, failed: 1, errors: 0, skipped: 1 },
  });
  assert.match(views.find((v) => v.id === "qa")!.sections[1].items[0].detail, /1 aprobados · 1 fallidos · 0 errores · 1 omitidos/);
  assert.equal(views.find((v) => v.id === "qa")!.sections[1].generatedAt, "2026-12-01T10:00:00Z");
  assert.match(views.find((v) => v.id === "qa")!.sections[1].notice, /última modificación, no necesariamente a la ejecución/);
  const failed = buildRoleViews({ ...emptyInputs(), junit: null });
  assert.match(failed.find((v) => v.id === "qa")!.sections[1].notice, /Error al leer/);
});

test("operations distinguishes unavailable CI from the latest observed pipeline", () => {
  const unavailable = buildRoleViews({ ...emptyInputs(), pipeline: { state: "unavailable" } });
  const unavailableCi = unavailable.find((v) => v.id === "operaciones")!.sections[2];
  assert.match(unavailableCi.notice, /no disponible/);
  assert.deepEqual(unavailableCi.items, []);
  const views = buildRoleViews({
    ...emptyInputs(),
    pipeline: { state: "available", observedAt: "2026-12-01T11:00:00Z", projectId: "12", id: 45, status: "failed", ref: "main", createdAt: "2026-12-01T10:00:00Z" },
  });
  const ci = views.find((v) => v.id === "operaciones")!.sections[2];
  assert.equal(ci.generatedAt, "2026-12-01T11:00:00Z");
  assert.match(ci.items[0].detail, /Fallido \(failed\).*main/);
  assert.match(ci.notice, /cualquier rama/);
});

test("a failed source is logged and leaves the other role evidence available", () => {
  const originalError = console.error;
  const errors: unknown[][] = [];
  console.error = (...args: unknown[]) => { errors.push(args); };
  try {
    const audit = readEvidenceSource("auditoría", () => { throw new Error("acceso denegado"); });
    const views = buildRoleViews({
      ...emptyInputs(),
      audit,
      specs: { exists: true, specs: [{ id: "RF-1", title: "Ingreso", status: "BORRADOR" }] },
    });
    assert.equal(errors.length, 1);
    assert.match(String(errors[0][0]), /auditoría/);
    assert.match(views.find((v) => v.id === "seguridad")!.sections[0].notice, /Error al leer/);
    assert.equal(views.find((v) => v.id === "gestion")!.sections[0].items[0].label, "RF-1 Ingreso");
  } finally {
    console.error = originalError;
  }
});

test("role views retain source statuses and never invent results for missing checks", () => {
  const data = emptyInputs();
  const views = buildRoleViews({
    ...data,
    specs: { exists: true, specs: [{ id: "RF-1", title: "Ingreso", status: "BORRADOR" }] },
    decisions: {
      adrs: [{ id: "1", title: "Separar servicios", status: "PROPUESTO", path: "DECISIONS/1.md" }],
      doc_specs: [{ slug: "login", title: "Ingreso", status: "APROBADO", path: "docs/specs/login/spec.md", requirements: ["RF-1"] }],
    },
    verifiers: {
      available: true,
      generated_at: "2026-12-01T10:00:00Z",
      results: [{ verifier: "data_dictionary", status: "NO_CUMPLE", method: "static", detail: ["tabla.columna sin comentario"], checked: 1 }],
    },
    audit: {
      available: true,
      generated_at: "2026-12-01T09:00:00Z",
      scope_notice: "Solo archivos locales.",
      findings: [
        { title: "Control ausente", pillar: "seguridad", severity: "ALTA", file: "a.py", line: 42 },
        { title: "Estilo", pillar: "desarrollo", severity: "BAJA", file: "b.py", line: 2 },
      ],
    },
    dependencies: {
      report_available: true,
      generated_at: "2026-12-01T08:00:00Z",
      dependencies: [
        { name: "pkg", current: "1.0", target: "2.0", lag: "major", unresolved: null, deprecated: false },
        { name: "ok", current: "1.0", target: "1.0", lag: null, unresolved: null, deprecated: false },
      ],
    },
  });
  const dba = views.find((v) => v.id === "dba")!.sections[0];
  assert.equal(dba.generatedAt, "2026-12-01T10:00:00Z");
  assert.match(dba.items[0].detail, /NO_CUMPLE.*tabla.columna/);
  assert.match(dba.items[1].detail, /NO EVALUADO/);
  assert.deepEqual(views.find((v) => v.id === "seguridad")!.sections[0].items, [
    { label: "Control ausente", detail: "ALTA · a.py:42" },
  ]);
  assert.equal(views.find((v) => v.id === "operaciones")!.sections[0].items[0].label, "pkg");
  assert.match(views.find((v) => v.id === "arquitectura")!.sections[0].items[0].detail, /PROPUESTO/);
  assert.match(views.find((v) => v.id === "analisis")!.sections[0].items[1].detail, /RF-1/);
});
