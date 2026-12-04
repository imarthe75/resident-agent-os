import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { resolveRuntimeEnv } from "./runtimeConfig.ts";
import { appendChainedTelemetryEvent } from "./telemetryChain.ts";

export interface BrowserSidecarStatus {
  configured: boolean;
  endpoint: string;
  connected: boolean;
  latency_ms: number | null;
  error: string | null;
  start_command: string;
}

export async function probeBrowserSidecar(overrideEndpoint?: string, dataDir?: string): Promise<BrowserSidecarStatus> {
  const runtimeEnv = dataDir ? resolveRuntimeEnv(dataDir) : process.env;
  const endpoint = (overrideEndpoint ?? runtimeEnv.PLAYWRIGHT_WS_ENDPOINT ?? "").trim();
  const startCommand = "docker compose --profile screenshots up -d --build agent-browser";
  if (!endpoint) {
    return {
      configured: false,
      endpoint: "",
      connected: false,
      latency_ms: null,
      error: "PLAYWRIGHT_WS_ENDPOINT no está configurado.",
      start_command: startCommand,
    };
  }
  let host: string;
  let port: number;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
      return {
        configured: true,
        endpoint,
        connected: false,
        latency_ms: null,
        error: `Protocolo no soportado en PLAYWRIGHT_WS_ENDPOINT: ${parsed.protocol}`,
        start_command: startCommand,
      };
    }
    host = parsed.hostname;
    port = Number(parsed.port || (parsed.protocol === "wss:" ? 443 : 80));
  } catch (err) {
    console.error("[skillActions] Invalid PLAYWRIGHT_WS_ENDPOINT:", err);
    return {
      configured: true,
      endpoint,
      connected: false,
      latency_ms: null,
      error: "PLAYWRIGHT_WS_ENDPOINT no es una URL ws:// válida.",
      start_command: startCommand,
    };
  }

  const t0 = Date.now();
  return await new Promise<BrowserSidecarStatus>((resolve) => {
    const sock = net.createConnection({ host, port });
    let settled = false;
    const finish = (connected: boolean, error: string | null) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve({
        configured: true,
        endpoint,
        connected,
        latency_ms: connected ? Date.now() - t0 : null,
        error,
        start_command: startCommand,
      });
    };
    sock.setTimeout(900);
    sock.once("connect", () => finish(true, null));
    sock.once("timeout", () => finish(false, "Sidecar agent-browser apagado o sin respuesta (timeout)"));
    sock.once("error", (err) => finish(false, err.message));
  });
}

export type SkillActionCategory = "methodology" | "manuals" | "theming" | "security" | "operations";
export type SkillActionKind =
  | "methodology_markdown"
  | "methodology_json"
  | "user_manual"
  | "theme_tokens"
  | "code_audit"
  | "security_consolidation";

export interface ManifestActionSpec {
  id: string;
  label: string;
  description: string;
  runtime: "node_esm" | "node_cjs" | "python";
  script: string;
  requires: string[];
  outputs: string[];
}

export interface UiActionManifest {
  schema_version: string;
  skill: string;
  title: string;
  category: SkillActionCategory;
  kind: SkillActionKind;
  description: string;
  templates_dir?: string;
  schemas_dir?: string;
  manifests_dir?: string;
  examples_dir?: string;
  assets_dir?: string;
  brand_file?: string;
  builders_map?: string;
  actions: ManifestActionSpec[];
  ai_draft?: {
    supported: boolean;
    output_format: "markdown" | "json";
    default_code?: string;
    human_only_note?: string;
  };
}

export interface ActionDependencyState {
  ready: boolean;
  missing: string[];
  install_hint: string | null;
}

export interface CatalogTemplateItem {
  id: string;
  label: string;
  path: string;
  has_schema?: boolean;
  has_manifest?: boolean;
  has_example?: boolean;
  builder?: string;
  status?: "vigente" | "alias" | "retirado";
  redirect_to?: string;
}

export interface DiscoveredSkillAction {
  skill: string;
  title: string;
  category: SkillActionCategory;
  kind: SkillActionKind;
  description: string;
  skill_dir: string;
  manifest_path: string;
  actions: Array<ManifestActionSpec & { availability: ActionDependencyState }>;
  items: CatalogTemplateItem[];
  examples: Array<{ id: string; label: string; path: string }>;
  ai_draft: {
    supported: boolean;
    output_format: "markdown" | "json";
    default_code?: string;
    human_only_note?: string;
  };
}

export interface OperationalActionItem {
  id: string;
  title: string;
  description: string;
  help: string;
  category: "operations";
  script_rel: string;
  available: boolean;
  missing_reason: string | null;
  writes_workspace: boolean;
  inputs: Array<{
    name: string;
    label: string;
    help: string;
    type: "text" | "textarea" | "boolean" | "number";
    placeholder?: string;
    default?: string | boolean | number;
  }>;
}

export interface GeneratedFileMeta {
  name: string;
  rel_path: string;
  size_bytes: number;
  mime: string;
  download_url: string;
  preview_text?: string;
}

export interface ContrastRow {
  pair: string;
  fg: string;
  bg: string;
  ratio: string;
  status: "CUMPLE" | "NO_CUMPLE" | "INFO";
}

export interface SkillRunRecord {
  run_id: string;
  created_at: string;
  kind: "skill" | "operation";
  skill: string;
  action_id: string;
  label: string;
  ok: boolean;
  exit_code: number;
  duration_ms: number;
  command_preview: string;
  stdout: string;
  stderr: string;
  error: string | null;
  files: GeneratedFileMeta[];
  validation_sheet?: string | null;
  contrast_rows?: ContrastRow[];
  parsed_json?: unknown;
}

export interface RunSkillActionRequest {
  kind: "skill" | "operation";
  skill?: string;
  action_id: string;
  params?: Record<string, unknown>;
}

const SENSITIVE_BASENAMES = new Set([".env", "id_rsa", "id_ed25519", "secrets.json"]);
const SENSITIVE_PATTERNS = [/^\.env\./i, /\.(pem|key|p12|pfx|jks)$/i];

function isSensitivePath(targetPath: string): boolean {
  const base = path.basename(targetPath);
  if (SENSITIVE_BASENAMES.has(base.toLowerCase())) return true;
  if (SENSITIVE_PATTERNS.some((rx) => rx.test(base))) return true;
  const parts = targetPath.split(path.sep).map((p) => p.toLowerCase());
  if (parts.includes("keys") && /\.(key|pem|crt|p12)$/i.test(base)) return true;
  return false;
}

export function resolveSafeInputPath(
  roots: string[],
  rawRelOrAbs: string
): { ok: true; absPath: string } | { ok: false; error: string } {
  const cleaned = String(rawRelOrAbs || "").trim();
  if (!cleaned) return { ok: false, error: "Ruta vacía" };
  if (cleaned.includes("\0")) return { ok: false, error: "Ruta inválida (byte nulo)" };

  for (const root of roots) {
    const absRoot = path.resolve(root);
    const candidate = path.isAbsolute(cleaned) ? path.resolve(cleaned) : path.resolve(absRoot, cleaned);
    const rel = path.relative(absRoot, candidate);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      if (isSensitivePath(candidate)) {
        return { ok: false, error: `Acceso denegado a archivo sensible: ${cleaned}` };
      }
      if (fs.existsSync(candidate)) {
        return { ok: true, absPath: candidate };
      }
    }
  }
  return { ok: false, error: `Ruta no encontrada o fuera del espacio autorizado: ${cleaned}` };
}

function resolveSkillsBaseDirs(workspaceRoot: string): string[] {
  const candidates = [
    path.join(workspaceRoot, ".agents", "skills"),
    path.join(workspaceRoot, "skills"),
  ];
  const found: string[] = [];
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      found.push(dir);
    }
  }
  return found;
}

export function resolveSkillDir(workspaceRoot: string, skillName: string): string | null {
  for (const base of resolveSkillsBaseDirs(workspaceRoot)) {
    const candidate = path.join(base, skillName);
    if (fs.existsSync(path.join(candidate, "ui-action.json"))) {
      return candidate;
    }
  }
  return null;
}

function getAppNodeModulesDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "node_modules"),
    path.resolve(process.cwd(), "resident-ui", "node_modules"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir;
  }
  return null;
}

function getEsmLoaderPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "scripts", "esm-node-path.mjs"),
    path.resolve(process.cwd(), "resident-ui", "scripts", "esm-node-path.mjs"),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

function buildNodePath(skillDir?: string): string {
  const dirs: string[] = [];
  if (skillDir) {
    const skillNm = path.join(skillDir, "node_modules");
    if (fs.existsSync(skillNm)) dirs.push(skillNm);
  }
  const appNm = getAppNodeModulesDir();
  if (appNm) dirs.push(appNm);
  if (process.env.NODE_PATH) dirs.push(process.env.NODE_PATH);
  return [...new Set(dirs)].join(path.delimiter);
}

const pythonModuleCache = new Map<string, boolean>();
let cachedPythonAvailable: boolean | null = null;

function isPythonAvailable(): boolean {
  if (cachedPythonAvailable !== null) return cachedPythonAvailable;
  const r = spawnSync("python3", ["--version"], { encoding: "utf-8", timeout: 4000 });
  cachedPythonAvailable = !r.error && r.status === 0;
  return cachedPythonAvailable;
}

function isPythonPackageAvailable(pkg: string): boolean {
  if (pythonModuleCache.has(pkg)) return pythonModuleCache.get(pkg)!;
  if (!isPythonAvailable()) {
    pythonModuleCache.set(pkg, false);
    return false;
  }
  if (!/^[a-zA-Z0-9_]+$/.test(pkg)) return false;
  const r = spawnSync("python3", ["-c", `import ${pkg}`], { encoding: "utf-8", timeout: 5000 });
  const ok = !r.error && r.status === 0;
  pythonModuleCache.set(pkg, ok);
  return ok;
}

