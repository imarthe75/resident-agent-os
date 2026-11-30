import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { appendChainedTelemetryEvent } from "./telemetryChain.ts";

export const ALLOWED_WORKSPACE_ROOTS = [".agent", "rules", "changes", "DECISIONS"] as const;
const ALLOWED_EXT_RE = /\.(md|json|yml|yaml|txt)$/i;

export interface WorkspaceFileItem {
  path: string;
  folder: string;
  language: "markdown" | "json" | "yaml" | "plaintext";
  editable_by_policy: boolean;
  writable_on_disk: boolean;
  can_edit: boolean;
  edit_status_reason: string;
}

export interface FileBackupMeta {
  backup_id: string;
  created_at: string;
  size_bytes: number;
}

export interface CreatableFolderInfo {
  folder: string;
  label: string;
  default_ext: string;
  writable: boolean;
}

const PROTECTED_AGENT_FILES = new Set([".agent/STATE.md"]);
const PROTECTED_PATH_PREFIXES = [".agent/telemetry/", ".agent/reviews/"];

const SECRET_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: "bloque de clave privada PEM", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*(?:\\n|\n)?\s*[A-Za-z0-9+/=]{32,}/ },
  { label: "token personal de GitLab (glpat-)", re: /\bglpat-[A-Za-z0-9_-]{12,}\b/ },
  { label: "clave de acceso AWS (AKIA)", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: "token personal de GitHub (ghp_/github_pat_)", re: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { label: "API key de Anthropic (sk-ant-)", re: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/ },
  { label: "API key de OpenAI (sk-proj-)", re: /\bsk-proj-[A-Za-z0-9_-]{16,}\b/ },
];

function detectLanguage(relPath: string): WorkspaceFileItem["language"] {
  if (relPath.endsWith(".json")) return "json";
  if (relPath.endsWith(".yml") || relPath.endsWith(".yaml")) return "yaml";
  if (relPath.endsWith(".md")) return "markdown";
  return "plaintext";
}

function resolveAllowedPath(
  workspaceRoot: string,
  agentDir: string,
  relPath: string
): { normalized: string; top: string; fullPath: string; baseDir: string } | null {
  const normalized = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!normalized || normalized.includes("..") || normalized.includes("\0")) return null;
  if (!ALLOWED_EXT_RE.test(normalized)) return null;
  const top = normalized.split("/")[0];
  if (!(ALLOWED_WORKSPACE_ROOTS as readonly string[]).includes(top)) return null;

  const baseDir = top === ".agent" ? path.resolve(agentDir) : path.resolve(workspaceRoot, top);
  const subRel = normalized.slice(top.length + 1);
  if (!subRel) return null;
  const fullPath = path.resolve(baseDir, subRel);
  if (!fullPath.startsWith(baseDir + path.sep)) return null;
  return { normalized, top, fullPath, baseDir };
}

function isWritable(targetPath: string): boolean {
  try {
    if (fs.existsSync(targetPath)) {
      fs.accessSync(targetPath, fs.constants.W_OK);
      return true;
    }
    const parent = path.dirname(targetPath);
    if (fs.existsSync(parent)) {
      fs.accessSync(parent, fs.constants.W_OK);
      return true;
    }
    return false;
  } catch (err) {
    console.debug(`[workspaceEditor] Path not writable (${targetPath}):`, err instanceof Error ? err.message : String(err));
    return false;
  }
}

