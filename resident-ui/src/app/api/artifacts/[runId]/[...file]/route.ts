import { NextRequest, NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import { readGeneratedArtifact } from "@/lib/skillActions";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ runId: string; file: string[] }> }
) {
  const { dataDir } = getPaths();
  const { runId, file } = await context.params;
  const result = readGeneratedArtifact(dataDir, runId, Array.isArray(file) ? file : []);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  const safeFileName = result.fileName.replace(/["\r\n]/g, "_");
  return new NextResponse(new Uint8Array(result.buffer), {
    status: 200,
    headers: {
      "Content-Type": result.mime,
      "Content-Disposition": `attachment; filename="${safeFileName}"`,
      "Content-Length": String(result.buffer.byteLength),
      "Cache-Control": "no-store",
    },
  });
}