function isNpmPackageAvailable(pkg: string, skillDir?: string): boolean {
  const searchDirs: string[] = [];
  if (skillDir) {
    const sNm = path.join(skillDir, "node_modules");
    if (fs.existsSync(sNm)) searchDirs.push(sNm);
  }
  const appNm = getAppNodeModulesDir();
  if (appNm) searchDirs.push(appNm);

  for (const dir of searchDirs) {
    try {
      const req = createRequire(path.join(dir, "_dep_check.cjs"));
      req.resolve(pkg);
      return true;
    } catch {
      // try next node_modules directory
    }
  }
  return false;
}

export function checkPrerequisites(requires: string[], skillDir?: string): ActionDependencyState {
  const missing: string[] = [];
  const npmMissing: string[] = [];
  const pyMissing: string[] = [];

  for (const dep of requires) {
    if (dep === "node") {
      // Running inside Node.js process already guarantees node runtime
      continue;
    }
    if (dep === "python3") {
      if (!isPythonAvailable()) missing.push("python3");
      continue;
    }
    if (dep.startsWith("npm:")) {
      const pkg = dep.slice(4);
      if (!isNpmPackageAvailable(pkg, skillDir)) {
        missing.push(dep);
        npmMissing.push(pkg);
      }
      continue;
    }
    if (dep.startsWith("py:")) {
      const pkg = dep.slice(3);
      if (!isPythonPackageAvailable(pkg)) {
        missing.push(dep);
        pyMissing.push(pkg);
      }
      continue;
    }
  }

  if (missing.length === 0) {
    return { ready: true, missing: [], install_hint: null };
  }

  const hints: string[] = [];
  if (npmMissing.length > 0) {
    hints.push(`npm install ${npmMissing.join(" ")}`);
  }
  if (pyMissing.length > 0) {
    hints.push(`pip install ${pyMissing.join(" ")}`);
  }
  if (missing.includes("python3")) {
    hints.push("Instala Python 3 en el entorno o contenedor");
  }

  return {
    ready: false,
    missing,
    install_hint: hints.join(" · "),
  };
}

function readTitleFromMarkdown(filePath: string, fallback: string): string {
  try {
    const content = fs.readFileSync(filePath, "utf-8");
    const h1 = content.match(/^#\s+(.+)$/m);
    if (h1 && h1[1].trim()) return h1[1].trim();
  } catch (err) {
    console.error(`[skillActions] Failed reading title from ${filePath}:`, err);
  }
  return fallback;
}

function discoverCatalogItems(manifest: UiActionManifest, skillDir: string): CatalogTemplateItem[] {
  const items: CatalogTemplateItem[] = [];

  if (manifest.kind === "methodology_markdown" && manifest.templates_dir) {
    const tplDir = path.join(skillDir, manifest.templates_dir);
    if (fs.existsSync(tplDir)) {
      for (const entry of fs.readdirSync(tplDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.isFile() || !entry.name.endsWith(".md") || entry.name.toLowerCase() === "readme.md") continue;
        const abs = path.join(tplDir, entry.name);
        const id = entry.name.replace(/\.md$/i, "");
        items.push({
          id,
          label: readTitleFromMarkdown(abs, id),
          path: path.join(manifest.templates_dir, entry.name),
          status: "vigente",
        });
      }
    }
    return items;
  }

  if (manifest.kind === "methodology_json" && manifest.builders_map) {
    const mapPath = path.join(skillDir, manifest.builders_map);
    if (fs.existsSync(mapPath)) {
      try {
        const buildersMap = JSON.parse(fs.readFileSync(mapPath, "utf-8")) as Record<string, string>;
        const schemaDir = manifest.schemas_dir ? path.join(skillDir, manifest.schemas_dir) : null;
        const manDir = manifest.manifests_dir ? path.join(skillDir, manifest.manifests_dir) : null;
        const exDir = manifest.examples_dir ? path.join(skillDir, manifest.examples_dir) : null;
        const exampleFiles = exDir && fs.existsSync(exDir) ? fs.readdirSync(exDir) : [];

        for (const [code, builder] of Object.entries(buildersMap).sort(([a], [b]) => a.localeCompare(b))) {
          if (code.startsWith("_")) continue;
          const hasSchema = Boolean(schemaDir && fs.existsSync(path.join(schemaDir, `${code}.schema.json`)));
          const hasManifest = Boolean(manDir && fs.existsSync(path.join(manDir, `${code}.manifest.yaml`)));
          const hasExample = exampleFiles.some(
            (f) => f.endsWith(".json") && f.toUpperCase().includes(code.toUpperCase())
          );
          items.push({
            id: code,
            label: `${code} (${builder})`,
            path: hasManifest ? path.join(manifest.manifests_dir || "", `${code}.manifest.yaml`) : "",
            has_schema: hasSchema,
            has_manifest: hasManifest,
            has_example: hasExample,
            builder,
            status: "vigente",
          });
        }
      } catch (err) {
        console.error(`[skillActions] Failed reading builders_map ${mapPath}:`, err);
      }
    }
    return items;
  }

  if (manifest.kind === "user_manual" && manifest.schemas_dir) {
    const schemaDir = path.join(skillDir, manifest.schemas_dir);
    if (fs.existsSync(schemaDir)) {
      for (const entry of fs.readdirSync(schemaDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.isFile() || !entry.name.endsWith(".schema.json")) continue;
        const code = entry.name.replace(/\.schema\.json$/i, "");
        items.push({
          id: code,
          label: code,
          path: path.join(manifest.schemas_dir, entry.name),
          has_schema: true,
          status: "vigente",
        });
      }
    }
    return items;
  }

  return items;
}

function discoverExamples(manifest: UiActionManifest, skillDir: string): Array<{ id: string; label: string; path: string }> {
  const examples: Array<{ id: string; label: string; path: string }> = [];
  const dirs = [manifest.examples_dir, manifest.assets_dir].filter(Boolean) as string[];
  for (const relDir of dirs) {
    const absDir = path.join(skillDir, relDir);
    if (!fs.existsSync(absDir)) continue;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isFile() && /\.(json|md)$/i.test(entry.name)) {
        examples.push({
          id: entry.name.replace(/\.(json|md)$/i, ""),
          label: entry.name,
          path: path.join(relDir, entry.name),
        });
      } else if (entry.isDirectory()) {
        const subPayload = path.join(absDir, entry.name, "payload.json");
        if (fs.existsSync(subPayload)) {
          examples.push({
            id: entry.name,
            label: `${entry.name} (ejemplo completo)`,
            path: path.join(relDir, entry.name),
          });
        }
      }
    }
  }
  return examples;
}

export function discoverSkillActions(workspaceRoot: string, _agentDir: string, dataDir: string): {
  skills_source: string | null;
  skills: DiscoveredSkillAction[];
  operations: OperationalActionItem[];
  workspace_data_files: Array<{ name: string; rel_path: string; ext: string; size_bytes: number }>;
  recent_runs: SkillRunRecord[];
} {
  const skillsDirs = resolveSkillsBaseDirs(workspaceRoot);
  const discovered: DiscoveredSkillAction[] = [];
  const seenSkills = new Set<string>();

  for (const skillsDir of skillsDirs) {
    for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      if (seenSkills.has(entry.name)) continue;
      const skillDir = path.join(skillsDir, entry.name);
      const manifestPath = path.join(skillDir, "ui-action.json");
      if (!fs.existsSync(manifestPath)) continue;
      seenSkills.add(entry.name);
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as UiActionManifest;
        const actionsWithAvail = (manifest.actions || []).map((act) => {
          const scriptAbs = path.join(skillDir, act.script);
          const depState = checkPrerequisites(act.requires || [], skillDir);
          if (!fs.existsSync(scriptAbs)) {
            return {
              ...act,
              availability: {
                ready: false,
                missing: [...depState.missing, `script:${act.script}`],
                install_hint: `No se encontró el script ${act.script} en la skill ${manifest.skill}`,
              },
            };
          }
          return { ...act, availability: depState };
        });

        discovered.push({
          skill: manifest.skill || entry.name,
          title: manifest.title || entry.name,
          category: manifest.category || "operations",
          kind: manifest.kind,
          description: manifest.description || "",
          skill_dir: path.relative(workspaceRoot, skillDir).split(path.sep).join("/"),
          manifest_path: path.relative(workspaceRoot, manifestPath).split(path.sep).join("/"),
          actions: actionsWithAvail,
          items: discoverCatalogItems(manifest, skillDir),
          examples: discoverExamples(manifest, skillDir),
          ai_draft: manifest.ai_draft || { supported: false, output_format: "json" },
        });
      } catch (err) {
        console.error(`[skillActions] Failed loading manifest ${manifestPath}:`, err);
      }
    }
  }

  return {
    skills_source:
      skillsDirs.length > 0
        ? skillsDirs.map((d) => path.relative(workspaceRoot, d).split(path.sep).join("/")).join(", ")
        : null,
    skills: discovered,
    operations: listOperationalActions(workspaceRoot),
    workspace_data_files: listWorkspaceDataInputs(dataDir),
    recent_runs: listGeneratedRuns(dataDir),
  };
}

