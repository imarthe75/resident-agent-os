import { NextRequest, NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { checkWriteAuthorization } from "@/lib/runtimeConfig";
import {
  createWorkspaceFile,
  listEditableWorkspaceFiles,
  readEditableWorkspaceFile,
  restoreWorkspaceFileBackup,
  saveWorkspaceFile,
} from "@/lib/workspaceEditor";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { workspaceRoot, agentDir, dataDir } = getPaths();
  const requested = request.nextUrl.searchParams.get("path");
  if (!requested) {
    return NextResponse.json(listEditableWorkspaceFiles(workspaceRoot, agentDir));
  }
  const file = readEditableWorkspaceFile(workspaceRoot, agentDir, dataDir, requested);
  if (!file) {
    return NextResponse.json({ error: "Archivo no encontrado o fuera de los directorios permitidos" }, { status: 404 });
  }
  return NextResponse.json(file);
}

export async function PUT(request: NextRequest) {
  const auth = checkWriteAuthorization(
    request.headers.get("host"),
    request.headers.get("x-resident-admin-token")
  );
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  let body: { path?: string; content?: string };
  try {
    body = (await request.json()) as { path?: string; content?: string };
  } catch (err) {
    console.error("[api/files] Invalid PUT JSON:", err);
    return NextResponse.json({ ok: false, error: "Cuerpo JSON inválido" }, { status: 400 });
  }

  if (typeof body.path !== "string" || typeof body.content !== "string") {
    return NextResponse.json({ ok: false, error: "Se requieren 'path' y 'content'" }, { status: 400 });
  }

  const { workspaceRoot, agentDir, dataDir } = getPaths();
  const res = saveWorkspaceFile(workspaceRoot, agentDir, dataDir, body.path, body.content);
  if (!res.ok) {
    return NextResponse.json({ ok: false, error: res.error }, { status: res.status });
  }
  return NextResponse.json(res, { status: 200 });
}

export async function POST(request: NextRequest) {
  const auth = checkWriteAuthorization(
    request.headers.get("host"),
    request.headers.get("x-resident-admin-token")
  );
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  let body: { action?: string; folder?: string; filename?: string; path?: string; content?: string; backup_id?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch (err) {
    console.error("[api/files] Invalid POST JSON:", err);
    return NextResponse.json({ ok: false, error: "Cuerpo JSON inválido" }, { status: 400 });
  }

  const { workspaceRoot, agentDir, dataDir } = getPaths();

  if (body.action === "create") {
    const res = createWorkspaceFile(
      workspaceRoot,
      agentDir,
      dataDir,
      String(body.folder || ""),
      String(body.filename || ""),
      String(body.content || "")
    );
    if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.status });
    return NextResponse.json(res, { status: 201 });
  }

  if (body.action === "restore") {
    const res = restoreWorkspaceFileBackup(
      workspaceRoot,
      agentDir,
      dataDir,
      String(body.path || ""),
      String(body.backup_id || "")
    );
    if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.status });
    return NextResponse.json(res, { status: 200 });
  }

  return NextResponse.json({ ok: false, error: "Acción no soportada (usa 'create' o 'restore')" }, { status: 400 });
}
