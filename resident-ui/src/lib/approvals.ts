import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { appendChainedTelemetryEvent } from "./telemetryChain.ts";

export const APPROVALS_FILENAME = "approvals.jsonl";
export const APPROVALS_GENESIS = "GENESIS";
const HASH_HEX_RE = /^[0-9a-f]{64}$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type ApprovalKind = "decision" | "exception" | "approval";
export type ApprovalStatus = "PENDIENTE" | "APROBADA" | "RECHAZADA" | "REVOCADA";
export type ApprovalAction = "create" | "transition";

export interface ApprovalEventRecord {
  schema_version: "1.0";
  event_id: string;
  id: string;
  action: ApprovalAction;
  kind: ApprovalKind;
  title: string;
  status: ApprovalStatus;
  decided_by: string;
  decided_role: string;
  rationale: string;
  reference: string | null;
  expires_at: string | null;
  created_at: string;
  prev_hash: string;
  entry_hash: string;
}

export interface ApprovalItem {
  id: string;
  kind: ApprovalKind;
  title: string;
  status: ApprovalStatus;
  decided_by: string;
  decided_role: string;
  rationale: string;
  reference: string | null;
  expires_at: string | null;
  expired: boolean;
  created_at: string;
  updated_at: string;
  history: ApprovalEventRecord[];
}

export interface ApprovalsIntegrity {
  status: "SIN_DATOS" | "INTEGRA" | "ALTERADA";
  checked_events: number;
  broken_at_line: number | null;
  detail: string;
}

export interface ApprovalsState {
  path: string;
  integrity: ApprovalsIntegrity;
  counts: {
    total: number;
    pendiente: number;
    aprobada: number;
    rechazada: number;
    revocada: number;
    expired_exceptions: number;
  };
  items: ApprovalItem[];
}

export interface CreateApprovalInput {
  kind: ApprovalKind;
  title: string;
  status?: ApprovalStatus;
  decided_by: string;
  decided_role?: string;
  rationale: string;
  reference?: string | null;
  expires_at?: string | null;
}

export interface TransitionApprovalInput {
  id: string;
  status: ApprovalStatus;
  decided_by: string;
  decided_role?: string;
  rationale: string;
  expires_at?: string | null;
}

const VALID_KINDS = new Set<ApprovalKind>(["decision", "exception", "approval"]);
const VALID_STATUSES = new Set<ApprovalStatus>(["PENDIENTE", "APROBADA", "RECHAZADA", "REVOCADA"]);

/** Rejects agent/bot identities so an AI assistant cannot self-approve human decisions. */
const NON_HUMAN_ACTOR_RE =
  /^(?:agent|agente|ai|ia|llm|bot|copilot|claude|gemini|openai|chatgpt|gpt|codex|cursor|antigravity|resident(?:-agent(?:-os)?)?|system|sistema|auto|automatico|automático|ci|ci-bot|github-actions|gitlab-ci)$/i;

function normalizeForHash(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(normalizeForHash);
  const rec = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec).sort()) {
    if (rec[key] !== undefined) out[key] = normalizeForHash(rec[key]);
  }
  return out;
}

export function canonicalizeApprovalRecord(record: Record<string, unknown>): string {
  const stripped: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    if (key === "prev_hash" || key === "entry_hash" || record[key] === undefined) continue;
    stripped[key] = normalizeForHash(record[key]);
  }
  return JSON.stringify(stripped);
}

export function computeApprovalHash(prevHash: string, record: Record<string, unknown>): string {
  return crypto
    .createHash("sha256")
    .update(`${prevHash}\n${canonicalizeApprovalRecord(record)}`, "utf-8")
    .digest("hex");
}