export function listOperationalActions(workspaceRoot: string): OperationalActionItem[] {
  const pyOk = isPythonAvailable();
  const check = (rel: string, needsPy: boolean): { available: boolean; reason: string | null } => {
    const abs = path.join(workspaceRoot, rel);
    if (!fs.existsSync(abs)) return { available: false, reason: `No existe ${rel} en el workspace` };
    if (needsPy && !pyOk) return { available: false, reason: "python3 no está disponible en el entorno" };
    return { available: true, reason: null };
  };

  const cMap = check("scripts/codebase-map.js", false);
  const cPony = check("scripts/ponytail_audit.py", true);
  const cRev = check("agent/cli.py", true);
  const cSync = check("scripts/sync_agent_dirs.py", true);
  const cPatch = check("scripts/patch_validator.py", true);
  const cThresh = check("scripts/check_thresholds.py", true);
  const cPrompts = check("scripts/check_prompts.py", true);

  return [
    {
      id: "codebase_map",
      title: "Mapa del Codebase",
      description: "Genera el inventario de módulos, clases y funciones exportadas del proyecto para reutilizar código antes de escribir nuevo.",
      help: "Úsalo para localizar código existente. El resultado es un resumen limitado por caracteres, no una revisión completa ni una garantía de cobertura.",
      category: "operations",
      script_rel: "scripts/codebase-map.js",
      available: cMap.available,
      missing_reason: cMap.reason,
      writes_workspace: false,
      inputs: [
        { name: "budget", label: "Presupuesto de caracteres", help: "Máximo aproximado de caracteres del resumen. Se ajusta entre 500 y 20 000; el valor predeterminado es 4000.", type: "number", default: 4000, placeholder: "4000" },
      ],
    },
    {
      id: "ponytail_audit",
      title: "Auditoría de Deuda Ponytail",
      description: "Ejecuta herramientas locales instaladas (vulture, deptry, knip, jscpd, scc) para detectar código muerto, duplicación y dependencias sin uso.",
      help: "Ejecuta las herramientas disponibles y guarda un reporte. Revisa cuáles se ejecutaron: la ausencia de una herramienta no demuestra ausencia de deuda.",
      category: "operations",
      script_rel: "scripts/ponytail_audit.py",
      available: cPony.available,
      missing_reason: cPony.reason,
      writes_workspace: false,
      inputs: [],
    },
    {
      id: "review_prepare",
      title: "Preparar Paquete de Code Review",
      description: "Selecciona archivos revisables (diff o escaneo completo sin secretos ni binarios), agrupa en lotes y aplica reglas por ruta.",
      help: "Prepara los archivos y reglas para una revisión; no sustituye la revisión humana ni modifica el código.",
      category: "operations",
      script_rel: "agent/cli.py",
      available: cRev.available,
      missing_reason: cRev.reason,
      writes_workspace: false,
      inputs: [
        { name: "scan", label: "Modo escaneo completo (--scan, sin historial git)", help: "Marcado: prepara archivos completos. Desmarcado: prepara los cambios detectados por Git.", type: "boolean", default: true },
        { name: "scan_path", label: "Subcarpeta opcional (ej. src/ o agent/)", help: "Limita la selección a una ruta dentro del proyecto; vacío no limita por subcarpeta.", type: "text", default: "", placeholder: "agent" },
      ],
    },
    {
      id: "review_session_list",
      title: "Sesiones de Code Review Reanudables",
      description: "Lista las sesiones de revisión abiertas en .agent/reviews/ con su avance de lotes pendientes y completados.",
      help: "Consulta las sesiones guardadas y sus lotes; no inicia una revisión ni marca lotes como terminados.",
      category: "operations",
      script_rel: "agent/cli.py",
      available: cRev.available,
      missing_reason: cRev.reason,
      writes_workspace: false,
      inputs: [],
    },
    {
      id: "sync_hosts",
      title: "Sincronizar Hosts SSOT (.agents → .claude)",
      description: "Comprueba deriva entre .agents/skills, agents/, commands/ y .claude/ (o aplica la sincronización si el workspace permite escritura).",
      help: "Compara las fuentes canónicas con la proyección para Claude y enumera archivos distintos, sin mostrar un diff. Aplicar puede sobrescribir archivos existentes: compara su contenido y aprueba la sincronización antes de hacerlo.",
      category: "operations",
      script_rel: "scripts/sync_agent_dirs.py",
      available: cSync.available,
      missing_reason: cSync.reason,
      writes_workspace: true,
      inputs: [
        { name: "apply", label: "Aplicar cambios (desmarcado = solo comprobar --check)", help: "Desmarcado enumera archivos distintos, sin mostrar su diff. Marcado actualiza .claude/ y puede sobrescribir archivos con el mismo nombre; compara primero su contenido.", type: "boolean", default: false },
      ],
    },
    {
      id: "patch_validator",
      title: "Validador de Parches (git apply --check)",
      description: "Comprueba si un diff unificado aplica limpiamente contra el código real del repositorio (regla anti-parches fabricados).",
      help: "Comprueba el parche contra el repositorio sin aplicarlo. Que aplique no garantiza que corrija el problema ni sustituye las pruebas.",
      category: "operations",
      script_rel: "scripts/patch_validator.py",
      available: cPatch.available,
      missing_reason: cPatch.reason,
      writes_workspace: false,
      inputs: [
        {
          name: "patch_text",
          label: "Diff unificado (--- a/... +++ b/... @@ ... @@)",
          help: "Pega el diff completo con rutas y hunks reales. El validador solo comprueba si Git puede aplicarlo; no edita archivos.",
          type: "textarea",
          default: "",
          placeholder: "--- a/README.md\n+++ b/README.md\n@@ -1,1 +1,1 @@\n...",
        },
      ],
    },
    {
      id: "check_thresholds",
      title: "Evaluar Umbrales de Telemetría",
      description: "Evalúa latencia p95, tasa de error, costo por corrida y abstención contra .agent/thresholds.json.",
      help: "Compara las métricas disponibles con los límites configurados. Una métrica sin datos no demuestra que el objetivo se cumpla.",
      category: "operations",
      script_rel: "scripts/check_thresholds.py",
      available: cThresh.available,
      missing_reason: cThresh.reason,
      writes_workspace: false,
      inputs: [],
    },
    {
      id: "check_prompts",
      title: "Validar Cabeceras de Prompts",
      description: "Verifica que todos los archivos de prompts/*.md tengan metadatos semver, owner, derived_from y last_reviewed válidos.",
      help: "Comprueba las cabeceras y las rutas declaradas en los prompts del proyecto. Sin archivos de prompt informa NO EVALUADO; no evalúa la calidad ni la seguridad de sus instrucciones.",
      category: "operations",
      script_rel: "scripts/check_prompts.py",
      available: cPrompts.available,
      missing_reason: cPrompts.reason,
      writes_workspace: false,
      inputs: [],
    },
  ];
}

function listWorkspaceDataInputs(dataDir: string): Array<{ name: string; rel_path: string; ext: string; size_bytes: number }> {
  if (!fs.existsSync(dataDir)) return [];
  const out: Array<{ name: string; rel_path: string; ext: string; size_bytes: number }> = [];
  for (const entry of fs.readdirSync(dataDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile()) continue;
    if (!/\.(json|sarif|md|csv)$/i.test(entry.name)) continue;
    const abs = path.join(dataDir, entry.name);
    const stat = fs.statSync(abs);
    out.push({
      name: entry.name,
      rel_path: entry.name,
      ext: path.extname(entry.name).toLowerCase(),
      size_bytes: stat.size,
    });
  }
  return out;
}

