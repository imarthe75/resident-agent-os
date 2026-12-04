import crypto from "node:crypto";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const CI_EVIDENCE_RETENTION_DAYS = 90;
const MAX_JUNIT_BYTES = 5 * 1024 * 1024;
const RUN_ID_RE = /^[0-9]{1,32}$/;
const COMMIT_RE = /^[a-f0-9]{40,64}$/i;

export interface CiRunInput {
  projectId: string;
  pipelineId: string;
  commitSha: string;
  ref: string;
  status: "success" | "failed" | "canceled";
  createdAt: string;
  finishedAt: string;
  junitXml: string;
}

export interface JunitCounts {
  total: number;
  passed: number;
  failed: number;
  errors: number;
  skipped: number;
}

export interface StoredCiRun {
  project_id: string;
  pipeline_id: string;
  commit_sha: string;
  junit_sha256: string;
  ref: string;
  status: CiRunInput["status"];
  created_at: string;
  finished_at: string;
  received_at: string;
  expires_at: string;
  junit: JunitCounts;
}

export class CiRunConflictError extends Error {}

export function isCiIngestTokenValid(supplied: string | null, expected: string | undefined): boolean {
  if (!supplied || !expected) return false;
  const actualBytes = Buffer.from(supplied, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return actualBytes.length === expectedBytes.length && crypto.timingSafeEqual(actualBytes, expectedBytes);
}

function runDirectory(dataDir: string, projectId: string): string {
  const projectHash = crypto.createHash("sha256").update(projectId).digest("hex");
  return path.join(dataDir, "ci-runs", projectHash);
}

function ensureRunDirectory(dataDir: string, projectId: string): string {
  const root = path.join(dataDir, "ci-runs");
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error("El directorio CI no puede ser un enlace simbólico.");
  fs.chmodSync(root, 0o700);
  const directory = runDirectory(dataDir, projectId);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(directory).isSymbolicLink()) throw new Error("El directorio del proyecto CI no puede ser un enlace simbólico.");
  fs.chmodSync(directory, 0o700);
  return directory;
}

export function validateCiRunInput(value: unknown, configuredProject: string): CiRunInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Se requiere un objeto JSON.");
  const input = value as Record<string, unknown>;
  if (typeof input.project_id !== "string" || input.project_id !== configuredProject) {
    throw new Error("El proyecto no coincide con el proyecto autorizado.");
  }
  if (typeof input.pipeline_id !== "string" || !RUN_ID_RE.test(input.pipeline_id)) {
    throw new Error("pipeline_id debe ser un identificador numérico.");
  }
  if (typeof input.commit_sha !== "string" || !COMMIT_RE.test(input.commit_sha)) {
    throw new Error("commit_sha debe ser un SHA Git hexadecimal.");
  }
  if (typeof input.ref !== "string" || input.ref.length < 1 || input.ref.length > 255 ||
      /[\u0000-\u001f\u007f]/.test(input.ref)) {
    throw new Error("ref inválida.");
  }
  if (input.status !== "success" && input.status !== "failed" && input.status !== "canceled") {
    throw new Error("status debe ser success, failed o canceled.");
  }
  if (typeof input.created_at !== "string" || typeof input.finished_at !== "string") {
    throw new Error("created_at y finished_at son obligatorios.");
  }
  const createdAt = Date.parse(input.created_at);
  const finishedAt = Date.parse(input.finished_at);
  if (!Number.isFinite(createdAt) || !Number.isFinite(finishedAt) ||
      finishedAt < createdAt || finishedAt > Date.now() + 5 * 60_000) {
    throw new Error("Las fechas del pipeline son inválidas.");
  }
  if (typeof input.junit_xml !== "string" || Buffer.byteLength(input.junit_xml, "utf8") > MAX_JUNIT_BYTES) {
    throw new Error("El reporte JUnit no existe o excede 5 MiB.");
  }
  return {
    projectId: input.project_id,
    pipelineId: input.pipeline_id,
    commitSha: input.commit_sha.toLowerCase(),
    ref: input.ref,
    status: input.status,
    createdAt: new Date(createdAt).toISOString(),
    finishedAt: new Date(finishedAt).toISOString(),
    junitXml: input.junit_xml,
  };
}

