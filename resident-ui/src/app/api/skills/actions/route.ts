import { NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { discoverSkillActions } from "@/lib/skillActions";

export const dynamic = "force-dynamic";

export async function GET() {
  const { workspaceRoot, agentDir, dataDir } = getPaths();
  return NextResponse.json({
    timestamp: new Date().toISOString(),
    ...discoverSkillActions(workspaceRoot, agentDir, dataDir),
  });
}