export function isValidCalendarDate(raw: string): boolean {
  const m = ISO_DATE_RE.exec(raw.trim());
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export function isHumanActor(name: string): boolean {
  const clean = name.trim();
  if (clean.length < 2 || clean.length > 120) return false;
  if (NON_HUMAN_ACTOR_RE.test(clean)) return false;
  if (/\b(?:ai[- ]agent|bot|llm)\b/i.test(clean)) return false;
  return true;
}

export function getApprovalsPath(agentDir: string): string {
  return path.join(agentDir, APPROVALS_FILENAME);
}

function readRawEvents(filePath: string): { events: ApprovalEventRecord[]; integrity: ApprovalsIntegrity } {
  if (!fs.existsSync(filePath)) {
    return {
      events: [],
      integrity: {
        status: "SIN_DATOS",
        checked_events: 0,
        broken_at_line: null,
        detail: "Aún no existen decisiones o aprobaciones registradas en .agent/approvals.jsonl.",
      },
    };
  }

  const lines = fs
    .readFileSync(filePath, "utf-8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return {
      events: [],
      integrity: {
        status: "SIN_DATOS",
        checked_events: 0,
        broken_at_line: null,
        detail: "El archivo .agent/approvals.jsonl está vacío.",
      },
    };
  }

  const events: ApprovalEventRecord[] = [];
  let expectedPrev = APPROVALS_GENESIS;
  let brokenLine: number | null = null;
  let brokenReason = "";

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    let parsed: ApprovalEventRecord;
    try {
      parsed = JSON.parse(lines[i]) as ApprovalEventRecord;
    } catch {
      if (brokenLine === null) {
        brokenLine = lineNo;
        brokenReason = `Línea ${lineNo}: JSON malformado en .agent/approvals.jsonl.`;
      }
      continue;
    }

    const prevOk = typeof parsed.prev_hash === "string" && parsed.prev_hash === expectedPrev;
    const hashOk =
      typeof parsed.entry_hash === "string" &&
      HASH_HEX_RE.test(parsed.entry_hash) &&
      computeApprovalHash(parsed.prev_hash, parsed as unknown as Record<string, unknown>) === parsed.entry_hash;

    if ((!prevOk || !hashOk) && brokenLine === null) {
      brokenLine = lineNo;
      brokenReason = !prevOk
        ? `Línea ${lineNo}: ruptura de encadenamiento prev_hash (se esperaba ${expectedPrev.slice(0, 12)}…).`
        : `Línea ${lineNo}: entry_hash SHA-256 no coincide con el contenido del registro.`;
    }
    if (typeof parsed.entry_hash === "string" && HASH_HEX_RE.test(parsed.entry_hash)) {
      expectedPrev = parsed.entry_hash;
    }
    events.push(parsed);
  }

  const integrity: ApprovalsIntegrity =
    brokenLine === null
      ? {
          status: "INTEGRA",
          checked_events: events.length,
          broken_at_line: null,
          detail: `Cadena SHA-256 íntegra (${events.length} evento(s) verificados).`,
        }
      : {
          status: "ALTERADA",
          checked_events: events.length,
          broken_at_line: brokenLine,
          detail: brokenReason,
        };

  return { events, integrity };
}

export function readApprovalsState(agentDir: string, todayIso?: string): ApprovalsState {
  const filePath = getApprovalsPath(agentDir);
  const { events, integrity } = readRawEvents(filePath);
  const today = (todayIso || new Date().toISOString().slice(0, 10)).slice(0, 10);

  const byId = new Map<string, ApprovalItem>();
  for (const ev of events) {
    if (!ev.id) continue;
    const existing = byId.get(ev.id);
    if (!existing) {
      byId.set(ev.id, {
        id: ev.id,
        kind: ev.kind,
        title: ev.title,
        status: ev.status,
        decided_by: ev.decided_by,
        decided_role: ev.decided_role,
        rationale: ev.rationale,
        reference: ev.reference || null,
        expires_at: ev.expires_at || null,
        expired: Boolean(ev.kind === "exception" && ev.status === "APROBADA" && ev.expires_at && ev.expires_at < today),
        created_at: ev.created_at,
        updated_at: ev.created_at,
        history: [ev],
      });
    } else {
      existing.status = ev.status;
      existing.decided_by = ev.decided_by;
      existing.decided_role = ev.decided_role;
      existing.rationale = ev.rationale;
      if (ev.expires_at !== null && ev.expires_at !== undefined) {
        existing.expires_at = ev.expires_at;
      }
      existing.expired = Boolean(
        existing.kind === "exception" && existing.status === "APROBADA" && existing.expires_at && existing.expires_at < today
      );
      existing.updated_at = ev.created_at;
      existing.history.push(ev);
    }
  }

  const items = Array.from(byId.values()).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const counts = {
    total: items.length,
    pendiente: items.filter((i) => i.status === "PENDIENTE").length,
    aprobada: items.filter((i) => i.status === "APROBADA").length,
    rechazada: items.filter((i) => i.status === "RECHAZADA").length,
    revocada: items.filter((i) => i.status === "REVOCADA").length,
    expired_exceptions: items.filter((i) => i.expired).length,
  };

  return {
    path: ".agent/approvals.jsonl",
    integrity,
    counts,
    items,
  };
}

