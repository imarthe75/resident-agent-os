import { NextResponse } from "next/server";
import { getPaths, readSpecs, readStateBlock } from "@/lib/agentData";
import { buildRoleViews, readEvidenceSource } from "@/lib/roleEvidence";
import { readJUnitReport } from "@/lib/qaJUnit";
import { readGitlabPipeline } from "@/lib/gitlabPipeline";
import { readCiRuns } from "@/lib/ciEvidence";
import { readApprovalsState } from "@/lib/approvals";
import {
  readDecisionsAndTraceability,
  readDependenciesHealth,
  readMicroAuditReport,
  readVerifiersReport,
} from "@/lib/workspaceInspector";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { workspaceRoot, agentDir, dataDir } = getPaths();
    return NextResponse.json({
      views: buildRoleViews({
        specs: readEvidenceSource("especificaciones", () => readSpecs(agentDir)),
        state: readEvidenceSource("bitácora", () => readStateBlock(agentDir)),
        junit: readEvidenceSource("JUnit", () => readJUnitReport(dataDir)),
        decisions: readEvidenceSource("decisiones", () => readDecisionsAndTraceability(workspaceRoot, agentDir)),
        verifiers: readEvidenceSource("verificadores", () => readVerifiersReport(workspaceRoot, agentDir, dataDir)),
        audit: readEvidenceSource("auditoría", () => readMicroAuditReport(workspaceRoot, dataDir)),
        dependencies: readEvidenceSource("dependencias", () => readDependenciesHealth(agentDir, dataDir)),
        pipeline: await readGitlabPipeline(),
        ciRuns: readEvidenceSource("CI", () => {
          const projectId = process.env.ROS_PROJECT_ID?.trim();
          return projectId ? readCiRuns(dataDir, projectId) : [];
        }),
        approvals: readEvidenceSource("aprobaciones", () => readApprovalsState(agentDir)),
      }),
    });
  } catch (error) {
    console.error("[api/role-evidence] Failed to read project evidence:", error);
    return NextResponse.json({ error: "No se pudo leer la evidencia del proyecto." }, { status: 500 });
  }
}
