import { NextRequest, NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { runProjectDeliverablesPackage, type BatchParams } from "@/lib/methodologyBatch";

export const dynamic = "force-dynamic";

/**
 * POST /api/skills/package — genera de una vez el conjunto de entregables de metodología que aplican al proyecto
 * (borradores .docx + índice + ZIP). Solo escribe en data/generated/.
 */
export async function POST(request: NextRequest) {
  const { workspaceRoot, agentDir, dataDir } = getPaths();
  let body: BatchParams;
  try {
    body = (await request.json()) as BatchParams;
  } catch (err) {
    console.error("[api/skills/package] Invalid JSON payload:", err);
    return NextResponse.json({ ok: false, error: "Cuerpo JSON inválido" }, { status: 400 });
  }
  if (!body || typeof body.skill !== "string" || !body.skill.trim()) {
    return NextResponse.json({ ok: false, error: "Se requiere 'skill'" }, { status: 400 });
  }
  const record = await runProjectDeliverablesPackage(workspaceRoot, agentDir, dataDir, body);
  return NextResponse.json(record, { status: 200 });
}
