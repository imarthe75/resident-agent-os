import { NextRequest, NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { executeAiDraft, inspectLlmProviders, type AiDraftRequest } from "@/lib/aiDraftAssistant";

export const dynamic = "force-dynamic";

export async function GET() {
  const { agentDir, dataDir } = getPaths();
  const providers = inspectLlmProviders(agentDir, dataDir);
  return NextResponse.json({
    timestamp: new Date().toISOString(),
    any_configured: providers.some((p) => p.configured),
    providers,
  });
}

export async function POST(request: NextRequest) {
  const { workspaceRoot, agentDir, dataDir } = getPaths();
  let body: AiDraftRequest;
  try {
    body = (await request.json()) as AiDraftRequest;
  } catch (err) {
    console.error("[api/skills/ai-draft] Invalid JSON body:", err);
    return NextResponse.json({ ok: false, error: "Cuerpo JSON inválido" }, { status: 400 });
  }

  if (!body || typeof body.skill !== "string" || !body.skill.trim()) {
    return NextResponse.json({ ok: false, error: "Parámetro 'skill' requerido" }, { status: 400 });
  }
  const mode = body.mode === "execute" ? "execute" : "prompt";
  const result = await executeAiDraft(workspaceRoot, agentDir, dataDir, { ...body, mode });
  return NextResponse.json(result, { status: 200 });
}
