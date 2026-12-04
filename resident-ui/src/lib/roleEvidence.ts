import type { JUnitReport } from "./qaJUnit.ts";
import type { PipelineEvidence } from "./gitlabPipeline.ts";
import type { StoredCiRun } from "./ciEvidence.ts";
import type { ApprovalKind, ApprovalsState } from "./approvals.ts";

export interface EvidenceItem {
  label: string;
  detail: string;
}

export interface EvidenceSection {
  title: string;
  source: string;
  generatedAt: string | null;
  notice: string;
  href?: string;
  items: EvidenceItem[];
}

export interface RoleView {
  id: string;
  title: string;
  description: string;
  sections: EvidenceSection[];
}

interface Inputs {
  pipeline?: PipelineEvidence;
  ciRuns?: StoredCiRun[] | null;
  approvals?: ApprovalsState | null;
  specs: { exists: boolean; specs: Array<{ id: string; title: string; status: string }> } | null;
  state: { exists: boolean; rawMarkdown: string } | null;
  junit: JUnitReport | null;
  decisions: {
    adrs: Array<{ id: string; title: string; status: string; path: string }>;
    doc_specs: Array<{ slug: string; title: string; status: string; path: string; requirements: string[] }>;
  } | null;
  verifiers: {
    available: boolean;
    generated_at: string | null;
    results: Array<{ verifier: string; status: string; method: string; detail: string[]; checked: number }>;
  } | null;
  audit: {
    available: boolean;
    generated_at: string | null;
    findings: Array<{ title: string; pillar: string; severity: string; file: string | null; line: number | null }>;
    scope_notice: string;
  } | null;
  dependencies: {
    report_available: boolean;
    generated_at: string | null;
    dependencies: Array<{
      name: string; current: string | null; target: string | null;
      lag: string | null; unresolved: string | null; deprecated: boolean;
    }>;
  } | null;
}

