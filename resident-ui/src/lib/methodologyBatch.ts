import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  buildErrorRecord,
  collectGeneratedFiles,
  makeRunId,
  persistRunRecord,
  recordSkillTelemetry,
  resolveSkillDir,
  spawnScriptAsync,
  type SkillRunRecord,
  type UiActionManifest,
} from "./skillActions.ts";

/**
 * Generación en lote («paquete completo») de los entregables de metodología que aplican al proyecto.
 *
 * Reglas de honestidad (AGENTS.md §1 y plantillas/README.md):
 *  - Solo se rellena lo DERIVABLE del repositorio (nombre, fecha, stack, Dockerfile, ADR, CI).
 *  - Secciones `> Llena: persona` y datos no derivables quedan como «pendiente» (nunca se inventan).
 *  - Los .docx del conjunto Markdown se emiten en modo BORRADOR (marca de agua + lista de pendientes).
 *  - Para el conjunto con contrato JSON se emiten esqueletos de payload con los campos que faltan; no se genera .docx sin datos reales.
 */

export interface ProjectFacts {
  project_name: string;
  date: string;
  stacks: string[];
  has_dockerfile: boolean;
  has_compose: boolean;
  has_ci: boolean;
  has_frontend: boolean;
  has_decisions: boolean;
  adr_count: number;
  readme_summary: string | null;
  evidence: string[];
}

export interface BatchItemReport {
  id: string;
  title: string;
  applies: boolean;
  reason: string;
  status: "GENERADO_BORRADOR" | "ESQUELETO_PENDIENTE" | "NO_APLICA" | "ERROR";
  pending_markers: number;
  files: string[];
  detail?: string;
}

const FRONTEND_DEPS = ["react", "next", "@angular/core", "vue", "svelte"];

function exists(root: string, rel: string): boolean {
  return fs.existsSync(path.join(root, rel));
}

function readJsonSafe(abs: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(abs, "utf-8")) as Record<string, unknown>;
  } catch (err) {
    console.debug(`[methodologyBatch] No se pudo leer JSON ${abs}:`, err);
    return null;
  }
}

/** Detecta hechos verificables del workspace; nunca inventa valores. */
export function detectProjectFacts(workspaceRoot: string, projectNameOverride?: string): ProjectFacts {
  const stacks: string[] = [];
  const evidence: string[] = [];
  let hasFrontend = false;

  const pkgPath = path.join(workspaceRoot, "package.json");
  const pkg = fs.existsSync(pkgPath) ? readJsonSafe(pkgPath) : null;
  if (pkg) {
    stacks.push("Node.js / npm");
    evidence.push("package.json presente");
    const deps = { ...((pkg.dependencies as Record<string, string>) || {}), ...((pkg.devDependencies as Record<string, string>) || {}) };
    const fe = FRONTEND_DEPS.filter((d) => d in deps);
    if (fe.length) {
      hasFrontend = true;
      stacks.push(`Frontend (${fe.join(", ")})`);
    }
  }
  const resUiPkg = path.join(workspaceRoot, "resident-ui", "package.json");
  if (!pkg && fs.existsSync(resUiPkg)) {
    stacks.push("Node.js / npm (resident-ui)");
    hasFrontend = true;
  }
  if (exists(workspaceRoot, "pom.xml") || exists(workspaceRoot, "build.gradle")) {
    stacks.push("Java (Maven/Gradle)");
    evidence.push("pom.xml / build.gradle presente");
  }
  if (exists(workspaceRoot, "pyproject.toml") || exists(workspaceRoot, "requirements.txt")) {
    stacks.push("Python");
    evidence.push("pyproject.toml / requirements.txt presente");
  }
  if (exists(workspaceRoot, "angular.json")) hasFrontend = true;

  const hasDockerfile = exists(workspaceRoot, "Dockerfile") || exists(workspaceRoot, "resident-ui/Dockerfile");
  const hasCompose = exists(workspaceRoot, "docker-compose.yml") || exists(workspaceRoot, "compose.yaml");
  const hasCi = exists(workspaceRoot, ".gitlab-ci.yml") || exists(workspaceRoot, ".github/workflows");
  if (hasDockerfile) evidence.push("Dockerfile presente");
  if (hasCompose) evidence.push("docker-compose.yml presente");
  if (hasCi) evidence.push("Pipeline CI presente (.gitlab-ci.yml o GitHub Actions)");

  const decisionsDir = path.join(workspaceRoot, "DECISIONS");
  let adrCount = 0;
  if (fs.existsSync(decisionsDir)) {
    adrCount = fs.readdirSync(decisionsDir).filter((f) => /^\d{4}-.*\.md$/.test(f)).length;
    evidence.push(`DECISIONS/ con ${adrCount} ADR`);
  }

  let readmeSummary: string | null = null;
  const readme = path.join(workspaceRoot, "README.md");
  if (fs.existsSync(readme)) {
    const para = fs
      .readFileSync(readme, "utf-8")
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .find((p) => p && !p.startsWith("#") && !p.startsWith("|") && !p.startsWith("```") && p.length > 30);
    if (para) readmeSummary = para.replace(/\s+/g, " ").slice(0, 300);
  }

  const name = (projectNameOverride || process.env.ROS_PROJECT_ID || "").trim() || path.basename(path.resolve(workspaceRoot));
  return {
    project_name: name,
    date: new Date().toISOString().slice(0, 10),
    stacks,
    has_dockerfile: hasDockerfile,
    has_compose: hasCompose,
    has_ci: hasCi,
    has_frontend: hasFrontend,
    has_decisions: fs.existsSync(decisionsDir),
    adr_count: adrCount,
    readme_summary: readmeSummary,
    evidence,
  };
}