function appendApprovalEvent(agentDir: string, payload: Omit<ApprovalEventRecord, "prev_hash" | "entry_hash">): ApprovalEventRecord {
  const filePath = getApprovalsPath(agentDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const { events, integrity } = readRawEvents(filePath);
  if (integrity.status === "ALTERADA") {
    throw new Error(`No se puede escribir sobre una bitácora alterada (${integrity.detail}).`);
  }
  const prevHash = events.length > 0 ? events[events.length - 1].entry_hash : APPROVALS_GENESIS;
  const entryHash = computeApprovalHash(prevHash, payload as unknown as Record<string, unknown>);
  const full: ApprovalEventRecord = {
    ...payload,
    prev_hash: prevHash,
    entry_hash: entryHash,
  };
  fs.appendFileSync(filePath, `${JSON.stringify(full)}\n`, { encoding: "utf-8" });
  appendChainedTelemetryEvent(agentDir, {
    timestamp: full.created_at,
    service: "resident-ui",
    source: "approvals",
    level: "INFO",
    event: `approval_${full.action}`,
    phase: "governance",
    outcome: full.status.toLowerCase(),
    detail: {
      id: full.id,
      kind: full.kind,
      status: full.status,
      decided_by: full.decided_by,
      decided_role: full.decided_role,
      reference: full.reference,
      expires_at: full.expires_at,
    },
  });
  return full;
}

function makeApprovalId(kind: ApprovalKind): string {
  const prefix = kind === "decision" ? "DEC" : kind === "exception" ? "EXC" : "APR";
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

export function createApprovalEntry(
  agentDir: string,
  input: CreateApprovalInput
): { ok: true; record: ApprovalEventRecord; state: ApprovalsState } | { ok: false; error: string } {
  if (!VALID_KINDS.has(input.kind)) {
    return { ok: false, error: "Tipo inválido: usa 'decision', 'exception' o 'approval'." };
  }
  const title = String(input.title || "").trim();
  if (title.length < 4 || title.length > 200) {
    return { ok: false, error: "El título debe tener entre 4 y 200 caracteres." };
  }
  const status: ApprovalStatus = input.status || "PENDIENTE";
  if (!VALID_STATUSES.has(status)) {
    return { ok: false, error: "Estado inicial inválido." };
  }
  const decidedBy = String(input.decided_by || "").trim();
  if (!isHumanActor(decidedBy)) {
    return {
      ok: false,
      error: "Debes indicar el nombre o correo de una persona responsable (el agente/IA no puede aprobar ni decidir).",
    };
  }
  const decidedRole = String(input.decided_role || "Responsable").trim().slice(0, 80) || "Responsable";
  const rationale = String(input.rationale || "").trim();
  if (rationale.length < 8 || rationale.length > 2000) {
    return { ok: false, error: "La justificación es obligatoria (mínimo 8 caracteres, máximo 2000)." };
  }
  const reference = input.reference ? String(input.reference).trim().slice(0, 240) || null : null;
  const expiresAt = input.expires_at ? String(input.expires_at).trim() : null;
  if (input.kind === "exception") {
    if (!expiresAt || !isValidCalendarDate(expiresAt)) {
      return { ok: false, error: "Toda excepción de riesgo requiere una fecha de vencimiento válida (AAAA-MM-DD)." };
    }
  } else if (expiresAt && !isValidCalendarDate(expiresAt)) {
    return { ok: false, error: "La fecha de vencimiento debe ser una fecha real en formato AAAA-MM-DD." };
  }

  try {
    const record = appendApprovalEvent(agentDir, {
      schema_version: "1.0",
      event_id: crypto.randomUUID(),
      id: makeApprovalId(input.kind),
      action: "create",
      kind: input.kind,
      title,
      status,
      decided_by: decidedBy,
      decided_role: decidedRole,
      rationale,
      reference,
      expires_at: expiresAt,
      created_at: new Date().toISOString(),
    });
    return { ok: true, record, state: readApprovalsState(agentDir) };
  } catch (err) {
    console.error("[approvals] Failed creating entry:", err);
    return { ok: false, error: err instanceof Error ? err.message : "No se pudo guardar el registro." };
  }
}

export function transitionApprovalEntry(
  agentDir: string,
  input: TransitionApprovalInput
): { ok: true; record: ApprovalEventRecord; state: ApprovalsState } | { ok: false; error: string } {
  const id = String(input.id || "").trim();
  if (!id) return { ok: false, error: "Falta el identificador del registro (id)." };
  if (!VALID_STATUSES.has(input.status)) {
    return { ok: false, error: "Estado destino inválido." };
  }
  const decidedBy = String(input.decided_by || "").trim();
  if (!isHumanActor(decidedBy)) {
    return {
      ok: false,
      error: "Debes indicar el nombre o correo de una persona responsable (el agente/IA no puede aprobar ni revocar).",
    };
  }
  const rationale = String(input.rationale || "").trim();
  if (rationale.length < 8 || rationale.length > 2000) {
    return { ok: false, error: "El motivo del cambio de estado es obligatorio (mínimo 8 caracteres)." };
  }

  const current = readApprovalsState(agentDir);
  if (current.integrity.status === "ALTERADA") {
    return { ok: false, error: `Operación bloqueada: ${current.integrity.detail}` };
  }
  const existing = current.items.find((i) => i.id === id);
  if (!existing) {
    return { ok: false, error: `No existe ningún registro con id ${id}.` };
  }
  const expiresAt = input.expires_at ? String(input.expires_at).trim() : existing.expires_at;
  if (existing.kind === "exception" && input.status === "APROBADA" && (!expiresAt || !isValidCalendarDate(expiresAt))) {
    return { ok: false, error: "Aprobar una excepción requiere una fecha de vencimiento válida (AAAA-MM-DD)." };
  }

  try {
    const record = appendApprovalEvent(agentDir, {
      schema_version: "1.0",
      event_id: crypto.randomUUID(),
      id: existing.id,
      action: "transition",
      kind: existing.kind,
      title: existing.title,
      status: input.status,
      decided_by: decidedBy,
      decided_role: String(input.decided_role || "Responsable").trim().slice(0, 80) || "Responsable",
      rationale,
      reference: existing.reference,
      expires_at: expiresAt || null,
      created_at: new Date().toISOString(),
    });
    return { ok: true, record, state: readApprovalsState(agentDir) };
  } catch (err) {
    console.error("[approvals] Failed transitioning entry:", err);
    return { ok: false, error: err instanceof Error ? err.message : "No se pudo registrar la transición." };
  }
}

export function exportApprovalsMarkdown(state: ApprovalsState): string {
  const lines = [
    "# Registro de Decisiones, Excepciones y Aprobaciones Humanas",
    "",
    `- Fuente: \`${state.path}\` (append-only, encadenado SHA-256)`,
    `- Integridad de cadena: **${state.integrity.status}** (${state.integrity.detail})`,
    `- Totales: ${state.counts.total} registros (${state.counts.aprobada} aprobadas · ${state.counts.pendiente} pendientes · ${state.counts.rechazada} rechazadas · ${state.counts.revocada} revocadas · ${state.counts.expired_exceptions} excepciones vencidas)`,
    "",
    "| ID | Tipo | Estado | Título | Responsable humano | Rol | Referencia | Vence | Actualizado |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  for (const item of state.items) {
    const clean = (s: string | null) => (s || "—").replace(/\|/g, "/").replace(/\r?\n/g, " ");
    const estado = item.expired ? `${item.status} (VENCIDA)` : item.status;
    lines.push(
      `| ${item.id} | ${item.kind} | ${estado} | ${clean(item.title)} | ${clean(item.decided_by)} | ${clean(item.decided_role)} | ${clean(item.reference)} | ${clean(item.expires_at)} | ${item.updated_at.slice(0, 19).replace("T", " ")} |`
    );
  }
  lines.push("");
  return lines.join("\n");
}
