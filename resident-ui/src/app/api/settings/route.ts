import { NextRequest, NextResponse } from "next/server";
import { getPaths } from "@/lib/agentData";
import {
  checkWriteAuthorization,
  getPublicSettingsView,
  testRuntimeConnection,
  updateRuntimeSettings,
} from "@/lib/runtimeConfig";

export const dynamic = "force-dynamic";

export async function GET() {
  const { dataDir } = getPaths();
  return NextResponse.json({
    timestamp: new Date().toISOString(),
    ...getPublicSettingsView(dataDir),
  });
}

export async function PUT(request: NextRequest) {
  const auth = checkWriteAuthorization(
    request.headers.get("host"),
    request.headers.get("x-resident-admin-token")
  );
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  let body: { values?: Record<string, string | null>; clear?: string[] };
  try {
    body = (await request.json()) as { values?: Record<string, string | null>; clear?: string[] };
  } catch (err) {
    console.error("[api/settings] Invalid JSON body:", err);
    return NextResponse.json({ ok: false, error: "Cuerpo JSON inválido" }, { status: 400 });
  }

  const { dataDir } = getPaths();
  const res = updateRuntimeSettings(
    dataDir,
    body.values && typeof body.values === "object" ? body.values : {},
    Array.isArray(body.clear) ? body.clear.map(String) : []
  );

  if (!res.ok) {
    return NextResponse.json(res, { status: 400 });
  }

  return NextResponse.json({
    ok: true,
    updated_keys: res.updated_keys,
    cleared_keys: res.cleared_keys,
    ...getPublicSettingsView(dataDir),
  });
}

export async function POST(request: NextRequest) {
  let body: { target?: string };
  try {
    body = (await request.json()) as { target?: string };
  } catch (err) {
    console.error("[api/settings] Invalid POST body:", err);
    return NextResponse.json({ ok: false, error: "Cuerpo JSON inválido" }, { status: 400 });
  }

  const allowed = new Set([
    "centinela",
    "openai_compatible",
    "ollama",
    "anthropic",
    "gemini",
    "playwright",
    "otlp",
  ]);
  const target = String(body.target || "");
  if (!allowed.has(target)) {
    return NextResponse.json({ ok: false, error: `Destino de prueba inválido: ${target}` }, { status: 400 });
  }

  const { dataDir } = getPaths();
  const result = await testRuntimeConnection(
    dataDir,
    target as "centinela" | "openai_compatible" | "ollama" | "anthropic" | "gemini" | "playwright" | "otlp"
  );
  return NextResponse.json(result, { status: 200 });
}
