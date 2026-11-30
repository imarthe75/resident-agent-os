import { NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { verifyTelemetryChain } from "@/lib/telemetryChain";

export const dynamic = "force-dynamic";

export async function GET() {
  const { telemetryPath } = getPaths();
  return NextResponse.json({
    timestamp: new Date().toISOString(),
    telemetry_path: telemetryPath,
    ...verifyTelemetryChain(telemetryPath),
  });
}
