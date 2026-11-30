import { NextRequest, NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { getSkillArtifactContract } from "@/lib/skillActions";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { workspaceRoot } = getPaths();
  const skill = request.nextUrl.searchParams.get("skill") || "";
  const item = request.nextUrl.searchParams.get("item");
  if (!skill) {
    return NextResponse.json({ ok: false, error: "Parámetro 'skill' requerido" }, { status: 400 });
  }
  const contract = getSkillArtifactContract(workspaceRoot, skill, item);
  if (!contract.ok) {
    return NextResponse.json(contract, { status: 404 });
  }
  return NextResponse.json(contract);
}