export function evaluateFileEditability(
  workspaceRoot: string,
  agentDir: string,
  relPath: string
): WorkspaceFileItem | null {
  const resolved = resolveAllowedPath(workspaceRoot, agentDir, relPath);
  if (!resolved) return null;

  const { normalized, top, fullPath } = resolved;
  const writableOnDisk = isWritable(fullPath);

  if (PROTECTED_AGENT_FILES.has(normalized)) {
    return {
      path: normalized,
      folder: top,
      language: detectLanguage(normalized),
      editable_by_policy: false,
      writable_on_disk: writableOnDisk,
      can_edit: false,
      edit_status_reason: "Solo lectura por política: estado de máquina gestionado automáticamente por el bucle del agente.",
    };
  }

  if (PROTECTED_PATH_PREFIXES.some((p) => normalized.startsWith(p))) {
    return {
      path: normalized,
      folder: top,
      language: detectLanguage(normalized),
      editable_by_policy: false,
      writable_on_disk: writableOnDisk,
      can_edit: false,
      edit_status_reason: "Solo lectura por política: artefacto operativo generado por el sistema.",
    };
  }

  const canEdit = writableOnDisk;
  const reason = canEdit
    ? "Este archivo PUEDE modificarse directamente desde la interfaz (se guarda un respaldo automático antes de sobrescribir)."
    : "Solo lectura en disco: el volumen está montado en modo :ro o el proceso no tiene permisos de escritura.";

  return {
    path: normalized,
    folder: top,
    language: detectLanguage(normalized),
    editable_by_policy: true,
    writable_on_disk: writableOnDisk,
    can_edit: canEdit,
    edit_status_reason: reason,
  };
}

export function listEditableWorkspaceFiles(workspaceRoot: string, agentDir: string): {
  files: string[];
  items: WorkspaceFileItem[];
  creatable_folders: CreatableFolderInfo[];
} {
  const paths: string[] = [];
  const walk = (base: string, prefix: string, depth: number) => {
    if (depth > 3 || !fs.existsSync(base)) return;
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (entry.name.startsWith(".") && entry.name !== ".agent") continue;
      if (entry.name === "telemetry" || entry.name === "reviews" || entry.name === "node_modules") continue;
      const full = path.join(base, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, rel, depth + 1);
      } else if (entry.isFile() && ALLOWED_EXT_RE.test(entry.name)) {
        paths.push(rel);
      }
    }
  };

  walk(agentDir, ".agent", 0);
  for (const dir of ALLOWED_WORKSPACE_ROOTS.filter((d) => d !== ".agent")) {
    walk(path.join(workspaceRoot, dir), dir, 0);
  }
  paths.sort();

  const items: WorkspaceFileItem[] = [];
  for (const p of paths) {
    const meta = evaluateFileEditability(workspaceRoot, agentDir, p);
    if (meta) items.push(meta);
  }

  const creatableSpecs: Array<{ folder: string; label: string; default_ext: string; abs: string }> = [
    { folder: "DECISIONS", label: "Decisión Técnica / ADR (DECISIONS/)", default_ext: ".md", abs: path.join(workspaceRoot, "DECISIONS") },
    { folder: "rules/common", label: "Regla común (rules/common/)", default_ext: ".md", abs: path.join(workspaceRoot, "rules", "common") },
    { folder: "changes", label: "Especificación de cambio (changes/)", default_ext: ".md", abs: path.join(workspaceRoot, "changes") },
    { folder: ".agent/gates", label: "Compuerta de etapa (.agent/gates/)", default_ext: ".yml", abs: path.join(agentDir, "gates") },
    { folder: ".agent/tasks", label: "Encargo / tarea (.agent/tasks/)", default_ext: ".md", abs: path.join(agentDir, "tasks") },
  ];

  const creatable_folders: CreatableFolderInfo[] = creatableSpecs.map((s) => ({
    folder: s.folder,
    label: s.label,
    default_ext: s.default_ext,
    writable: isWritable(s.abs),
  }));

  return { files: paths, items, creatable_folders };
}

function getBackupDir(dataDir: string, normalizedPath: string): string {
  const safeKey = normalizedPath.replace(/[^a-zA-Z0-9._-]+/g, "__");
  return path.join(dataDir, "editor-backups", safeKey);
}

export function listFileBackups(dataDir: string, normalizedPath: string): FileBackupMeta[] {
  const dir = getBackupDir(dataDir, normalizedPath);
  if (!fs.existsSync(dir)) return [];
  const out: FileBackupMeta[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".bak")) continue;
    const abs = path.join(dir, entry.name);
    const stat = fs.statSync(abs);
    const backupId = entry.name.replace(/\.bak$/, "");
    out.push({
      backup_id: backupId,
      created_at: stat.mtime.toISOString(),
      size_bytes: stat.size,
    });
  }
  return out.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20);
}

