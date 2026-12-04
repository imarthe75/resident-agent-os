import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { appendChainedTelemetryEvent } from "@/lib/telemetryChain";
import {
  CiRunConflictError,
  isCiIngestTokenValid,
  storeCiRun,
  summarizeJunitXml,
  validateCiRunInput,
  type CiRunInput,
  type JunitCounts,
} from "@/lib/ciEvidence";

export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 6 * 1024 * 1024;

async function readLimitedBody(request: NextRequest): Promise<string> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    throw new Error("La solicitud excede el límite de 6 MiB.");
  }
  if (!request.body) throw new Error("Cuerpo requerido.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error("La solicitud excede el límite de 6 MiB.");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(body);
}

export async function POST(request: NextRequest) {
  const projectId = process.env.ROS_PROJECT_ID?.trim();
  const expectedToken = process.env.ROS_CI_INGEST_TOKEN;
  if (!projectId || !expectedToken || Buffer.byteLength(expectedToken, "utf8") < 32) {
    return NextResponse.json({ error: "La ingesta CI no está configurada." }, { status: 503 });
  }
  const authorization = request.headers.get("authorization") || "";
  const bearer = authorization.match(/^Bearer\s+(.+)$/i);
  const suppliedToken = bearer?.[1] || null;
  if (!isCiIngestTokenValid(suppliedToken, expectedToken)) {
    return NextResponse.json({ error: "Credencial CI inválida." }, { status: 401 });
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "Se requiere Content-Type: application/json." }, { status: 415 });
  }

  let input: CiRunInput;
  let counts: JunitCounts;
  try {
    const raw = await readLimitedBody(request);
    input = validateCiRunInput(JSON.parse(raw) as unknown, projectId);
    counts = summarizeJunitXml(input.junitXml);
  } catch (error) {
    console.error("[api/ci/junit] Rejected CI evidence:", error);
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Solicitud CI inválida.",
    }, { status: 400 });
  }

  const { agentDir, dataDir } = getPaths();
  const correlationId = request.headers.get("x-request-id") || crypto.randomUUID();
  const audit = appendChainedTelemetryEvent(agentDir, {
    timestamp: new Date().toISOString(),
    service: "resident-ui",
    source: "gitlab-ci",
    level: "INFO",
    session_id: `ci:${input.projectId}:${input.pipelineId}`,
    correlation_id: correlationId,
    event: "ci_junit_ingest_authorized",
    outcome: "request_authorized",
    detail: {
      project_id: input.projectId,
      pipeline_id: input.pipelineId,
      commit_sha: input.commitSha,
      ref: input.ref,
      status: input.status,
    },
  });
  if (!audit) {
    return NextResponse.json({ error: "No se pudo registrar la ingesta CI." }, { status: 503 });
  }

  try {
    const result = storeCiRun(dataDir, input, counts);
    return NextResponse.json({
      accepted: true,
      duplicate: result.duplicate,
      run: result.run,
    }, { status: result.duplicate ? 200 : 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[api/ci/junit] Failed to persist CI evidence:", error);
    const status = error instanceof CiRunConflictError ? 409 : 500;
    return NextResponse.json({
      error: error instanceof CiRunConflictError ? error.message : "No se pudo guardar la evidencia CI.",
    }, { status });
  }
}
