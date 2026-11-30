import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const CHAIN_GENESIS = "GENESIS";
const HASH_HEX_RE = /^[0-9a-f]{64}$/;

export interface BrokenChainLine {
  line: number;
  reason: string;
}

export interface TelemetryChainReport {
  status: "SIN_DATOS" | "LEGACY_SIN_CADENA" | "INTEGRA" | "ALTERADA";
  valid: boolean;
  total_lines: number;
  chained_events: number;
  legacy_unchained: number;
  head_hash: string | null;
  broken_lines: BrokenChainLine[];
}

function normalizeForHash(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(normalizeForHash);
  const out: Record<string, unknown> = {};
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj).sort()) {
    if (obj[key] !== undefined) out[key] = normalizeForHash(obj[key]);
  }
  return out;
}

export function canonicalizeForHash(record: Record<string, unknown>): string {
  const stripped: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    if (key === "prev_hash" || key === "entry_hash" || record[key] === undefined) continue;
    stripped[key] = normalizeForHash(record[key]);
  }
  return JSON.stringify(stripped);
}

export function computeEntryHash(prevHash: string, record: Record<string, unknown>): string {
  return crypto
    .createHash("sha256")
    .update(`${prevHash}\n${canonicalizeForHash(record)}`, "utf-8")
    .digest("hex");
}

export function readLastEntryHash(telemetryPath: string): string {
  if (!fs.existsSync(telemetryPath)) return CHAIN_GENESIS;
  try {
    const lines = fs
      .readFileSync(telemetryPath, "utf-8")
      .split("\n")
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) return CHAIN_GENESIS;
    const last = JSON.parse(lines[lines.length - 1]) as Record<string, unknown>;
    if (last && typeof last.entry_hash === "string" && HASH_HEX_RE.test(last.entry_hash)) {
      return last.entry_hash;
    }
  } catch (err) {
    console.error(`[telemetryChain] Failed reading last entry_hash from ${telemetryPath}:`, err);
  }
  return CHAIN_GENESIS;
}

export function appendChainedTelemetryEvent(
  agentDir: string,
  event: Record<string, unknown>,
  explicitTelemetryPath?: string
): Record<string, unknown> | null {
  try {
    const telemetryPath = explicitTelemetryPath || path.join(agentDir, "telemetry", "events.jsonl");
    fs.mkdirSync(path.dirname(telemetryPath), { recursive: true });
    const prevHash = readLastEntryHash(telemetryPath);
    const chained: Record<string, unknown> = {
      ...event,
      prev_hash: prevHash,
    };
    chained.entry_hash = computeEntryHash(prevHash, chained);
    fs.appendFileSync(telemetryPath, `${JSON.stringify(chained)}\n`, "utf-8");
    return chained;
  } catch (err) {
    console.error("[telemetryChain] Failed appending chained telemetry event:", err);
    return null;
  }
}

export function verifyTelemetryChain(telemetryPath: string): TelemetryChainReport {
  if (!fs.existsSync(telemetryPath)) {
    return {
      status: "SIN_DATOS",
      valid: true,
      total_lines: 0,
      chained_events: 0,
      legacy_unchained: 0,
      head_hash: null,
      broken_lines: [],
    };
  }

  const rawLines = fs
    .readFileSync(telemetryPath, "utf-8")
    .split("\n")
    .filter((l) => l.trim().length > 0);

  if (rawLines.length === 0) {
    return {
      status: "SIN_DATOS",
      valid: true,
      total_lines: 0,
      chained_events: 0,
      legacy_unchained: 0,
      head_hash: null,
      broken_lines: [],
    };
  }

  let expectedPrev = CHAIN_GENESIS;
  let chainStarted = false;
  let chained = 0;
  let legacy = 0;
  let headHash: string | null = null;
  const broken: BrokenChainLine[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    let obj: unknown;
    try {
      obj = JSON.parse(rawLines[i]);
    } catch (err) {
      broken.push({ line: lineNo, reason: `JSON malformado: ${err instanceof Error ? err.message : String(err)}` });
      continue;
    }

    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      broken.push({ line: lineNo, reason: "Registro JSONL no es un objeto" });
      continue;
    }

    const rec = obj as Record<string, unknown>;
    const prevH = rec.prev_hash;
    const entryH = rec.entry_hash;

    if (prevH === undefined && entryH === undefined) {
      if (chainStarted) {
        broken.push({ line: lineNo, reason: "Evento sin hash inyectado después de iniciar la cadena" });
      } else {
        legacy += 1;
      }
      continue;
    }

    chainStarted = true;
    if (typeof prevH !== "string" || typeof entryH !== "string" || !HASH_HEX_RE.test(entryH)) {
      broken.push({ line: lineNo, reason: "Campos prev_hash o entry_hash inválidos" });
      continue;
    }

    if (prevH !== expectedPrev) {
      broken.push({
        line: lineNo,
        reason: `Eslabón roto: prev_hash=${prevH.slice(0, 12)}… no coincide con esperado=${expectedPrev.slice(0, 12)}…`,
      });
    }

    const recomputed = computeEntryHash(prevH, rec);
    if (recomputed !== entryH) {
      broken.push({
        line: lineNo,
        reason: `Contenido alterado: entry_hash=${entryH.slice(0, 12)}… != recalculado=${recomputed.slice(0, 12)}…`,
      });
    }

    expectedPrev = entryH;
    headHash = entryH;
    chained += 1;
  }

  let status: TelemetryChainReport["status"];
  let valid: boolean;
  if (broken.length > 0) {
    status = "ALTERADA";
    valid = false;
  } else if (chained === 0) {
    status = "LEGACY_SIN_CADENA";
    valid = true;
  } else {
    status = "INTEGRA";
    valid = true;
  }

  return {
    status,
    valid,
    total_lines: rawLines.length,
    chained_events: chained,
    legacy_unchained: legacy,
    head_hash: headHash,
    broken_lines: broken,
  };
}