export function extractNextSteps(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => /^#{2,6}\s+.*pr[oó]ximos pasos\s*:?\s*$/i.test(line));
  if (start < 0) return [];
  const headingLevel = lines[start].match(/^#+/)![0].length;
  const result: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const heading = line.match(/^(#{1,6})\s/);
    if (heading && heading[1].length <= headingLevel) break;
    const item = line.match(/^\s*[-*]\s+(.+?)\s*$/);
    if (item) result.push(item[1]);
  }
  return result;
}

export function readEvidenceSource<T>(name: string, read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    console.error(`[role-evidence] No se pudo leer ${name}:`, error);
    return null;
  }
}

function pipelineStatus(status: string): string {
  const labels: Record<string, string> = {
    created: "Creado",
    waiting_for_resource: "Esperando recurso",
    preparing: "Preparando",
    pending: "Pendiente",
    running: "En ejecución",
    success: "Correcto",
    failed: "Fallido",
    canceled: "Cancelado",
    skipped: "Omitido",
    manual: "Manual",
    scheduled: "Programado",
  };
  return labels[status] ? `${labels[status]} (${status})` : `Estado recibido: ${status}`;
}

export function buildRoleViews(data: Inputs): RoleView[] {
  const junit: EvidenceSection = {
    title: "Resultados JUnit locales",
    source: "data/qa/junit.xml",
    generatedAt: data.junit?.file_modified_at ?? null,
    notice: !data.junit
      ? "Error al leer el reporte JUnit; consulta el registro del servidor."
      : !data.junit.available
        ? "No hay reporte JUnit local. Genera uno en data/qa/junit.xml."
        : "Resultados del archivo recibido. La fecha corresponde a su última modificación, no necesariamente a la ejecución; no representa otras ejecuciones.",
    href: "/gates",
    items: data.junit?.available
      ? [{ label: `${data.junit.total} casos`, detail: `${data.junit.passed} aprobados · ${data.junit.failed} fallidos · ${data.junit.errors} errores · ${data.junit.skipped} omitidos` }]
      : [],
  };
  const nextSteps: EvidenceSection = {
    title: "Próximos pasos registrados",
    source: ".agent/STATE.md · Próximos Pasos",
    generatedAt: null,
    notice: !data.state
      ? "Error al leer la bitácora; consulta el registro del servidor."
      : !data.state.exists
        ? "La bitácora no está disponible."
        : "Texto de la bitácora; puede estar desactualizado y no demuestra responsables ni fechas.",
    href: "/dashboard",
    items: data.state?.exists
      ? extractNextSteps(data.state.rawMarkdown).map((step) => ({ label: step, detail: "Registrado en la bitácora" }))
      : [],
  };
  const specifications: EvidenceSection = {
    title: "Especificaciones y requisitos",
    source: ".agent/SPECS.md y docs/specs/*/spec.md",
    generatedAt: null,
    notice: `${!data.specs ? "Error al leer SPECS.md. " : !data.specs.exists ? "SPECS.md no disponible. " : ""}${!data.decisions ? "Error al leer especificaciones en docs/specs. " : ""}El estado es el registrado en los documentos; no mide avance ni ejecución.`,
    href: "/specs",
    items: [
      ...(data.specs?.specs ?? []).map((s) => ({ label: `${s.id} ${s.title}`, detail: s.status })),
      ...(data.decisions?.doc_specs ?? []).map((s) => ({
        label: s.title,
        detail: `${s.status} · ${s.path} · ${s.requirements.length ? s.requirements.join(", ") : "sin identificadores detectados"}`,
      })),
    ],
  };
  const checkSection = (title: string, names: string[], notice: string): EvidenceSection => ({
    title,
    source: "data/verifiers-report.json o última ejecución en memoria",
    generatedAt: data.verifiers?.generated_at ?? null,
    notice: !data.verifiers ? "Error al leer los verificadores; consulta el registro del servidor." : data.verifiers.available ? notice : "No hay reporte de verificadores disponible o es inválido. Ejecútalos en Compuertas.",
    href: "/gates",
    items: data.verifiers?.available
      ? names.map((name) => {
          const result = data.verifiers?.results.find((r) => r.verifier === name);
          return {
            label: name,
            detail: result
              ? `${result.status} · ${result.method} · ${result.checked} revisados${result.detail.length ? ` · ${result.detail.join("; ")}` : ""}`
              : "NO EVALUADO en este reporte",
          };
        })
      : [],
  });
  const adr: EvidenceSection = {
    title: "Decisiones de arquitectura",
    source: "DECISIONS/ y documentacion/adr/",
    generatedAt: null,
    notice: data.decisions ? "Estado declarado en los documentos; requiere revisión humana." : "Error al leer decisiones y especificaciones; consulta el registro del servidor.",
    href: "/specs",
    items: (data.decisions?.adrs ?? []).map((a) => ({ label: a.title, detail: `${a.status} · ${a.path}` })),
  };
  const audit: EvidenceSection = {
    title: "Hallazgos de seguridad de la auditoría local",
    source: "data/micro-audit-report.json o última ejecución en memoria",
    generatedAt: data.audit?.generated_at ?? null,
    notice: !data.audit ? "Error al leer la auditoría; consulta el registro del servidor." : data.audit.available
      ? `Resultado de la última auditoría disponible; ausencia de hallazgos no demuestra ausencia de riesgos. ${data.audit.scope_notice}`
      : "No hay auditoría local disponible o el reporte es inválido. Ejecútala en Auditoría Local.",
    href: "/audit",
    items: data.audit?.available
      ? data.audit.findings.filter((f) => f.pillar.toLowerCase() === "seguridad").map((f) => ({
          label: f.title,
          detail: `${f.severity} · ${f.file || "sin archivo"}${f.line != null ? `:${f.line}` : ""}`,
        }))
      : [],
  };
  const dependencies: EvidenceSection = {
    title: "Dependencias analizadas",
    source: "data/outdated-dependencies.json",
    generatedAt: data.dependencies?.generated_at ?? null,
    notice: !data.dependencies ? "Error al leer dependencias; consulta el registro del servidor." : data.dependencies.report_available
      ? "Versiones del último reporte disponible; no representa el estado de despliegues o pipelines."
      : "No hay reporte de dependencias disponible o es inválido. Genera uno desde Compuertas.",
    href: "/gates",
    items: data.dependencies?.report_available
      ? data.dependencies.dependencies.filter((d) => d.deprecated || d.lag || d.unresolved).map((d) => ({
          label: d.name,
          detail: `${d.current || "versión desconocida"} → ${d.target || "sin destino"} · ${d.unresolved || (d.deprecated ? "obsoleta" : d.lag)}`,
        }))
      : [],
  };
  const pipelineData = data.pipeline;
  const pipeline: EvidenceSection = {
    title: "Último pipeline de GitLab",
    source: "GitLab API · proyecto configurado",
    generatedAt: pipelineData?.state === "available" || pipelineData?.state === "empty" ? pipelineData.observedAt : null,
    notice: !pipelineData || pipelineData.state === "not_configured"
      ? "No configurado. No se consultó ningún servicio."
      : pipelineData.state === "invalid_config"
        ? "Configuración incompleta o insegura; no se consultó GitLab."
        : pipelineData.state === "unavailable"
          ? "GitLab no disponible o respuesta inválida; consulta el registro del servidor."
          : pipelineData.state === "empty"
            ? `GitLab no devolvió pipelines para el proyecto ${pipelineData.projectId}.`
            : "Último pipeline devuelto por GitLab, en cualquier rama; la fecha de referencia es la consulta, no la ejecución.",
    items: pipelineData?.state === "available" ? [{
      label: `Proyecto ${pipelineData.projectId} · pipeline ${pipelineData.id}`,
      detail: `${pipelineStatus(pipelineData.status)} · rama ${pipelineData.ref} · creado ${pipelineData.createdAt}`,
    }] : [],
  };
  const ciRuns: EvidenceSection = {
    title: "Ejecuciones CI con reporte JUnit",
    source: "POST /api/ci/junit · evidencia recibida y resumida por Resident UI",
    generatedAt: data.ciRuns?.[0]?.finished_at ?? null,
    notice: data.ciRuns === null || data.ciRuns === undefined
      ? "No se pudo leer el historial CI; consulta el registro del servidor."
      : data.ciRuns.length === 0
        ? "No hay ejecuciones CI recibidas dentro del periodo de retención."
        : "Ejecuciones enviadas con credencial del proyecto. Se guarda solo el resumen JUnit, no el XML ni las salidas de pruebas. Los datos expiran a los 90 días.",
    items: data.ciRuns?.slice(0, 20).map((run) => ({
      label: `Job CI de pipeline ${run.pipeline_id} · ${run.status}`,
      detail: `${run.ref} · commit ${run.commit_sha.slice(0, 12)} · finalizó ${run.finished_at} · ${run.junit.total} pruebas: ${run.junit.passed} aprobadas, ${run.junit.failed} fallidas, ${run.junit.errors} errores, ${run.junit.skipped} omitidas`,
    })) ?? [],
  };
  const approvalSection = (title: string, kinds: ApprovalKind[] | null): EvidenceSection => {
    const ap = data.approvals;
    if (ap === undefined || ap === null) {
      return {
        title,
        source: ".agent/approvals.jsonl (encadenado SHA-256)",
        generatedAt: null,
        notice: ap === null ? "Error al leer .agent/approvals.jsonl; consulta el registro del servidor." : "Sin aprobaciones o decisiones registradas todavía.",
        href: "/approvals",
        items: [],
      };
    }
    const items = kinds ? ap.items.filter((i) => kinds.includes(i.kind)) : ap.items;
    const notice =
      ap.integrity.status === "ALTERADA"
        ? `ALERTA: la cadena SHA-256 de .agent/approvals.jsonl está alterada (${ap.integrity.detail}).`
        : items.length === 0
          ? "Sin registros humanos de este tipo en .agent/approvals.jsonl."
          : `Bitácora humana append-only (${ap.integrity.status})${ap.counts.expired_exceptions > 0 ? ` · ⚠ ${ap.counts.expired_exceptions} excepción(es) vencida(s)` : ""}.`;
    return {
      title,
      source: ".agent/approvals.jsonl (encadenado SHA-256)",
      generatedAt: items[0]?.updated_at ?? null,
      notice,
      href: "/approvals",
      items: items.slice(0, 20).map((i) => ({
        label: `${i.id} · ${i.title}`,
        detail: `${i.status}${i.expired ? " (VENCIDA)" : ""} · ${i.decided_by} (${i.decided_role})${i.expires_at ? ` · vence ${i.expires_at}` : ""}`,
      })),
    };
  };
  return [
    { id: "gestion", title: "Gestión del proyecto", description: "Seguimiento de lo documentado y aprobaciones humanas registradas en .agent/approvals.jsonl.", sections: [specifications, nextSteps, approvalSection("Aprobaciones y decisiones humanas", ["approval", "decision"])] },
    { id: "analisis", title: "Análisis funcional", description: "Consulta las especificaciones y los identificadores registrados. Las reglas de negocio requieren una fuente específica.", sections: [specifications] },
    { id: "qa", title: "Pruebas y QA", description: "Distingue verificaciones estáticas, que no son resultados de pruebas ejecutadas, de reportes locales y ejecuciones CI recibidas con procedencia.", sections: [checkSection("Trazabilidad e aislamiento", ["spec_traceability", "tests_isolated"], "Comprobaciones estáticas o heurísticas, no resultados de ejecución de pruebas."), ciRuns, junit] },
    { id: "dba", title: "Datos y migraciones", description: "Comprobaciones sobre SQL del proyecto; no inspeccionan la base de datos viva.", sections: [checkSection("Esquema y auditoría", ["data_dictionary", "pii_classified", "pk_uuid", "audit_triggers"], "La fuente del verificador es el código; no certifica el esquema desplegado.")] },
    { id: "seguridad", title: "Seguridad", description: "Consulta los hallazgos disponibles, verificadores y excepciones de riesgo aceptadas con vencimiento.", sections: [audit, checkSection("Autorización y webhooks", ["endpoints_auth", "webhooks_fail_closed"], "Comprobaciones heurísticas; no sustituyen una revisión de seguridad."), approvalSection("Excepciones de riesgo registradas", ["exception"])] },
    { id: "operaciones", title: "Entrega y operación", description: "CI puede consultarse si se configura GitLab; despliegues y salud por ambiente no están conectados.", sections: [dependencies, checkSection("Observabilidad", ["observability_min", "observability_production"], "Comprobaciones del código, no sondas del ambiente desplegado."), pipeline] },
    { id: "arquitectura", title: "Arquitectura", description: "Decisiones, ADR y contratos registrados; las integraciones y dependencias arquitectónicas no están inventariadas automáticamente.", sections: [adr, specifications, approvalSection("Decisiones técnicas registradas", ["decision"])] },
  ];
}