interface TemplateRule {
  applies: (f: ProjectFacts) => { ok: boolean; reason: string };
  facts_block?: boolean;
}

const ALWAYS = (reason: string) => () => ({ ok: true, reason });
const ON_DEMAND = (reason: string) => () => ({ ok: false, reason });

/** Reglas de aplicabilidad por plantilla (prefijo numérico del archivo). */
const TEMPLATE_RULES: Record<string, TemplateRule> = {
  "00": { applies: ALWAYS("Todo proyecto registra su adaptación (tailoring) al inicio.") },
  "01": { applies: ALWAYS("Todo proyecto tiene plan (alcance, RACI, calendario, riesgos).") },
  "02": { applies: ALWAYS("Informe periódico de avance del proyecto en curso.") },
  "03": { applies: ON_DEMAND("Se crea solo cuando surge un cambio de alcance; no se genera por adelantado.") },
  "10": { applies: ALWAYS("Etapa 1: requerimientos del proyecto.") },
  "11": { applies: ALWAYS("Etapa 1: trazabilidad requerimiento ↔ diseño ↔ prueba.") },
  "12": { applies: ALWAYS("Etapa 1: estimación del trabajo.") },
  "13": { applies: ALWAYS("Etapa 1: casos de aceptación.") },
  "20": {
    applies: (f) =>
      f.has_decisions
        ? { ok: true, reason: `Existe DECISIONS/ (${f.adr_count} ADR): se emite plantilla para la siguiente decisión.` }
        : { ok: false, reason: "No hay carpeta DECISIONS/: no hay decisiones de arquitectura documentadas que formalizar." },
    facts_block: true,
  },
  "21": { applies: ALWAYS("Etapa 2: diseño técnico (arquitectura, datos, contratos)."), facts_block: true },
  "22": {
    applies: (f) =>
      f.has_frontend
        ? { ok: true, reason: "Se detectó interfaz de usuario (frontend): requiere especificación de campos y validaciones." }
        : { ok: false, reason: "No se detectó frontend en el repositorio." },
  },
  "30": { applies: ALWAYS("Etapa 3: informe de verificación del incremento.") },
  "40": { applies: ALWAYS("Etapa 4: registro de ejecución de aceptación.") },
  "41": { applies: ALWAYS("Etapa 4: acta de aceptación.") },
  "50": {
    applies: (f) =>
      f.has_dockerfile || f.has_compose || f.has_ci
        ? { ok: true, reason: "Se detectó Dockerfile/compose/CI: hay un procedimiento de despliegue que documentar." }
        : { ok: false, reason: "No se detectó artefacto de despliegue (Dockerfile, compose o CI)." },
    facts_block: true,
  },
  "51": {
    applies: (f) =>
      f.has_dockerfile || f.has_compose || f.has_ci
        ? { ok: true, reason: "Hay despliegue: se requiere evidencia de rollback probado." }
        : { ok: false, reason: "No se detectó artefacto de despliegue." },
    facts_block: true,
  },
  "52": { applies: ALWAYS("Etapa 5: acta de despliegue y entrega.") },
  "53": { applies: ALWAYS("Etapa 5: lecciones aprendidas.") },
  "60": { applies: ON_DEMAND("Ticket de soporte: se crea por incidente, no por adelantado.") },
  "61": { applies: ON_DEMAND("Mini-diseño de soporte: se crea por ticket, no por adelantado.") },
  "90": { applies: ALWAYS("Acta de cierre de etapa.") },
};

