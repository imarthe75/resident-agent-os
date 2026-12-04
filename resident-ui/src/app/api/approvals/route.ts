import { NextRequest, NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import {
  createApprovalEntry,
  exportApprovalsMarkdown,
  readApprovalsState,
  transitionApprovalEntry,
  type CreateApprovalInput,
  type TransitionApprovalInput,
} from "@/lib/approvals";
import { checkWriteAuthorization } from "@/lib/runtimeConfig";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { agentDir } = getPaths();
  try {
    const state = readApprovalsState(agentDir);
    if (request.nextUrl.searchParams.get("format") === "md") {
      const md = exportApprovalsMarkdown(state);
      return new NextResponse(md, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": 'attachment; filename="registro-aprobaciones.md"',
          "Cache-Control": "no-store",
        },
      });
    }
    return NextResponse.json(state, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[api/approvals] Failed reading approvals:", err);
    return NextResponse.json({ error: "No se pudo leer .agent/approvals.jsonl." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = checkWriteAuthorization(request.headers.get("host"), request.headers.get("x-resident-admin-token"));
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch (err) {
    console.error("[api/approvals] Invalid JSON body:", err);
    return NextResponse.json({ ok: false, error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  const { agentDir } = getPaths();
  const action = String(body.action || "create").trim();
  if (action === "transition") {
    const res = transitionApprovalEntry(agentDir, body as unknown as TransitionApprovalInput);
    if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
    return NextResponse.json({ ok: true, record: res.record, state: res.state }, { status: 200 });
  }

  const res = createApprovalEntry(agentDir, body as unknown as CreateApprovalInput);
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
  return NextResponse.json({ ok: true, record: res.record, state: res.state }, { status: 201 });
}
