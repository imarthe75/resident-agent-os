import { NextRequest, NextResponse } from "next/server";
import { getAuthMode, hasProjectAccess, localIdentity, readSessionToken, SESSION_COOKIE } from "@/lib/accessControl";
import { getPaths, insertTextMemory, probePostgres, probeValkey } from "@/lib/agentData";
import { checkWriteAuthorization } from "@/lib/runtimeConfig";
import { appendChainedTelemetryEvent } from "@/lib/telemetryChain";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const mode = getAuthMode();
  const identity = mode === "local"
    ? localIdentity()
    : readSessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (!identity) return NextResponse.json({ error: "Autenticación requerida." }, { status: 401 });

  const requestedProject = request.nextUrl.searchParams.get("project");
  const query = request.nextUrl.searchParams.get("q");
  const configuredProject = process.env.ROS_PROJECT_ID?.trim() || "";
  const project = requestedProject || (identity.projects.includes("*") ? null : configuredProject);
  if (project && !hasProjectAccess(identity, project)) {
    return NextResponse.json({ error: "El usuario no tiene acceso a este proyecto." }, { status: 403 });
  }
  const [valkey, postgres] = await Promise.all([
    probeValkey(true),
    probePostgres(true, project, query),
  ]);
  if (!identity.projects.includes("*")) {
    postgres.projects = postgres.projects.filter((available) => hasProjectAccess(identity, available));
  }
  return NextResponse.json({
    timestamp: new Date().toISOString(),
    project: project || "all",
    query: query || null,
    valkey,
    postgres,
  });
}

export async function POST(request: NextRequest) {
  const auth = checkWriteAuthorization(request.headers.get("host"), request.headers.get("x-resident-admin-token"));
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }
  const mode = getAuthMode();
  const identity = mode === "local"
    ? localIdentity()
    : readSessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (!identity) return NextResponse.json({ ok: false, error: "Autenticación requerida." }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch (err) {
    console.error("[api/memory] Invalid JSON payload:", err);
    return NextResponse.json({ ok: false, error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  const configuredProject = process.env.ROS_PROJECT_ID?.trim() || "";
  const targetProject = String(body.project_id || configuredProject || "default").trim();
  if (!hasProjectAccess(identity, targetProject)) {
    return NextResponse.json({ ok: false, error: "El usuario no tiene acceso a este proyecto." }, { status: 403 });
  }

  const res = insertTextMemory({
    content: String(body.content || ""),
    project_id: targetProject,
    memory_type: typeof body.memory_type === "string" ? body.memory_type : "lesson",
    evidence_level: typeof body.evidence_level === "string" ? body.evidence_level : "PROBABLE",
    importance_score: typeof body.importance_score === "number" ? body.importance_score : 0.6,
  });
  if (!res.ok) {
    return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
  }

  const { agentDir } = getPaths();
  appendChainedTelemetryEvent(agentDir, {
    timestamp: new Date().toISOString(),
    service: "resident-ui",
    source: "memory",
    level: "INFO",
    event: "memory_stored_text",
    phase: "memory",
    outcome: "success",
    detail: { id: res.id, project_id: res.project_id, recall_mode: "full_text" },
  });
  return NextResponse.json({ ok: true, id: res.id, project_id: res.project_id }, { status: 201 });
}