function createBackupSnapshot(dataDir: string, normalizedPath: string, currentContent: string): string {
  const dir = getBackupDir(dataDir, normalizedPath);
  fs.mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const rand = crypto.randomBytes(2).toString("hex");
  const backupId = `${ts}_${rand}`;
  fs.writeFileSync(path.join(dir, `${backupId}.bak`), currentContent, "utf-8");

  // Keep only last 20 backups per file
  const existing = fs
    .readdirSync(dir)
    .filter((n) => n.endsWith(".bak"))
    .sort()
    .reverse();
  for (const stale of existing.slice(20)) {
    try {
      fs.unlinkSync(path.join(dir, stale));
    } catch (err) {
      console.error(`[workspaceEditor] Failed pruning backup ${stale}:`, err);
    }
  }
  return backupId;
}

export function validateDocumentContent(relPath: string, content: string): { ok: true } | { ok: false; error: string } {
  if (typeof content !== "string") {
    return { ok: false, error: "El contenido debe ser una cadena de texto." };
  }
  if (content.length > 512_000) {
    return { ok: false, error: "El documento excede el límite de 512 KB." };
  }

  for (const pat of SECRET_PATTERNS) {
    if (pat.re.test(content)) {
      return {
        ok: false,
        error: `Guardado bloqueado por seguridad: se detectó un posible secreto (${pat.label}). Guarda claves y tokens cifrados en ⚙️ Configuración (/settings), nunca en archivos versionados.`,
      };
    }
  }

  if (relPath.endsWith(".json")) {
    try {
      JSON.parse(content);
    } catch (err) {
      return {
        ok: false,
        error: `JSON inválido — no se guardó para evitar corromper la configuración: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  return { ok: true };
}

function writeFileSafeAtomic(fullPath: string, content: string): void {
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  const tmpPath = `${fullPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, content, "utf-8");
    fs.renameSync(tmpPath, fullPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (cleanupErr) {
      console.error(`[workspaceEditor] Failed removing temp file ${tmpPath}:`, cleanupErr);
    }
    throw err;
  }
}

function logEditorTelemetry(agentDir: string, event: string, relPath: string, backupId?: string): void {
  appendChainedTelemetryEvent(agentDir, {
    timestamp: new Date().toISOString(),
    service: "resident-ui",
    source: "editor",
    level: "INFO",
    session_id: "ui-editor",
    event,
    phase: "execute",
    outcome: "success",
    detail: { path: relPath, backup_id: backupId || null },
  });
}

export function readEditableWorkspaceFile(
  workspaceRoot: string,
  agentDir: string,
  dataDir: string,
  relPath: string
): (WorkspaceFileItem & { content: string; backups: FileBackupMeta[] }) | null {
  const resolved = resolveAllowedPath(workspaceRoot, agentDir, relPath);
  if (!resolved || !fs.existsSync(resolved.fullPath) || !fs.statSync(resolved.fullPath).isFile()) {
    return null;
  }
  const meta = evaluateFileEditability(workspaceRoot, agentDir, resolved.normalized);
  if (!meta) return null;
  return {
    ...meta,
    content: fs.readFileSync(resolved.fullPath, "utf-8"),
    backups: listFileBackups(dataDir, resolved.normalized),
  };
}

export function saveWorkspaceFile(
  workspaceRoot: string,
  agentDir: string,
  dataDir: string,
  relPath: string,
  content: string
):
  | { ok: true; path: string; backup_id: string | null; backups: FileBackupMeta[] }
  | { ok: false; status: number; error: string } {
  const resolved = resolveAllowedPath(workspaceRoot, agentDir, relPath);
  if (!resolved || !fs.existsSync(resolved.fullPath) || !fs.statSync(resolved.fullPath).isFile()) {
    return { ok: false, status: 404, error: "Archivo no encontrado o fuera de las carpetas permitidas." };
  }

  const meta = evaluateFileEditability(workspaceRoot, agentDir, resolved.normalized);
  if (!meta || !meta.editable_by_policy) {
    return {
      ok: false,
      status: 403,
      error: meta?.edit_status_reason || "Este archivo es de solo lectura por política de seguridad.",
    };
  }
  if (!meta.writable_on_disk) {
    return { ok: false, status: 403, error: meta.edit_status_reason };
  }

  const validation = validateDocumentContent(resolved.normalized, content);
  if (!validation.ok) {
    return { ok: false, status: 400, error: validation.error };
  }

  try {
    const previous = fs.readFileSync(resolved.fullPath, "utf-8");
    const backupId = previous !== content ? createBackupSnapshot(dataDir, resolved.normalized, previous) : null;
    writeFileSafeAtomic(resolved.fullPath, content);
    logEditorTelemetry(agentDir, "workspace_file_saved", resolved.normalized, backupId || undefined);
    return {
      ok: true,
      path: resolved.normalized,
      backup_id: backupId,
      backups: listFileBackups(dataDir, resolved.normalized),
    };
  } catch (err) {
    console.error(`[workspaceEditor] Failed saving ${resolved.normalized}:`, err);
    return {
      ok: false,
      status: 500,
      error: `No se pudo escribir el archivo: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function createWorkspaceFile(
  workspaceRoot: string,
  agentDir: string,
  dataDir: string,
  folder: string,
  filename: string,
  content: string
): { ok: true; path: string } | { ok: false; status: number; error: string } {
  const allowedFolders = new Set(["DECISIONS", "rules/common", "changes", ".agent/gates", ".agent/tasks"]);
  const cleanFolder = String(folder || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!allowedFolders.has(cleanFolder)) {
    return { ok: false, status: 400, error: `Carpeta de creación no autorizada: ${cleanFolder}` };
  }
  const cleanName = String(filename || "").trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,80}\.(md|json|yml|yaml|txt)$/i.test(cleanName)) {
    return {
      ok: false,
      status: 400,
      error: "Nombre de archivo inválido. Usa solo letras, números, guiones, puntos y extensión .md/.json/.yml/.yaml/.txt.",
    };
  }

  const relPath = `${cleanFolder}/${cleanName}`;
  const resolved = resolveAllowedPath(workspaceRoot, agentDir, relPath);
  if (!resolved) {
    return { ok: false, status: 400, error: "Ruta de destino inválida." };
  }
  if (fs.existsSync(resolved.fullPath)) {
    return { ok: false, status: 409, error: `El archivo ${relPath} ya existe.` };
  }

  const validation = validateDocumentContent(relPath, content);
  if (!validation.ok) {
    return { ok: false, status: 400, error: validation.error };
  }

  try {
    writeFileSafeAtomic(resolved.fullPath, content);
    logEditorTelemetry(agentDir, "workspace_file_created", relPath);
    return { ok: true, path: relPath };
  } catch (err) {
    console.error(`[workspaceEditor] Failed creating ${relPath}:`, err);
    return {
      ok: false,
      status: 500,
      error: `No se pudo crear ${relPath}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function restoreWorkspaceFileBackup(
  workspaceRoot: string,
  agentDir: string,
  dataDir: string,
  relPath: string,
  backupId: string
):
  | { ok: true; path: string; content: string; backups: FileBackupMeta[] }
  | { ok: false; status: number; error: string } {
  if (!/^[a-zA-Z0-9_-]{4,40}$/.test(backupId)) {
    return { ok: false, status: 400, error: "Identificador de respaldo inválido." };
  }
  const resolved = resolveAllowedPath(workspaceRoot, agentDir, relPath);
  if (!resolved) {
    return { ok: false, status: 404, error: "Archivo inválido." };
  }
  const backupPath = path.join(getBackupDir(dataDir, resolved.normalized), `${backupId}.bak`);
  if (!fs.existsSync(backupPath)) {
    return { ok: false, status: 404, error: "Respaldo no encontrado." };
  }
  const snapshot = fs.readFileSync(backupPath, "utf-8");
  const saved = saveWorkspaceFile(workspaceRoot, agentDir, dataDir, resolved.normalized, snapshot);
  if (!saved.ok) return saved;
  return {
    ok: true,
    path: resolved.normalized,
    content: snapshot,
    backups: saved.backups,
  };
}
