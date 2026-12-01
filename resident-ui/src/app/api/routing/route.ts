import { NextRequest, NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { updateRoutingModel } from "@/lib/modelRoutingEditor";
import { checkWriteAuthorization } from "@/lib/runtimeConfig";
import { readEditableWorkspaceFile, saveWorkspaceFile } from "@/lib/workspaceEditor";
import { readModelRouting } from "@/lib/workspaceInspector";

export const dynamic = "force-dynamic";

export async function GET() {
  const { workspaceRoot, agentDir } = getPaths();
  return NextResponse.json({
    timestamp: new Date().toISOString(),
    admin_token_required: Boolean(process.env.ROS_UI_ADMIN_TOKEN?.trim()),
    ...readModelRouting(workspaceRoot, agentDir),
  });
}

export async function PUT(request: NextRequest) {
  const auth = checkWriteAuthorization(request.headers.get("host"), request.headers.get("x-resident-admin-token"));
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    console.error("[api/routing] Invalid JSON:", error);
    return NextResponse.json({ ok: false, error: "Cuerpo JSON inválido." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      !("tier" in body) || typeof body.tier !== "string" ||
      !("provider" in body) || typeof body.provider !== "string" ||
      !("previous" in body) || typeof body.previous !== "string" ||
      !("model" in body) || typeof body.model !== "string") {
    return NextResponse.json({ ok: false, error: "Faltan datos de la selección." }, { status: 400 });
  }
  const { workspaceRoot, agentDir, dataDir } = getPaths();
  const file = readEditableWorkspaceFile(workspaceRoot, agentDir, dataDir, ".agent/model-routing.json");
  if (!file) return NextResponse.json({ ok: false, error: "Archivo de ruteo no disponible." }, { status: 404 });
  let updated: string;
  try {
    updated = updateRoutingModel(file.content, body.tier, body.provider, body.previous, body.model);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Configuración inválida.";
    console.error("[api/routing] Rejected routing update:", error);
    return NextResponse.json({ ok: false, error: message }, { status: message.includes("configuración cambió") ? 409 : 400 });
  }
  const result = saveWorkspaceFile(workspaceRoot, agentDir, dataDir, ".agent/model-routing.json", updated);
  if (!result.ok) return NextResponse.json(result, { status: result.status });
  return NextResponse.json({ ok: true, backup_id: result.backup_id });
}