export function summarizeJunitXml(xml: string): JunitCounts {
  if (Buffer.byteLength(xml, "utf8") > MAX_JUNIT_BYTES || /<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new Error("El reporte JUnit excede el límite o contiene declaraciones XML no permitidas.");
  }
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "resident-ui-junit-"));
  const qaDirectory = path.join(temporaryDirectory, "qa");
  fs.mkdirSync(qaDirectory);
  try {
    fs.writeFileSync(path.join(qaDirectory, "junit.xml"), xml, { encoding: "utf8", flag: "wx", mode: 0o600 });
    const result = spawnSync(
      "python3",
      [path.join(process.cwd(), "scripts", "read-junit.py"), temporaryDirectory],
      { encoding: "utf8", timeout: 5000, maxBuffer: 64 * 1024 }
    ) as { error?: Error; status: number | null; stdout: string; stderr: string };
    if (result.error || result.status !== 0) {
      throw new Error(`Lectura de JUnit fallida: ${result.error?.message || result.stderr.trim() || `salida ${result.status}`}`);
    }
    const parsed = JSON.parse(result.stdout) as Record<string, unknown>;
    if (parsed.available !== true ||
        !["total", "passed", "failed", "errors", "skipped"].every((key) =>
          Number.isSafeInteger(parsed[key]) && Number(parsed[key]) >= 0
        )) {
      throw new Error("El lector JUnit devolvió un resumen inválido.");
    }
    return {
      total: Number(parsed.total),
      passed: Number(parsed.passed),
      failed: Number(parsed.failed),
      errors: Number(parsed.errors),
      skipped: Number(parsed.skipped),
    };
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

function isStoredCiRun(value: unknown): value is StoredCiRun {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const run = value as Partial<StoredCiRun>;
  return typeof run.project_id === "string" &&
    typeof run.pipeline_id === "string" &&
    RUN_ID_RE.test(run.pipeline_id) &&
    typeof run.commit_sha === "string" &&
    COMMIT_RE.test(run.commit_sha) &&
    typeof run.junit_sha256 === "string" &&
    /^[a-f0-9]{64}$/.test(run.junit_sha256) &&
    typeof run.ref === "string" &&
    (run.status === "success" || run.status === "failed" || run.status === "canceled") &&
    typeof run.created_at === "string" &&
    typeof run.finished_at === "string" &&
    typeof run.received_at === "string" &&
    typeof run.expires_at === "string" &&
    [run.created_at, run.finished_at, run.received_at, run.expires_at].every((date) => Number.isFinite(Date.parse(date))) &&
    !!run.junit && ["total", "passed", "failed", "errors", "skipped"].every((key) =>
      Number.isSafeInteger(run.junit?.[key as keyof JunitCounts]) &&
      Number(run.junit?.[key as keyof JunitCounts]) >= 0
    ) &&
    run.junit.total === run.junit.passed + run.junit.failed + run.junit.errors + run.junit.skipped;
}

export function storeCiRun(
  dataDir: string,
  input: CiRunInput,
  junit: JunitCounts,
  now = Date.now()
): { run: StoredCiRun; duplicate: boolean } {
  if (!RUN_ID_RE.test(input.pipelineId) || !input.projectId || input.projectId.length > 256) {
    throw new Error("Identificadores CI inválidos.");
  }
  if (!COMMIT_RE.test(input.commitSha) ||
      junit.total !== junit.passed + junit.failed + junit.errors + junit.skipped ||
      Object.values(junit).some((count) => !Number.isSafeInteger(count) || count < 0)) {
    throw new Error("El resumen CI no es válido.");
  }
  readCiRuns(dataDir, input.projectId, now);
  const directory = ensureRunDirectory(dataDir, input.projectId);
  const filePath = path.join(directory, `${input.pipelineId}.json`);
  const run: StoredCiRun = {
    project_id: input.projectId,
    pipeline_id: input.pipelineId,
    commit_sha: input.commitSha,
    junit_sha256: crypto.createHash("sha256").update(input.junitXml, "utf8").digest("hex"),
    ref: input.ref,
    status: input.status,
    created_at: input.createdAt,
    finished_at: input.finishedAt,
    received_at: new Date(now).toISOString(),
    expires_at: new Date(now + CI_EVIDENCE_RETENTION_DAYS * 86_400_000).toISOString(),
    junit,
  };
  try {
    fs.writeFileSync(filePath, `${JSON.stringify(run)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
    return { run, duplicate: false };
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
    const fileStat = fs.lstatSync(filePath);
    if (!fileStat.isFile() || fileStat.isSymbolicLink()) throw new Error("El registro existente de CI no es un archivo regular.");
    const existing = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    if (!isStoredCiRun(existing)) throw new Error("El registro existente de CI está corrupto.");
    const sameRun = existing.project_id === run.project_id &&
      existing.pipeline_id === run.pipeline_id &&
      existing.commit_sha === run.commit_sha &&
      existing.junit_sha256 === run.junit_sha256 &&
      existing.ref === run.ref &&
      existing.status === run.status &&
      existing.created_at === run.created_at &&
      existing.finished_at === run.finished_at &&
      JSON.stringify(existing.junit) === JSON.stringify(run.junit);
    if (!sameRun) throw new CiRunConflictError("El pipeline ya existe con datos diferentes.");
    return { run: existing, duplicate: true };
  }
}

export function readCiRuns(dataDir: string, projectId: string, now = Date.now()): StoredCiRun[] {
  const directory = runDirectory(dataDir, projectId);
  if (!fs.existsSync(directory)) return [];
  if (fs.lstatSync(directory).isSymbolicLink()) throw new Error("El directorio del proyecto CI no puede ser un enlace simbólico.");
  fs.chmodSync(directory, 0o700);
  const runs: StoredCiRun[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !RUN_ID_RE.test(entry.name.replace(/\.json$/, "")) || !entry.name.endsWith(".json")) continue;
    const filePath = path.join(directory, entry.name);
    try {
      const value = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
      if (!isStoredCiRun(value) || value.project_id !== projectId) {
        throw new Error("El registro de CI no coincide con el esquema o proyecto.");
      }
      if (Date.parse(value.expires_at) <= now) {
        fs.unlinkSync(filePath);
        continue;
      }
      runs.push(value);
    } catch (error) {
      console.error(`[ciEvidence] No se pudo leer ${filePath}:`, error);
      throw error;
    }
  }
  return runs.sort((a, b) => Date.parse(b.finished_at) - Date.parse(a.finished_at));
}