export function getSkillArtifactContract(
  workspaceRoot: string,
  skillName: string,
  itemId?: string | null
): {
  ok: boolean;
  error?: string;
  skill?: string;
  kind?: SkillActionKind;
  item_id?: string | null;
  template_markdown?: string | null;
  schema?: Record<string, unknown> | null;
  manifest_yaml?: string | null;
  example_json?: unknown;
  example_rules_md?: string | null;
  example_guion_json?: unknown;
  brand_json?: unknown;
} {
  if (!/^[a-z0-9-]+$/i.test(skillName)) return { ok: false, error: "Nombre de skill inválido" };

  const skillDir = resolveSkillDir(workspaceRoot, skillName);
  if (!skillDir) {
    return { ok: false, error: `La skill ${skillName} no declara ui-action.json` };
  }
  const manifestPath = path.join(skillDir, "ui-action.json");

  let manifest: UiActionManifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as UiActionManifest;
  } catch (err) {
    console.error(`[skillActions] Invalid ui-action.json in ${skillName}:`, err);
    return { ok: false, error: "Manifiesto ui-action.json inválido" };
  }

  const safeItem = itemId ? path.basename(itemId) : null;

  if (manifest.kind === "methodology_markdown") {
    let templateMarkdown: string | null = null;
    if (safeItem && manifest.templates_dir) {
      const candidate = path.join(skillDir, manifest.templates_dir, safeItem.endsWith(".md") ? safeItem : `${safeItem}.md`);
      if (fs.existsSync(candidate)) {
        templateMarkdown = fs.readFileSync(candidate, "utf-8");
      }
    }
    let brandJson: unknown = null;
    if (manifest.brand_file) {
      const brandPath = path.join(skillDir, manifest.brand_file);
      if (fs.existsSync(brandPath)) {
        try {
          brandJson = JSON.parse(fs.readFileSync(brandPath, "utf-8"));
        } catch (err) {
          console.error(`[skillActions] Invalid brand_file ${brandPath}:`, err);
        }
      }
    }
    return {
      ok: true,
      skill: manifest.skill,
      kind: manifest.kind,
      item_id: safeItem,
      template_markdown: templateMarkdown,
      brand_json: brandJson,
    };
  }

  if (manifest.kind === "methodology_json") {
    let schema: Record<string, unknown> | null = null;
    let manifestYaml: string | null = null;
    let exampleJson: unknown = null;
    if (safeItem) {
      if (manifest.schemas_dir) {
        const sp = path.join(skillDir, manifest.schemas_dir, `${safeItem}.schema.json`);
        if (fs.existsSync(sp)) {
          schema = JSON.parse(fs.readFileSync(sp, "utf-8")) as Record<string, unknown>;
        }
      }
      if (manifest.manifests_dir) {
        const mp = path.join(skillDir, manifest.manifests_dir, `${safeItem}.manifest.yaml`);
        if (fs.existsSync(mp)) {
          manifestYaml = fs.readFileSync(mp, "utf-8");
        }
      }
      if (manifest.examples_dir) {
        const exDir = path.join(skillDir, manifest.examples_dir);
        if (fs.existsSync(exDir)) {
          const files = fs.readdirSync(exDir).filter((f) => f.endsWith(".json"));
          const upper = safeItem.toUpperCase();
          const match =
            files.find((f) => f.toUpperCase() === `EJEMPLO_${upper}.JSON` || f.toUpperCase() === `${upper}.JSON`) ||
            files.find((f) => f.toUpperCase().includes(upper));
          if (match) {
            exampleJson = JSON.parse(fs.readFileSync(path.join(exDir, match), "utf-8"));
          }
        }
      }
    }
    return {
      ok: true,
      skill: manifest.skill,
      kind: manifest.kind,
      item_id: safeItem,
      schema,
      manifest_yaml: manifestYaml,
      example_json: exampleJson,
    };
  }

  if (manifest.kind === "user_manual") {
    const code = safeItem || manifest.ai_draft?.default_code || "MANUAL-USUARIO";
    let schema: Record<string, unknown> | null = null;
    let manifestYaml: string | null = null;
    let exampleJson: unknown = null;
    let exampleRulesMd: string | null = null;
    let exampleGuionJson: unknown = null;

    if (manifest.schemas_dir) {
      const sp = path.join(skillDir, manifest.schemas_dir, `${code}.schema.json`);
      if (fs.existsSync(sp)) {
        schema = JSON.parse(fs.readFileSync(sp, "utf-8")) as Record<string, unknown>;
      }
    }
    if (manifest.manifests_dir) {
      const mp = path.join(skillDir, manifest.manifests_dir, `${code}.manifest.yaml`);
      if (fs.existsSync(mp)) {
        manifestYaml = fs.readFileSync(mp, "utf-8");
      }
    }
    if (manifest.examples_dir) {
      const exRoot = path.join(skillDir, manifest.examples_dir);
      if (fs.existsSync(exRoot)) {
        const firstSub = fs
          .readdirSync(exRoot, { withFileTypes: true })
          .find((d) => d.isDirectory() && fs.existsSync(path.join(exRoot, d.name, "payload.json")));
        if (firstSub) {
          exampleJson = JSON.parse(fs.readFileSync(path.join(exRoot, firstSub.name, "payload.json"), "utf-8"));
          const rulesPath = path.join(exRoot, firstSub.name, "reglas_contrastadas.md");
          if (fs.existsSync(rulesPath)) {
            exampleRulesMd = fs.readFileSync(rulesPath, "utf-8");
          }
          const guionPath = path.join(exRoot, firstSub.name, "guion_capturas.json");
          if (fs.existsSync(guionPath)) {
            exampleGuionJson = JSON.parse(fs.readFileSync(guionPath, "utf-8"));
          }
        }
      }
    }
    return {
      ok: true,
      skill: manifest.skill,
      kind: manifest.kind,
      item_id: code,
      schema,
      manifest_yaml: manifestYaml,
      example_json: exampleJson,
      example_rules_md: exampleRulesMd,
      example_guion_json: exampleGuionJson,
    };
  }

  if (manifest.kind === "theme_tokens") {
    let exampleJson: unknown = null;
    if (manifest.examples_dir) {
      const exDir = path.join(skillDir, manifest.examples_dir);
      const targetName = safeItem
        ? safeItem.endsWith(".json")
          ? safeItem
          : `${safeItem}.json`
        : "tema.ejemplo.json";
      const exPath = path.join(exDir, targetName);
      if (fs.existsSync(exPath)) {
        exampleJson = JSON.parse(fs.readFileSync(exPath, "utf-8"));
      }
    }
    return {
      ok: true,
      skill: manifest.skill,
      kind: manifest.kind,
      item_id: safeItem || "tema.ejemplo",
      example_json: exampleJson,
    };
  }

  if (manifest.kind === "security_consolidation") {
    let exampleJson: unknown = null;
    if (manifest.assets_dir) {
      const aDir = path.join(skillDir, manifest.assets_dir);
      const targetName = safeItem
        ? safeItem.endsWith(".json")
          ? safeItem
          : `${safeItem}.json`
        : "catalogo_ejemplo.json";
      const aPath = path.join(aDir, targetName);
      if (fs.existsSync(aPath)) {
        exampleJson = JSON.parse(fs.readFileSync(aPath, "utf-8"));
      }
    }
    return {
      ok: true,
      skill: manifest.skill,
      kind: manifest.kind,
      item_id: safeItem || "catalogo_ejemplo",
      example_json: exampleJson,
    };
  }

  return { ok: true, skill: manifest.skill, kind: manifest.kind, item_id: safeItem };
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case ".xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case ".css":
      return "text/css; charset=utf-8";
    case ".ts":
      return "text/plain; charset=utf-8";
    case ".md":
      return "text/markdown; charset=utf-8";
    case ".csv":
      return "text/csv; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".png":
      return "image/png";
    case ".zip":
      return "application/zip";
    default:
      return "application/octet-stream";
  }
}

export function collectGeneratedFiles(runDir: string, runId: string): GeneratedFileMeta[] {
  if (!fs.existsSync(runDir)) return [];
  const out: GeneratedFileMeta[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === "run.json" || entry.name.startsWith("_input_")) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        const rel = path.relative(runDir, abs).split(path.sep).join("/");
        const stat = fs.statSync(abs);
        const mime = getMimeType(abs);
        let previewText: string | undefined;
        if (/\.(md|css|ts|csv|json|txt)$/i.test(entry.name) && stat.size <= 120_000) {
          previewText = fs.readFileSync(abs, "utf-8");
        }
        out.push({
          name: entry.name,
          rel_path: rel,
          size_bytes: stat.size,
          mime,
          download_url: `/api/artifacts/${encodeURIComponent(runId)}/${rel.split("/").map(encodeURIComponent).join("/")}`,
          preview_text: previewText,
        });
      }
    }
  };
  walk(runDir);
  return out;
}

