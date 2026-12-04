import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  getAuthMode,
  localIdentity,
  readSessionToken,
} from "@/lib/accessControl";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const mode = getAuthMode();
  if (mode === "invalid") {
    return NextResponse.json({ error: "Modo de autenticación inválido." }, { status: 503 });
  }
  const identity = mode === "local"
    ? localIdentity()
    : readSessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (!identity) return NextResponse.json({ authenticated: false }, { status: 401 });
  return NextResponse.json({
    authenticated: true,
    mode,
    identity: {
      sub: identity.sub,
      role: identity.role,
      projects: identity.projects,
      exp: identity.exp,
    },
  }, { headers: { "Cache-Control": "no-store" } });
}