const STAGE_DIR: Record<string, string> = {
  "0": "etapa-0", "1": "etapa-1", "2": "etapa-2", "3": "etapa-3", "4": "etapa-4", "5": "etapa-5", "6": "soporte", "9": "cierre",
};

export function countPendingMarkers(md: string): number {
  const sinCodigo = md.replace(/```[\s\S]*?```/g, "");
  return (sinCodigo.match(/«[^»]*»/g) || []).length;
}

/** Rellena SOLO los datos derivables en la tabla de control; el resto queda «pendiente». */
export function fillControlTable(md: string, facts: ProjectFacts): string {
  return md
    .replace(/«nombre del proyecto»/g, facts.project_name)
    .replace(/«AAAA-MM-DD»/g, facts.date);
}

function factsBlock(facts: ProjectFacts): string {
  const lines = [
    "",
    "## Evidencia detectada del repositorio",
    "> Llena: derivado del repositorio (verificable; no inventado)",
    "",
    `- **Proyecto:** ${facts.project_name}`,
    `- **Stack detectado:** ${facts.stacks.join(", ") || "sin definición documentada"}`,
    ...facts.evidence.map((e) => `- ${e}`),
  ];
  if (facts.readme_summary) lines.push(`- **Descripción (README):** ${facts.readme_summary}`);
  return lines.join("\n") + "\n";
}

