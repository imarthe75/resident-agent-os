import { NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { discoverSkillActions, probeBrowserSidecar } from "@/lib/skillActions";

export const dynamic = "force-dynamic";

export async function GET() {
  const { workspaceRoot, agentDir, dataDir } = getPaths();
  const [browserSidecar] = await Promise.all([probeBrowserSidecar(undefined, dataDir)]);
  return NextResponse.json({
    timestamp: new Date().toISOString(),
    ...discoverSkillActions(workspaceRoot, agentDir, dataDir),
    browser_sidecar: browserSidecar,
  });
}
