import { NextRequest, NextResponse } from "next/server";
import { getAuthMode, hasProjectAccess, localIdentity, readSessionToken, SESSION_COOKIE } from "@/lib/accessControl";
import { probePostgres, probeValkey } from "@/lib/agentData";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const mode = getAuthMode();
  const identity = mode === "local"
    ? localIdentity()
    : readSessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (!identity) return NextResponse.json({ error: "Autenticación requerida." }, { status: 401 });

  const requestedProject = request.nextUrl.searchParams.get("project");
  const configuredProject = process.env.ROS_PROJECT_ID?.trim() || "";
  const project = requestedProject || (identity.projects.includes("*") ? null : configuredProject);
  if (project && !hasProjectAccess(identity, project)) {
    return NextResponse.json({ error: "El usuario no tiene acceso a este proyecto." }, { status: 403 });
  }
  const [valkey, postgres] = await Promise.all([
    probeValkey(true),
    probePostgres(true, project),
  ]);
  if (!identity.projects.includes("*")) {
    postgres.projects = postgres.projects.filter((available) => hasProjectAccess(identity, available));
  }
  return NextResponse.json({
    timestamp: new Date().toISOString(),
    project: project || "all",
    valkey,
    postgres,
  });
}