/** CRC32 + ZIP mínimo (deflate) sin dependencias externas. */
export function buildZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf-8");
    const comp = zlib.deflateRawSync(e.data);
    const crc = zlib.crc32(e.data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0x21, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(e.data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}

interface JsonSchemaNode {
  type?: string;
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  items?: JsonSchemaNode;
  $ref?: string;
}

function skeletonFor(node: JsonSchemaNode | undefined, projectName: string, key: string): unknown {
  if (!node) return "";
  if (node.const !== undefined) return node.const;
  if (node.$ref) return /proyecto|prospecto/i.test(key) ? projectName : "";
  if (node.enum) return "";
  if (node.type === "array") return [];
  if (node.type === "object" || node.properties) {
    const out: Record<string, unknown> = {};
    for (const k of node.required || []) out[k] = skeletonFor(node.properties?.[k], projectName, k);
    return out;
  }
  if (node.type === "number" || node.type === "integer") return 0;
  if (node.type === "boolean") return false;
  return "";
}

function listMissing(node: JsonSchemaNode, skeleton: unknown, prefix = ""): string[] {
  const out: string[] = [];
  if (!node.properties || typeof skeleton !== "object" || skeleton === null || Array.isArray(skeleton)) return out;
  const sk = skeleton as Record<string, unknown>;
  for (const k of node.required || []) {
    const v = sk[k];
    const sub = node.properties[k];
    if (v === "" || (Array.isArray(v) && v.length === 0)) out.push(prefix + k);
    else if (sub && typeof v === "object" && v !== null && !Array.isArray(v)) out.push(...listMissing(sub, v, `${prefix}${k}.`));
  }
  return out;
}

export interface BatchParams {
  skill?: string;
  project_name?: string;
  organizacion?: string;
}

export async function runProjectDeliverablesPackage(
  workspaceRoot: string,
  agentDir: string,
  dataDir: string,
  params: BatchParams
): Promise<SkillRunRecord> {
  const started = Date.now();
  const skillName = String(params.skill || "").trim();
  const runId = makeRunId(`paquete-${skillName || "metodologia"}`);
  const runDir = path.join(dataDir, "generated", runId);
  const skillDir = /^[a-z0-9-]+$/i.test(skillName) ? resolveSkillDir(workspaceRoot, skillName) : null;
  if (!skillDir) {
    return buildErrorRecord(runId, "skill", skillName, "generate_project_package", "Paquete completo", `Skill ${skillName || "(vacía)"} no disponible.`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(skillDir, "ui-action.json"), "utf-8")) as UiActionManifest;
  if (manifest.kind !== "methodology_markdown" && manifest.kind !== "methodology_json") {
    return buildErrorRecord(runId, "skill", skillName, "generate_project_package", "Paquete completo", "La skill no es de metodología.");
  }

  const facts = detectProjectFacts(workspaceRoot, params.project_name);
  fs.mkdirSync(runDir, { recursive: true });
  const reports: BatchItemReport[] = [];
  const zipEntries: Array<{ name: string; data: Buffer }> = [];
  const stderrParts: string[] = [];

  if (manifest.kind === "methodology_markdown") {
    const tplDir = path.join(skillDir, manifest.templates_dir || "plantillas");
    const renderScript = path.join(skillDir, "scripts", "render_docx.mjs");
    const marcaSrc = path.join(skillDir, manifest.brand_file || "references/marca.json");
    const marca = fs.existsSync(marcaSrc) ? (readJsonSafe(marcaSrc) || {}) : {};
    if (params.organizacion && params.organizacion.trim()) marca.organizacion = params.organizacion.trim();
    const marcaPath = path.join(runDir, "_input_marca.json");
    fs.writeFileSync(marcaPath, JSON.stringify(marca, null, 2), "utf-8");

    const templates = fs.readdirSync(tplDir).filter((f) => /^\d{2}-.*\.md$/.test(f)).sort();
    for (const file of templates) {
      const prefix = file.slice(0, 2);
      const rule = TEMPLATE_RULES[prefix];
      const title = file.replace(/^\d{2}-/, "").replace(/\.md$/, "").replace(/-/g, " ");
      if (!rule) {
        reports.push({ id: file, title, applies: false, reason: "Plantilla sin regla de aplicabilidad conocida: no se genera automáticamente.", status: "NO_APLICA", pending_markers: 0, files: [] });
        continue;
      }
      const verdict = rule.applies(facts);
      if (!verdict.ok) {
        reports.push({ id: file, title, applies: false, reason: verdict.reason, status: "NO_APLICA", pending_markers: 0, files: [] });
        continue;
      }
      let md = fillControlTable(fs.readFileSync(path.join(tplDir, file), "utf-8").replace(/\r\n/g, "\n"), facts);
      if (rule.facts_block) md = md.trimEnd() + "\n" + factsBlock(facts);
      const stageDir = STAGE_DIR[prefix[0]] || "otros";
      const relDir = path.join("docs", "entregables", stageDir);
      const absDir = path.join(runDir, relDir);
      fs.mkdirSync(absDir, { recursive: true });
      const mdAbs = path.join(absDir, file);
      const docxAbs = mdAbs.replace(/\.md$/, ".docx");
      fs.writeFileSync(mdAbs, md, "utf-8");
      const res = await spawnScriptAsync("node_esm", renderScript, ["--doc", mdAbs, "--out", docxAbs, "--marca", marcaPath, "--borrador"], {
        cwd: skillDir,
        skillDir,
        workspaceRoot,
        dataDir,
        timeoutMs: 60_000,
      });
      const pending = countPendingMarkers(md);
      const relMd = path.join(relDir, file).split(path.sep).join("/");
      const relDocx = relMd.replace(/\.md$/, ".docx");
      if (res.status !== 0 || !fs.existsSync(docxAbs)) {
        stderrParts.push(`${file}: ${res.stderr.trim() || res.error?.message || "fallo al generar .docx"}`);
        reports.push({ id: file, title, applies: true, reason: verdict.reason, status: "ERROR", pending_markers: pending, files: [relMd], detail: res.stderr.trim().slice(0, 400) });
        continue;
      }
      zipEntries.push({ name: relMd, data: fs.readFileSync(mdAbs) }, { name: relDocx, data: fs.readFileSync(docxAbs) });
      reports.push({ id: file, title, applies: true, reason: verdict.reason, status: "GENERADO_BORRADOR", pending_markers: pending, files: [relMd, relDocx] });
    }
  } else {
    const schemasDir = path.join(skillDir, manifest.schemas_dir || "schemas");
    const outDir = path.join(runDir, "payloads_pendientes");
    fs.mkdirSync(outDir, { recursive: true });
    const schemas = fs.readdirSync(schemasDir).filter((f) => f.endsWith(".schema.json")).sort();
    for (const f of schemas) {
      const code = f.replace(/\.schema\.json$/, "");
      const schema = readJsonSafe(path.join(schemasDir, f)) as JsonSchemaNode | null;
      if (!schema) {
        reports.push({ id: code, title: code, applies: false, reason: "Esquema ilegible.", status: "ERROR", pending_markers: 0, files: [] });
        continue;
      }
      const skeleton = skeletonFor(schema, facts.project_name, "root");
      const missing = listMissing(schema, skeleton);
      const rel = `payloads_pendientes/${code}.payload.json`;
      const buf = Buffer.from(JSON.stringify(skeleton, null, 2) + "\n", "utf-8");
      fs.writeFileSync(path.join(runDir, rel), buf);
      zipEntries.push({ name: rel, data: buf });
      reports.push({
        id: code,
        title: String((schema as { title?: string }).title || code),
        applies: true,
        reason: "Contrato OpenSpec con campos humano-declarados: se entrega esqueleto; el .docx se genera tras capturar datos reales.",
        status: "ESQUELETO_PENDIENTE",
        pending_markers: missing.length,
        files: [rel],
        detail: missing.length ? `Faltan: ${missing.join(", ")}` : undefined,
      });
    }
  }

  const generated = reports.filter((r) => r.status === "GENERADO_BORRADOR").length;
  const skeletons = reports.filter((r) => r.status === "ESQUELETO_PENDIENTE").length;
  const skipped = reports.filter((r) => r.status === "NO_APLICA").length;
  const errors = reports.filter((r) => r.status === "ERROR").length;
  const totalPending = reports.reduce((n, r) => n + r.pending_markers, 0);

  const index = [
    `# Paquete de metodología — ${facts.project_name}`,
    "",
    `Generado: ${new Date().toISOString()} · Skill: \`${skillName}\``,
    "",
    `- Borradores .docx generados: **${generated}**`,
    `- Esqueletos de payload pendientes de captura: **${skeletons}**`,
    `- No aplican / bajo demanda: **${skipped}**`,
    `- Con error: **${errors}**`,
    `- Marcadores pendientes totales: **${totalPending}** (todo «…» o campo vacío requiere captura humana; nada se inventó)`,
    "",
    "| Documento | Estado | Pendientes | Motivo |",
    "|---|---|---|---|",
    ...reports.map((r) => `| ${r.id} | ${r.status} | ${r.pending_markers} | ${r.reason.replace(/\|/g, "/")}${r.detail ? ` — ${r.detail.replace(/\|/g, "/")}` : ""} |`),
    "",
  ].join("\n");
  fs.writeFileSync(path.join(runDir, "INDICE_PAQUETE.md"), index, "utf-8");
  fs.writeFileSync(path.join(runDir, "paquete.json"), JSON.stringify({ facts, reports }, null, 2), "utf-8");
  zipEntries.unshift({ name: "INDICE_PAQUETE.md", data: Buffer.from(index, "utf-8") });
  const zipName = `paquete-${safeFile(facts.project_name)}-${facts.date}.zip`;
  fs.writeFileSync(path.join(runDir, zipName), buildZip(zipEntries));

  const ok = errors === 0 && (generated > 0 || skeletons > 0);
  const record: SkillRunRecord = {
    run_id: runId,
    created_at: new Date().toISOString(),
    kind: "skill",
    skill: skillName,
    action_id: "generate_project_package",
    label: "Generar paquete completo del proyecto",
    ok,
    exit_code: ok ? 0 : 1,
    duration_ms: Date.now() - started,
    command_preview: `generate_project_package(skill=${skillName}, project=${facts.project_name})`,
    stdout: index,
    stderr: stderrParts.join("\n"),
    error: ok ? null : stderrParts.join("\n") || "No se generó ningún documento del paquete.",
    files: collectGeneratedFiles(runDir, runId),
    parsed_json: { facts, reports },
  };
  persistRunRecord(runDir, record);
  recordSkillTelemetry(agentDir, record);
  return record;
}

function safeFile(s: string): string {
  return s.replace(/[^a-zA-Z0-9_.-]+/g, "_").slice(0, 60) || "proyecto";
}
