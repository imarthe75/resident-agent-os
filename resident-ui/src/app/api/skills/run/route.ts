import { NextRequest, NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { runSkillOrOpActionAsync, type RunSkillActionRequest } from "@/lib/skillActions";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const { workspaceRoot, agentDir, dataDir } = getPaths();
  let body: RunSkillActionRequest;
  try {
    body = (await request.json()) as RunSkillActionRequest;
  } catch (err) {
    console.error("[api/skills/run] Invalid JSON payload:", err);
    return NextResponse.json({ ok: false, error: "Cuerpo JSON inválido" }, { status: 400 });
  }

  if (!body || (body.kind !== "skill" && body.kind !== "operation") || typeof body.action_id !== "string" || !body.action_id.trim()) {
    return NextResponse.json(
      { ok: false, error: "Se requiere kind ('skill' | 'operation') y action_id" },
      { status: 400 }
    );
  }

  const record = await runSkillOrOpActionAsync(workspaceRoot, agentDir, dataDir, body);
  return NextResponse.json(record, { status: 200 });
}