export function parseContrastMarkdown(md: string): ContrastRow[] {
  const rows: ContrastRow[] = [];
  for (const line of md.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || trimmed.startsWith("|---") || /^(\|\s*(Par|Uso|Elemento))/i.test(trimmed)) {
      continue;
    }
    const cols = trimmed
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim());
    if (cols.length < 4) continue;
    const joined = cols.join(" ");
    const ratioMatch = joined.match(/\d+(?:\.\d+)?\s*:\s*1/);
    if (!ratioMatch) continue;
    const upper = joined.toUpperCase();
    const status: ContrastRow["status"] = upper.includes("NO CUMPLE") || upper.includes("FALLA")
      ? "NO_CUMPLE"
      : upper.includes("CUMPLE") || upper.includes("OK") || upper.includes("AA")
        ? "CUMPLE"
        : "INFO";
    rows.push({
      pair: cols[0].replace(/`/g, ""),
      fg: (cols[1] || "").replace(/`/g, ""),
      bg: (cols[2] || "").replace(/`/g, ""),
      ratio: ratioMatch[0],
      status,
    });
  }
  return rows;
}

export function recordSkillTelemetry(agentDir: string, record: SkillRunRecord): void {
  appendChainedTelemetryEvent(agentDir, {
    timestamp: record.created_at,
    service: "resident-ui",
    source: "studio",
    level: record.ok ? "INFO" : "WARN",
    session_id: `ui-${record.run_id}`,
    event: "skill_action_run",
    phase: "execute",
    skill: record.skill,
    outcome: record.ok ? "success" : "error",
    duration_ms: record.duration_ms,
    detail: {
      kind: record.kind,
      action_id: record.action_id,
      exit_code: record.exit_code,
      files_count: record.files.length,
    },
  });
}

export function persistRunRecord(runDir: string, record: SkillRunRecord): void {
  try {
    fs.mkdirSync(runDir, { recursive: true });
    // Store lightweight run metadata (omit duplicate inline preview_text in index)
    const storable: SkillRunRecord = {
      ...record,
      files: record.files.map((f) => ({
        name: f.name,
        rel_path: f.rel_path,
        size_bytes: f.size_bytes,
        mime: f.mime,
        download_url: f.download_url,
      })),
    };
    fs.writeFileSync(path.join(runDir, "run.json"), JSON.stringify(storable, null, 2), "utf-8");
  } catch (err) {
    console.error(`[skillActions] Failed persisting run.json in ${runDir}:`, err);
  }
}

export function listGeneratedRuns(dataDir: string, limit = 30): SkillRunRecord[] {
  const genRoot = path.join(dataDir, "generated");
  if (!fs.existsSync(genRoot)) return [];
  const runs: SkillRunRecord[] = [];
  for (const entry of fs.readdirSync(genRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const runJson = path.join(genRoot, entry.name, "run.json");
    if (!fs.existsSync(runJson)) continue;
    try {
      runs.push(JSON.parse(fs.readFileSync(runJson, "utf-8")) as SkillRunRecord);
    } catch (err) {
      console.error(`[skillActions] Failed reading ${runJson}:`, err);
    }
  }
  return runs
    .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""))
    .slice(0, limit);
}

export function readGeneratedArtifact(
  dataDir: string,
  runId: string,
  relSegments: string[]
): { ok: true; absPath: string; mime: string; fileName: string; buffer: Buffer } | { ok: false; error: string; status: number } {
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(runId)) {
    return { ok: false, error: "Identificador de ejecución inválido", status: 400 };
  }
  if (!relSegments.length || relSegments.some((seg) => !seg || seg === "." || seg === ".." || seg.includes("/") || seg.includes("\\"))) {
    return { ok: false, error: "Ruta de artefacto inválida", status: 400 };
  }

  const runDir = path.resolve(dataDir, "generated", runId);
  if (!fs.existsSync(runDir)) {
    return { ok: false, error: "Ejecución no encontrada", status: 404 };
  }
  const target = path.resolve(runDir, ...relSegments);
  const rel = path.relative(runDir, target);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return { ok: false, error: "Ruta fuera del directorio del artefacto", status: 403 };
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return { ok: false, error: "Archivo no encontrado", status: 404 };
  }

  return {
    ok: true,
    absPath: target,
    mime: getMimeType(target),
    fileName: path.basename(target),
    buffer: fs.readFileSync(target),
  };
}

function safeSlug(raw: string, fallback: string): string {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || fallback;
}

export function makeRunId(prefix: string): string {
  const ts = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const rand = crypto.randomBytes(3).toString("hex");
  return `${safeSlug(prefix, "run").slice(0, 24)}_${ts}_${rand}`;
}

function spawnScript(
  runtime: "node_esm" | "node_cjs" | "python",
  scriptAbs: string,
  args: string[],
  options: { cwd?: string; skillDir?: string; workspaceRoot: string; dataDir?: string; stdin?: string; timeoutMs?: number }
) {
  const nodePath = buildNodePath(options.skillDir);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...resolveRuntimeEnv(options.dataDir),
    NODE_PATH: nodePath,
    PYTHONPATH: options.workspaceRoot,
  };

  if (runtime === "python") {
    return spawnSync("python3", [scriptAbs, ...args], {
      cwd: options.cwd || options.workspaceRoot,
      encoding: "utf-8",
      timeout: options.timeoutMs ?? 60_000,
      input: options.stdin,
      env,
    });
  }

  const nodeArgs: string[] = [];
  if (runtime === "node_esm") {
    const loader = getEsmLoaderPath();
    if (loader) {
      nodeArgs.push("--import", loader);
    }
  }
  nodeArgs.push(scriptAbs, ...args);

  return spawnSync(process.execPath, nodeArgs, {
    cwd: options.cwd || options.workspaceRoot,
    encoding: "utf-8",
    timeout: options.timeoutMs ?? 60_000,
    input: options.stdin,
    env,
  });
}

export function spawnScriptAsync(
  runtime: "node_esm" | "node_cjs" | "python",
  scriptAbs: string,
  args: string[],
  options: { cwd?: string; skillDir?: string; workspaceRoot: string; dataDir?: string; stdin?: string; timeoutMs?: number }
): Promise<{ status: number | null; stdout: string; stderr: string; error?: Error }> {
  const nodePath = buildNodePath(options.skillDir);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...resolveRuntimeEnv(options.dataDir),
    NODE_PATH: nodePath,
    PYTHONPATH: options.workspaceRoot,
  };

  let bin = process.execPath;
  let fullArgs: string[] = [];
  if (runtime === "python") {
    bin = "python3";
    fullArgs = [scriptAbs, ...args];
  } else {
    if (runtime === "node_esm") {
      const loader = getEsmLoaderPath();
      if (loader) fullArgs.push("--import", loader);
    }
    fullArgs.push(scriptAbs, ...args);
  }

  return new Promise((resolve) => {
    const child = spawn(bin, fullArgs, {
      cwd: options.cwd || options.workspaceRoot,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (res: { status: number | null; stdout: string; stderr: string; error?: Error }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ status: 1, stdout, stderr, error: new Error(`Tiempo agotado (${options.timeoutMs ?? 90_000}ms)`) });
    }, options.timeoutMs ?? 90_000);

    child.stdout?.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (err) => finish({ status: 1, stdout, stderr, error: err }));
    child.on("close", (code) => finish({ status: code, stdout, stderr }));
    if (options.stdin !== undefined) {
      child.stdin?.write(options.stdin);
    }
    child.stdin?.end();
  });
}

export async function runSkillOrOpActionAsync(
  workspaceRoot: string,
  agentDir: string,
  dataDir: string,
  req: RunSkillActionRequest
): Promise<SkillRunRecord> {
  if (req.kind !== "skill" || req.action_id !== "capture_screenshots") {
    return runSkillOrOpAction(workspaceRoot, agentDir, dataDir, req);
  }

  const started = Date.now();
  const params = req.params && typeof req.params === "object" ? req.params : {};
  const runId = makeRunId(req.skill || req.action_id || "capture");
  const runDir = path.join(dataDir, "generated", runId);
  const skillName = String(req.skill || "").trim();
  const skillDir = /^[a-z0-9-]+$/i.test(skillName) ? resolveSkillDir(workspaceRoot, skillName) : null;
  if (!skillDir) {
    return buildErrorRecord(runId, "skill", skillName, req.action_id, req.action_id, `Skill ${skillName} no disponible.`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(skillDir, "ui-action.json"), "utf-8")) as UiActionManifest;
  const actionSpec = (manifest.actions || []).find((a) => a.id === "capture_screenshots");
  if (!actionSpec) {
    return buildErrorRecord(runId, "skill", skillName, req.action_id, req.action_id, "Acción capture_screenshots no declarada.");
  }
  const depState = checkPrerequisites(actionSpec.requires || [], skillDir);
  if (!depState.ready) {
    return buildErrorRecord(
      runId,
      "skill",
      skillName,
      actionSpec.id,
      actionSpec.label,
      `Faltan dependencias (${depState.missing.join(", ")}). ${depState.install_hint || ""}`
    );
  }
  const scriptAbs = path.resolve(skillDir, actionSpec.script);
  const relScript = path.relative(skillDir, scriptAbs);
  if (!relScript || relScript.startsWith("..") || path.isAbsolute(relScript) || !fs.existsSync(scriptAbs)) {
    return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Script no autorizado o inexistente.");
  }

  const scriptJson = typeof params.guion_json === "string" ? params.guion_json : JSON.stringify(params.guion || {});
  const baseUrl = typeof params.base_url === "string" ? params.base_url.trim() : "";
  const sinSesion = params.sin_sesion === true;
  let parsedGuion: Record<string, unknown>;
  try {
    parsedGuion = JSON.parse(scriptJson) as Record<string, unknown>;
  } catch (err) {
    console.error("[skillActions] Invalid guion_capturas.json:", err);
    return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "guion_capturas.json no es un JSON válido.");
  }
  const effectiveUrl = baseUrl || String(parsedGuion.base_url || "").trim();
  if (!effectiveUrl || !/^https?:\/\//i.test(effectiveUrl)) {
    return buildErrorRecord(
      runId,
      "skill",
      skillName,
      actionSpec.id,
      actionSpec.label,
      "Se requiere una URL base válida con esquema http:// o https://."
    );
  }

  fs.mkdirSync(runDir, { recursive: true });
  const guionPath = path.join(runDir, "_input_guion_capturas.json");
  fs.writeFileSync(guionPath, JSON.stringify(parsedGuion, null, 2), "utf-8");
  const shotsOut = path.join(runDir, "capturas");
  fs.mkdirSync(shotsOut, { recursive: true });
  const args = ["--guion", guionPath, "--url", effectiveUrl, "--out", shotsOut];
  if (sinSesion) args.push("--sin-sesion");
  const commandPreview = `node ${actionSpec.script} --guion guion_capturas.json --url ${effectiveUrl} --out capturas/${sinSesion ? " --sin-sesion" : ""}`;

  const res = await spawnScriptAsync(actionSpec.runtime, scriptAbs, args, {
    cwd: skillDir,
    skillDir,
    workspaceRoot,
    dataDir,
    timeoutMs: 90_000,
  });

  const durationMs = Date.now() - started;
  const exitCode = typeof res.status === "number" ? res.status : 1;
  const stdout = (res.stdout || "").trim();
  const stderr = (res.stderr || "").trim();
  const ok = !res.error && exitCode === 0;
  const files = collectGeneratedFiles(runDir, runId);

  const record: SkillRunRecord = {
    run_id: runId,
    created_at: new Date().toISOString(),
    kind: "skill",
    skill: skillName,
    action_id: actionSpec.id,
    label: actionSpec.label,
    ok,
    exit_code: exitCode,
    duration_ms: durationMs,
    command_preview: commandPreview,
    stdout,
    stderr,
    error: res.error ? res.error.message : ok ? null : stderr || stdout || `El proceso finalizó con código ${exitCode}`,
    files,
  };
  persistRunRecord(runDir, record);
  recordSkillTelemetry(agentDir, record);
  return record;
}

export function buildErrorRecord(
  runId: string,
  kind: "skill" | "operation",
  skill: string,
  actionId: string,
  label: string,
  error: string,
  durationMs = 0
): SkillRunRecord {
  return {
    run_id: runId,
    created_at: new Date().toISOString(),
    kind,
    skill,
    action_id: actionId,
    label,
    ok: false,
    exit_code: 1,
    duration_ms: durationMs,
    command_preview: "",
    stdout: "",
    stderr: error,
    error,
    files: [],
  };
}

export function runSkillOrOpAction(
  workspaceRoot: string,
  agentDir: string,
  dataDir: string,
  req: RunSkillActionRequest
): SkillRunRecord {
  const started = Date.now();
  const params = req.params && typeof req.params === "object" ? req.params : {};
  const runId = makeRunId(req.skill || req.action_id || "run");
  const runDir = path.join(dataDir, "generated", runId);

  if (req.kind === "operation") {
    return runOperationalAction(workspaceRoot, agentDir, dataDir, runId, runDir, req.action_id, params, started);
  }

  const skillName = String(req.skill || "").trim();
  if (!/^[a-z0-9-]+$/i.test(skillName)) {
    return buildErrorRecord(runId, "skill", skillName, req.action_id, req.action_id, "Nombre de skill inválido.");
  }

  const skillDir = resolveSkillDir(workspaceRoot, skillName);
  if (!skillDir) {
    return buildErrorRecord(
      runId,
      "skill",
      skillName,
      req.action_id,
      req.action_id,
      `La skill ${skillName} no expone ui-action.json.`
    );
  }
  const manifestPath = path.join(skillDir, "ui-action.json");

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as UiActionManifest;
  const actionSpec = (manifest.actions || []).find((a) => a.id === req.action_id);
  if (!actionSpec) {
    return buildErrorRecord(
      runId,
      "skill",
      skillName,
      req.action_id,
      req.action_id,
      `Acción '${req.action_id}' no declarada en ${skillName}.`
    );
  }

  const depState = checkPrerequisites(actionSpec.requires || [], skillDir);
  if (!depState.ready) {
    return buildErrorRecord(
      runId,
      "skill",
      skillName,
      actionSpec.id,
      actionSpec.label,
      `Faltan dependencias requeridas (${depState.missing.join(", ")}). ${depState.install_hint || ""}`
    );
  }

  const scriptAbs = path.resolve(skillDir, actionSpec.script);
  const relScript = path.relative(skillDir, scriptAbs);
  if (!relScript || relScript.startsWith("..") || path.isAbsolute(relScript) || !fs.existsSync(scriptAbs)) {
    return buildErrorRecord(
      runId,
      "skill",
      skillName,
      actionSpec.id,
      actionSpec.label,
      `Script no autorizado o inexistente: ${actionSpec.script}`
    );
  }

  fs.mkdirSync(runDir, { recursive: true });
  const allowedInputRoots = [workspaceRoot, dataDir];

  let args: string[] = [];
  let commandPreview = "";

  // Dispatch strictly by allowlisted action id
  switch (actionSpec.id) {
    case "verify_deliverable": {
      const mdContent = typeof params.markdown === "string" ? params.markdown : "";
      const docPathParam = typeof params.doc_path === "string" ? params.doc_path.trim() : "";
      let inputPath: string;
      if (mdContent.trim()) {
        inputPath = path.join(runDir, "_input_documento.md");
        fs.writeFileSync(inputPath, mdContent, "utf-8");
      } else if (docPathParam) {
        const resolved = resolveSafeInputPath(allowedInputRoots, docPathParam);
        if (!resolved.ok) {
          return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, resolved.error);
        }
        inputPath = resolved.absPath;
      } else {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Proporciona contenido Markdown o una ruta de documento.");
      }
      args = [inputPath];
      if (typeof params.template_id === "string" && params.template_id.trim() && manifest.templates_dir) {
        const tplName = path.basename(params.template_id.trim());
        const tplPath = path.join(skillDir, manifest.templates_dir, tplName.endsWith(".md") ? tplName : `${tplName}.md`);
        if (fs.existsSync(tplPath)) {
          args.push("--plantilla", tplPath);
        }
      }
      commandPreview = `python3 ${actionSpec.script} <documento.md>`;
      break;
    }

    case "render_deliverable": {
      const mdContent = typeof params.markdown === "string" ? params.markdown : "";
      const docPathParam = typeof params.doc_path === "string" ? params.doc_path.trim() : "";
      const borrador = Boolean(params.borrador);
      const outputName = safeSlug(String(params.output_name || params.template_id || "entregable"), "entregable");
      let inputPath: string;
      if (mdContent.trim()) {
        inputPath = path.join(runDir, "_input_documento.md");
        fs.writeFileSync(inputPath, mdContent, "utf-8");
      } else if (docPathParam) {
        const resolved = resolveSafeInputPath(allowedInputRoots, docPathParam);
        if (!resolved.ok) {
          return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, resolved.error);
        }
        inputPath = resolved.absPath;
      } else {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Proporciona contenido Markdown para renderizar el .docx.");
      }
      const outDocx = path.join(runDir, `${outputName}${borrador ? "_BORRADOR" : ""}.docx`);
      args = ["--doc", inputPath, "--out", outDocx];
      if (borrador) args.push("--borrador");
      if (typeof params.brand_json === "string" && params.brand_json.trim()) {
        try {
          JSON.parse(params.brand_json);
          const brandTmp = path.join(runDir, "_input_marca.json");
          fs.writeFileSync(brandTmp, params.brand_json, "utf-8");
          args.push("--marca", brandTmp);
        } catch (err) {
          console.error("[skillActions] Invalid brand_json:", err);
          return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "brand_json no es un JSON válido.");
        }
      }
      commandPreview = `node ${actionSpec.script} --doc <documento.md> --out ${path.basename(outDocx)}${borrador ? " --borrador" : ""}`;
      break;
    }

    case "render_deliverable_json": {
      const code = String(params.code || "").trim();
      const payloadRaw = typeof params.payload_json === "string" ? params.payload_json : JSON.stringify(params.payload || {});
      if (!/^[A-Z0-9-]+$/i.test(code)) {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Código de artefacto inválido.");
      }
      try {
        JSON.parse(payloadRaw);
      } catch (err) {
        console.error("[skillActions] Invalid payload_json:", err);
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "payload_json no es un JSON válido.");
      }
      const payloadPath = path.join(runDir, "_input_payload.json");
      fs.writeFileSync(payloadPath, payloadRaw, "utf-8");
      const outputName = safeSlug(String(params.output_name || code), code);
      const outDocx = path.join(runDir, `${outputName}.docx`);
      args = ["--code", code, "--data", payloadPath, "--out", outDocx];
      commandPreview = `node ${actionSpec.script} --code ${code} --data payload.json --out ${path.basename(outDocx)}`;
      break;
    }

    case "extract_evidence": {
      const front = typeof params.front === "string" ? params.front.trim() : "";
      const back = typeof params.back === "string" ? params.back.trim() : "";
      const backRoot = typeof params.back_root === "string" ? params.back_root.trim() : "";
      const backExt = typeof params.back_ext === "string" && ["java", "py", "ts"].includes(params.back_ext) ? params.back_ext : "java";
      if (!front && !back) {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Indica al menos una carpeta --front o prefijos --back.");
      }
      const outMd = path.join(runDir, "evidencia.md");
      args = ["--repo", workspaceRoot, "--out", outMd, "--back-ext", backExt];
      if (front) args.push("--front", front);
      if (back) args.push("--back", back);
      if (backRoot) args.push("--back-root", backRoot);
      commandPreview = `node ${actionSpec.script} --repo <workspace> ${front ? `--front ${front} ` : ""}${back ? `--back ${back} ` : ""}--out evidencia.md`;
      break;
    }

    case "validate_rules": {
      const rulesMd = typeof params.rules_md === "string" ? params.rules_md : "";
      const rulesPathParam = typeof params.rules_path === "string" ? params.rules_path.trim() : "";
      let inputRules: string;
      if (rulesMd.trim()) {
        inputRules = path.join(runDir, "_input_reglas_contrastadas.md");
        fs.writeFileSync(inputRules, rulesMd, "utf-8");
      } else if (rulesPathParam) {
        const resolved = resolveSafeInputPath(allowedInputRoots, rulesPathParam);
        if (!resolved.ok) {
          return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, resolved.error);
        }
        inputRules = resolved.absPath;
      } else {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Proporciona reglas_contrastadas.md para validar.");
      }
      args = ["--reglas", inputRules];
      if (params.verify_repo === true) {
        args.push("--repo", workspaceRoot);
      }
      commandPreview = `node ${actionSpec.script} --reglas reglas_contrastadas.md${params.verify_repo ? " --repo <workspace>" : ""}`;
      break;
    }

    case "render_manual": {
      const payloadRaw = typeof params.payload_json === "string" ? params.payload_json : JSON.stringify(params.payload || {});
      const rulesMd = typeof params.rules_md === "string" ? params.rules_md : "";
      const borrador = Boolean(params.borrador || !rulesMd.trim());
      const estricto = Boolean(params.estricto);
      try {
        JSON.parse(payloadRaw);
      } catch (err) {
        console.error("[skillActions] Invalid manual payload_json:", err);
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "payload_json del manual no es un JSON válido.");
      }
      const payloadPath = path.join(runDir, "_input_payload.json");
      fs.writeFileSync(payloadPath, payloadRaw, "utf-8");
      const outputName = safeSlug(String(params.output_name || "Manual_Usuario"), "Manual_Usuario");
      const outDocx = path.join(runDir, `${outputName}${borrador ? "_BORRADOR" : ""}.docx`);
      args = ["--data", payloadPath, "--out", outDocx];
      if (borrador) {
        args.push("--borrador");
      } else {
        const rulesPath = path.join(runDir, "_input_reglas_contrastadas.md");
        fs.writeFileSync(rulesPath, rulesMd, "utf-8");
        args.push("--reglas", rulesPath);
        if (params.verify_repo === true) {
          args.push("--repo", workspaceRoot);
        }
      }
      if (estricto) args.push("--estricto");
      commandPreview = `node ${actionSpec.script} --data payload.json ${borrador ? "--borrador" : "--reglas reglas_contrastadas.md"} --out ${path.basename(outDocx)}`;
      break;
    }

    case "capture_screenshots": {
      const scriptJson = typeof params.guion_json === "string" ? params.guion_json : JSON.stringify(params.guion || {});
      const baseUrl = typeof params.base_url === "string" ? params.base_url.trim() : "";
      const sinSesion = params.sin_sesion === true;
      if (!scriptJson.trim()) {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Se requiere guion_capturas.json.");
      }
      let parsedGuion: Record<string, unknown>;
      try {
        parsedGuion = JSON.parse(scriptJson) as Record<string, unknown>;
      } catch (err) {
        console.error("[skillActions] Invalid guion_capturas.json:", err);
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "guion_capturas.json no es un JSON válido.");
      }
      const effectiveUrl = baseUrl || String(parsedGuion.base_url || "").trim();
      if (!effectiveUrl || !/^https?:\/\//i.test(effectiveUrl)) {
        return buildErrorRecord(
          runId,
          "skill",
          skillName,
          actionSpec.id,
          actionSpec.label,
          "Se requiere una URL base válida con esquema http:// o https://."
        );
      }
      const guionPath = path.join(runDir, "_input_guion_capturas.json");
      fs.writeFileSync(guionPath, JSON.stringify(parsedGuion, null, 2), "utf-8");
      const shotsOut = path.join(runDir, "capturas");
      fs.mkdirSync(shotsOut, { recursive: true });
      args = ["--guion", guionPath, "--url", effectiveUrl, "--out", shotsOut];
      if (sinSesion) args.push("--sin-sesion");
      commandPreview = `node ${actionSpec.script} --guion guion_capturas.json --url ${effectiveUrl} --out capturas/${sinSesion ? " --sin-sesion" : ""}`;
      break;
    }

    case "generate_theme": {
      const themeRaw = typeof params.theme_json === "string" ? params.theme_json : JSON.stringify(params.theme || {});
      try {
        JSON.parse(themeRaw);
      } catch (err) {
        console.error("[skillActions] Invalid theme_json:", err);
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "tema.json no es un JSON válido.");
      }
      const themePath = path.join(runDir, "tema.json");
      fs.writeFileSync(themePath, themeRaw, "utf-8");
      args = ["--tema", themePath, "--out", runDir];
      if (params.allow_low_contrast === true) {
        args.push("--permitir-contraste");
      }
      commandPreview = `node ${actionSpec.script} --tema tema.json --out <runDir>${params.allow_low_contrast ? " --permitir-contraste" : ""}`;
      break;
    }

    case "validate_findings":
    case "summarize_findings": {
      const findingsRaw = typeof params.findings_json === "string" ? params.findings_json : "";
      const findingsPathParam = typeof params.findings_path === "string" ? params.findings_path.trim() : "";
      let inputPath: string;
      if (findingsRaw.trim()) {
        inputPath = path.join(runDir, "_input_hallazgos.json");
        fs.writeFileSync(inputPath, findingsRaw, "utf-8");
      } else if (findingsPathParam) {
        const resolved = resolveSafeInputPath(allowedInputRoots, findingsPathParam);
        if (!resolved.ok) {
          return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, resolved.error);
        }
        inputPath = resolved.absPath;
      } else {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Proporciona un archivo hallazgos.json o su contenido.");
      }
      if (actionSpec.id === "validate_findings") {
        args = ["validar", inputPath];
        commandPreview = `python3 ${actionSpec.script} validar hallazgos.json`;
      } else {
        args = ["resumen", inputPath, "--out", runDir];
        commandPreview = `python3 ${actionSpec.script} resumen hallazgos.json --out <runDir>`;
      }
      break;
    }

    case "compare_findings": {
      const prevRaw = typeof params.previous_json === "string" ? params.previous_json : "";
      const currRaw = typeof params.current_json === "string" ? params.current_json : "";
      const prevPathParam = typeof params.previous_path === "string" ? params.previous_path.trim() : "";
      const currPathParam = typeof params.current_path === "string" ? params.current_path.trim() : "";

      let prevPath: string;
      let currPath: string;
      if (prevRaw.trim()) {
        prevPath = path.join(runDir, "_input_anterior.json");
        fs.writeFileSync(prevPath, prevRaw, "utf-8");
      } else if (prevPathParam) {
        const r = resolveSafeInputPath(allowedInputRoots, prevPathParam);
        if (!r.ok) return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, r.error);
        prevPath = r.absPath;
      } else {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Falta la corrida anterior (previous_json o previous_path).");
      }

      if (currRaw.trim()) {
        currPath = path.join(runDir, "_input_actual.json");
        fs.writeFileSync(currPath, currRaw, "utf-8");
      } else if (currPathParam) {
        const r = resolveSafeInputPath(allowedInputRoots, currPathParam);
        if (!r.ok) return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, r.error);
        currPath = r.absPath;
      } else {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Falta la corrida actual (current_json o current_path).");
      }

      args = ["comparar", prevPath, currPath, "--out", runDir];
      commandPreview = `python3 ${actionSpec.script} comparar anterior.json actual.json --out <runDir>`;
      break;
    }

    case "parse_sarif": {
      const repoLabel = safeSlug(String(params.repo_label || "proyecto"), "proyecto");
      const sarifPathParam = typeof params.sarif_path === "string" ? params.sarif_path.trim() : "";
      const sarifRaw = typeof params.sarif_json === "string" ? params.sarif_json : "";
      let sarifAbs: string;
      if (sarifRaw.trim()) {
        sarifAbs = path.join(runDir, "_input_reporte.sarif");
        fs.writeFileSync(sarifAbs, sarifRaw, "utf-8");
      } else if (sarifPathParam) {
        const r = resolveSafeInputPath(allowedInputRoots, sarifPathParam);
        if (!r.ok) return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, r.error);
        sarifAbs = r.absPath;
      } else {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Proporciona un archivo SARIF o su contenido JSON.");
      }
      const outJson = path.join(runDir, "hallazgos_normalizados.json");
      args = [outJson, `${repoLabel}=${sarifAbs}`];
      commandPreview = `python3 ${actionSpec.script} hallazgos_normalizados.json ${repoLabel}=<reporte.sarif>`;
      break;
    }

    case "triage_workbook": {
      const hallazgosRaw = typeof params.hallazgos_json === "string" ? params.hallazgos_json : "";
      const hallazgosPathParam = typeof params.hallazgos_path === "string" ? params.hallazgos_path.trim() : "";
      const catalogoRaw = typeof params.catalogo_json === "string" ? params.catalogo_json : "";
      const titulo = safeSlug(String(params.titulo || "SISTEMA"), "SISTEMA");

      let hallazgosAbs: string;
      if (hallazgosRaw.trim()) {
        hallazgosAbs = path.join(runDir, "_input_hallazgos.json");
        fs.writeFileSync(hallazgosAbs, hallazgosRaw, "utf-8");
      } else if (hallazgosPathParam) {
        const r = resolveSafeInputPath(allowedInputRoots, hallazgosPathParam);
        if (!r.ok) return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, r.error);
        hallazgosAbs = r.absPath;
      } else {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Proporciona hallazgos normalizados (JSON o ruta).");
      }

      let catalogoAbs: string;
      if (catalogoRaw.trim()) {
        catalogoAbs = path.join(runDir, "_input_catalogo.json");
        fs.writeFileSync(catalogoAbs, catalogoRaw, "utf-8");
      } else {
        const defaultCat = path.join(skillDir, "assets", "catalogo_ejemplo.json");
        if (!fs.existsSync(defaultCat)) {
          return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Falta el catálogo de causas raíz.");
        }
        catalogoAbs = defaultCat;
      }

      const outXlsx = path.join(runDir, `libro_triage_${titulo}.xlsx`);
      const outMatriz = path.join(runDir, "matriz.json");
      const outPend = path.join(runDir, "pendientes.json");
      args = [hallazgosAbs, catalogoAbs, outXlsx, "--matriz", outMatriz, "--pendientes", outPend, "--titulo", titulo];
      commandPreview = `python3 ${actionSpec.script} hallazgos.json catalogo.json ${path.basename(outXlsx)} --matriz matriz.json --pendientes pendientes.json`;
      break;
    }

    case "matrix_xlsx": {
      const matrizRaw = typeof params.matriz_json === "string" ? params.matriz_json : "";
      const matrizPathParam = typeof params.matriz_path === "string" ? params.matriz_path.trim() : "";
      const paramsRaw = typeof params.params_json === "string" ? params.params_json : "";

      let matrizAbs: string;
      if (matrizRaw.trim()) {
        matrizAbs = path.join(runDir, "_input_matriz.json");
        fs.writeFileSync(matrizAbs, matrizRaw, "utf-8");
      } else if (matrizPathParam) {
        const r = resolveSafeInputPath(allowedInputRoots, matrizPathParam);
        if (!r.ok) return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, r.error);
        matrizAbs = r.absPath;
      } else {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Proporciona matriz.json (contenido o ruta).");
      }

      let paramsAbs: string;
      if (paramsRaw.trim()) {
        paramsAbs = path.join(runDir, "_input_params.json");
        fs.writeFileSync(paramsAbs, paramsRaw, "utf-8");
      } else {
        const defaultParams = path.join(skillDir, "assets", "params_plantilla.json");
        if (!fs.existsSync(defaultParams)) {
          return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Falta params.json.");
        }
        paramsAbs = defaultParams;
      }

      const outXlsx = path.join(runDir, "matriz_seguimiento_sla.xlsx");
      args = [matrizAbs, paramsAbs, outXlsx];
      commandPreview = `python3 ${actionSpec.script} matriz.json params.json matriz_seguimiento_sla.xlsx`;
      break;
    }

    case "compare_runs": {
      const antesRaw = typeof params.previous_json === "string" ? params.previous_json : "";
      const despuesRaw = typeof params.current_json === "string" ? params.current_json : "";
      if (!antesRaw.trim() || !despuesRaw.trim()) {
        return buildErrorRecord(runId, "skill", skillName, actionSpec.id, actionSpec.label, "Proporciona JSON de corrida anterior y posterior.");
      }
      const antesPath = path.join(runDir, "_input_antes.json");
      const despuesPath = path.join(runDir, "_input_despues.json");
      const outCierre = path.join(runDir, "cierre_corridas.json");
      fs.writeFileSync(antesPath, antesRaw, "utf-8");
      fs.writeFileSync(despuesPath, despuesRaw, "utf-8");
      args = [antesPath, despuesPath, "--salida", outCierre];
      commandPreview = `python3 ${actionSpec.script} antes.json despues.json --salida cierre_corridas.json`;
      break;
    }

    default:
      return buildErrorRecord(
        runId,
        "skill",
        skillName,
        actionSpec.id,
        actionSpec.label,
        `Acción no soportada por el ejecutor seguro: ${actionSpec.id}`
      );
  }

  const res = spawnScript(actionSpec.runtime, scriptAbs, args, {
    cwd: skillDir,
    skillDir,
    workspaceRoot,
    dataDir,
  });

  const durationMs = Date.now() - started;
  const exitCode = typeof res.status === "number" ? res.status : 1;
  const stdout = (res.stdout || "").trim();
  const stderr = (res.stderr || "").trim();
  const ok = !res.error && exitCode === 0;
  const files = collectGeneratedFiles(runDir, runId);

  let validationSheet: string | null = null;
  const valFile = files.find((f) => f.name.endsWith("_validacion.md"));
  if (valFile?.preview_text) {
    validationSheet = valFile.preview_text;
  }

  let contrastRows: ContrastRow[] | undefined;
  const contrastFile = files.find((f) => f.name === "contraste.md");
  if (contrastFile?.preview_text) {
    contrastRows = parseContrastMarkdown(contrastFile.preview_text);
  } else if (actionSpec.id === "generate_theme" && (stdout || stderr)) {
    const parsedFromOut = parseContrastMarkdown(`${stdout}\n${stderr}`);
    if (parsedFromOut.length > 0) contrastRows = parsedFromOut;
  }

  const record: SkillRunRecord = {
    run_id: runId,
    created_at: new Date().toISOString(),
    kind: "skill",
    skill: skillName,
    action_id: actionSpec.id,
    label: actionSpec.label,
    ok,
    exit_code: exitCode,
    duration_ms: durationMs,
    command_preview: commandPreview,
    stdout,
    stderr,
    error: res.error ? res.error.message : ok ? null : stderr || stdout || `El proceso finalizó con código ${exitCode}`,
    files,
    validation_sheet: validationSheet,
    contrast_rows: contrastRows,
  };

  persistRunRecord(runDir, record);
  recordSkillTelemetry(agentDir, record);
  return record;
}

function runOperationalAction(
  workspaceRoot: string,
  agentDir: string,
  _dataDir: string,
  runId: string,
  runDir: string,
  actionId: string,
  params: Record<string, unknown>,
  started: number
): SkillRunRecord {
  const catalog = listOperationalActions(workspaceRoot);
  const spec = catalog.find((op) => op.id === actionId);
  if (!spec) {
    return buildErrorRecord(runId, "operation", "resident-os", actionId, actionId, `Operación desconocida: ${actionId}`);
  }
  if (!spec.available) {
    return buildErrorRecord(
      runId,
      "operation",
      "resident-os",
      spec.id,
      spec.title,
      spec.missing_reason || "Operación no disponible en este entorno."
    );
  }

  fs.mkdirSync(runDir, { recursive: true });
  let runtime: "node_cjs" | "python" = "python";
  let scriptAbs = path.join(workspaceRoot, spec.script_rel);
  let args: string[] = [];
  let stdin: string | undefined;
  let commandPreview = "";
  let saveStdoutAs: string | null = null;
  let parseJsonStdout = false;

  switch (spec.id) {
    case "codebase_map": {
      runtime = "node_cjs";
      const budget = Math.min(20000, Math.max(500, Number(params.budget) || 4000));
      args = [workspaceRoot, "--budget", String(budget)];
      commandPreview = `node scripts/codebase-map.js <workspace> --budget ${budget}`;
      saveStdoutAs = "codebase-map.txt";
      break;
    }

    case "ponytail_audit": {
      runtime = "python";
      args = [workspaceRoot, "--json"];
      commandPreview = `python3 scripts/ponytail_audit.py <workspace> --json`;
      saveStdoutAs = "ponytail-audit.json";
      parseJsonStdout = true;
      break;
    }

    case "review_prepare": {
      runtime = "python";
      scriptAbs = "-m"; // handled specially below
      const scan = params.scan !== false;
      const scanPath = typeof params.scan_path === "string" ? params.scan_path.trim() : "";
      args = ["agent.cli", "review-prepare", "--path", workspaceRoot, "--json"];
      if (scan) args.push("--scan");
      if (scanPath) {
        const safeSub = resolveSafeInputPath([workspaceRoot], scanPath);
        if (!safeSub.ok) {
          return buildErrorRecord(runId, "operation", "resident-os", spec.id, spec.title, safeSub.error);
        }
        args.push("--scan-path", path.relative(workspaceRoot, safeSub.absPath));
      }
      commandPreview = `python3 -m agent.cli review-prepare --path <workspace>${scan ? " --scan" : ""}${scanPath ? ` --scan-path ${scanPath}` : ""} --json`;
      saveStdoutAs = "review-prepare.json";
      parseJsonStdout = true;
      break;
    }

    case "review_session_list": {
      runtime = "python";
      scriptAbs = "-m";
      args = ["agent.cli", "review-session", "list", "--path", workspaceRoot, "--json"];
      commandPreview = "python3 -m agent.cli review-session list --path <workspace> --json";
      saveStdoutAs = "review-sessions.json";
      parseJsonStdout = true;
      break;
    }

    case "sync_hosts": {
      runtime = "python";
      const apply = params.apply === true;
      args = ["--target", workspaceRoot, "--json"];
      if (!apply) args.push("--check");
      commandPreview = `python3 scripts/sync_agent_dirs.py --target <workspace>${apply ? "" : " --check"} --json`;
      saveStdoutAs = "sync-hosts.json";
      parseJsonStdout = true;
      break;
    }

    case "patch_validator": {
      runtime = "python";
      const patchText = typeof params.patch_text === "string" ? params.patch_text : "";
      if (!patchText.trim()) {
        return buildErrorRecord(runId, "operation", "resident-os", spec.id, spec.title, "Pega un diff unificado para validar con git apply --check.");
      }
      args = ["--repo", workspaceRoot, "-"];
      stdin = patchText;
      commandPreview = "python3 scripts/patch_validator.py --repo <workspace> -";
      break;
    }

    case "check_thresholds": {
      runtime = "python";
      args = ["--agent-dir", agentDir, "--json"];
      commandPreview = "python3 scripts/check_thresholds.py --agent-dir <agentDir> --json";
      saveStdoutAs = "thresholds-check.json";
      parseJsonStdout = true;
      break;
    }

    case "check_prompts": {
      runtime = "python";
      args = ["--root", workspaceRoot];
      commandPreview = "python3 scripts/check_prompts.py --root <workspace>";
      break;
    }

    default:
      return buildErrorRecord(runId, "operation", "resident-os", spec.id, spec.title, `Operación no implementada: ${spec.id}`);
  }

  const res =
    scriptAbs === "-m"
      ? spawnSync("python3", ["-m", ...args], {
          cwd: workspaceRoot,
          encoding: "utf-8",
          timeout: 60_000,
          input: stdin,
          env: { ...process.env, PYTHONPATH: workspaceRoot },
        })
      : spawnScript(runtime, scriptAbs, args, {
          cwd: workspaceRoot,
          workspaceRoot,
          stdin,
        });

  const durationMs = Date.now() - started;
  const exitCode = typeof res.status === "number" ? res.status : 1;
  const stdout = (res.stdout || "").trim();
  const stderr = (res.stderr || "").trim();

  let parsedJson: unknown = undefined;
  if (parseJsonStdout && stdout) {
    try {
      parsedJson = JSON.parse(stdout);
    } catch (err) {
      console.error(`[skillActions] Failed parsing JSON stdout for ${spec.id}:`, err);
    }
  }

  if (saveStdoutAs && stdout) {
    fs.writeFileSync(path.join(runDir, saveStdoutAs), stdout, "utf-8");
  }

  const ok = !res.error && exitCode === 0;
  const files = collectGeneratedFiles(runDir, runId);

  const record: SkillRunRecord = {
    run_id: runId,
    created_at: new Date().toISOString(),
    kind: "operation",
    skill: "resident-os",
    action_id: spec.id,
    label: spec.title,
    ok,
    exit_code: exitCode,
    duration_ms: durationMs,
    command_preview: commandPreview,
    stdout,
    stderr,
    error: res.error ? res.error.message : ok ? null : stderr || (parsedJson ? null : stdout) || `Código de salida ${exitCode}`,
    files,
    parsed_json: parsedJson,
  };

  persistRunRecord(runDir, record);
  recordSkillTelemetry(agentDir, record);
  return record;
}
