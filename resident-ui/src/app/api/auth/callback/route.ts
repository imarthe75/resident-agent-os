import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/accessControl";
import { completeOidcLogin, OIDC_STATE_COOKIE } from "@/lib/oidc";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const errorCode = request.nextUrl.searchParams.get("error");
  if (errorCode) {
    const response = NextResponse.redirect(new URL("/login?error=access_denied", request.url));
    response.cookies.delete(OIDC_STATE_COOKIE);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  if (!code || code.length > 4096 || !state || state.length > 256) {
    return NextResponse.json({ error: "Respuesta OIDC incompleta." }, { status: 400 });
  }

  try {
    const result = await completeOidcLogin(
      code,
      state,
      request.cookies.get(OIDC_STATE_COOKIE)?.value
    );
    const response = NextResponse.redirect(new URL(result.returnTo, request.url));
    response.cookies.set(SESSION_COOKIE, result.sessionToken, {
      httpOnly: true,
      secure: result.secure,
      sameSite: "lax",
      path: "/",
      maxAge: Math.max(0, result.identity.exp - Math.floor(Date.now() / 1000)),
    });
    response.cookies.delete(OIDC_STATE_COOKIE);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    console.error("[api/auth/callback] OIDC callback rejected:", error);
    const response = NextResponse.redirect(new URL("/login?error=authentication_failed", request.url));
    response.cookies.delete(OIDC_STATE_COOKIE);
    response.cookies.delete(SESSION_COOKIE);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
