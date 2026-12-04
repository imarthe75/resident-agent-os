import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/accessControl";
import { OIDC_STATE_COOKIE } from "@/lib/oidc";

export const dynamic = "force-dynamic";

export async function POST() {
  const response = NextResponse.json({ logged_out: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(SESSION_COOKIE, "", { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0 });
  response.cookies.set(OIDC_STATE_COOKIE, "", { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0 });
  return response;
}
