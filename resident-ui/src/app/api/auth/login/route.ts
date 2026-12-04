import { NextRequest, NextResponse } from "next/server";
import { getAuthMode } from "@/lib/accessControl";
import { beginOidcLogin, OIDC_STATE_COOKIE } from "@/lib/oidc";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const mode = getAuthMode();
  if (mode === "local") return NextResponse.redirect(new URL("/dashboard", request.url));
  if (mode !== "oidc") {
    return NextResponse.json({ error: "Modo de autenticación inválido." }, { status: 503 });
  }
  try {
    const login = await beginOidcLogin(request.nextUrl.searchParams.get("returnTo"));
    const response = NextResponse.redirect(login.authorizationUrl);
    response.cookies.set(OIDC_STATE_COOKIE, login.stateCookie, {
      httpOnly: true,
      secure: login.secure,
      sameSite: "lax",
      path: "/",
      maxAge: 300,
    });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    console.error("[api/auth/login] OIDC authorization could not start:", error);
    return NextResponse.json({ error: "No se pudo iniciar el inicio de sesión." }, { status: 503 });
  }
}
